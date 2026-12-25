/**
 * Issue #1254: what a roadmap's items are doing now, what holds them, and when each is likely to be worked, for the
 * Roadmap tab, a project's Overview and the fleet's timeline.
 *
 * WHAT EACH ITEM IS DOING, from the console's own snapshot (no read of its own): a run of the item queued or running
 * (`active`), a run that ended waiting for a person (`parked`: a question, or an approval of one action), and a request
 * held until a time or a condition (`held`, the wait gate's). Matched to the roadmap's references by the item's id-only
 * label (the run record's `targetFor`): a forge job's `owner/repo#12` is `github:owner/repo#12`, an Azure job's
 * `Project/repo#12` is the work item `azure:Project#12`. A held row names no forge, so it is matched to the project's
 * members by its repository. References and closed words only: never a title, a question or a reason. And, the owner's
 * question of 7 Dec, a resident's open question whose block names the item (`parked` too), where an operator's load read
 * which item it names; the flow's own word that an item waits is the roadmap's (`waitsFor`), merged by the page.
 *
 * WHEN, as a Gantt draws it (`scheduleRoadmap`): an item the flow forecast keeps its forecast. An item that waits for a
 * person keeps its own place too, from the day it began waiting. Every other item is estimated, and drawn as one: Now's
 * items start today, side by side; then Next's and Later's, in their order, each in the first of the project's Now
 * slots to come free, never before the items it depends on end (the flow's `dependsOn` and the forge's own blocking
 * links). An estimate is a picture of the order, never a promise. What was done (`doneItems`) is the last read's facts.
 */

import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, ROADMAP_DONE_REASONS } from "@edgehero/pi-dispatch/roadmap-items";
import { councilHas } from "../council-view.mjs";
import { waitingSinceOf } from "../work-view.mjs";

const DAY_MS = 86_400_000;
export { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX };
/**
 * How far back a bar is drawn from, in days before today: a done item's, and one that waits for a person: twice the done
 * window, so an item closed on its first day still shows two weeks of work. One that began earlier starts here on the
 * chart; the table says its real start.
 */
export const ROADMAP_PAST_DAYS = 2 * ROADMAP_DONE_DAYS;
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

/** A resident question block's item (`github:owner/repo#n`, as a page's table cell names one), parsed, or null. */
const ITEM_RE = /^(github|gitlab|forgejo|azure):([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+)#([1-9][0-9]{0,9})$/;

/**
 * The roadmap reference of the item a resident's question names (`github:owner/repo#n`), or null. Its repository takes a
 * member's spelling where one matches ignoring case (as a forge's link to the item's own repository does,
 * `INT-ROADMAP-ITEMS`), so `github:Acme/Web#12` finds the member `github:acme/web`'s item; then as a run's target is
 * matched (`refOfTarget`): an Azure work item by its project.
 */
export function refOfItem(item, members = []) {
  const m = ITEM_RE.exec(typeof item === "string" ? item : "");
  if (!m) return null;
  const member = (Array.isArray(members) ? members : []).find((label) => typeof label === "string" && label.toLowerCase() === `${m[1]}:${m[2]}`.toLowerCase());
  const path = member ? member.slice(member.indexOf(":") + 1) : m[2];
  return refOfTarget(m[1], `${path}#${m[3]}`);
}

/** A reference or a member's label, in parts: the forge, the path, and the item's mark and number (none on a label). */
const REF_PARTS_RE = /^(github|gitlab|forgejo|azure):([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)([#!][1-9][0-9]{0,9})?$/;

/**
 * Issue #1291: a reference as short as the project's repositories let it be read without doubt, the one rule the
 * Roadmap tab, a project's Overview, Home and both Timelines draw by (the chart's labels come in its seed, never made in
 * the browser, which does not know the members): no forge when every member of the project is on one forge, no owner
 * (the path's first part) when every member has one owner, so `github:acme/web#12` is `web#12` for a project of one
 * repository. `members` the project's member labels; a member's own label (`github:acme/web`) shortens the same way,
 * for the repository filter. Only a reference of one of the members is shortened (an Azure work item is its project's,
 * `azure:proj#77`, the project of the members `azure:proj/<repo>`): any other keeps its forge and owner, so a short one
 * is never read as another repository's. For the same reason an owner is dropped with the forge kept (members on two
 * forges) only where one part of the path is left: `gitlab:acme/team/app!3` without its owner would read as the
 * repository `team/app`. The whole reference stays in a `title`, in every form and in every table a viewer or a phone
 * gets.
 */
export function shortRefOf(ref, members = []) {
  const m = REF_PARTS_RE.exec(typeof ref === "string" ? ref : "");
  if (!m) return typeof ref === "string" ? ref : "";
  const own = (Array.isArray(members) ? members : []).map((label) => REF_PARTS_RE.exec(typeof label === "string" ? label : "")).filter((p) => p !== null && p[3] === undefined).map((p) => ({ forge: p[1], path: p[2], owner: p[2].split("/")[0] }));
  const workItem = m[1] === "azure" && m[3]?.startsWith("#") && !m[2].includes("/");
  if (!own.some((p) => p.forge === m[1] && (p.path === m[2] || (workItem && p.owner === m[2])))) return ref;
  const oneForge = new Set(own.map((p) => p.forge)).size === 1;
  const parts = m[2].split("/");
  const dropOwner = new Set(own.map((p) => p.owner)).size === 1 && parts.length > 1 && (oneForge || parts.length === 2);
  return `${oneForge ? "" : `${m[1]}:`}${dropOwner ? parts.slice(1).join("/") : m[2]}${m[3] ?? ""}`;
}

/**
 * Each item's state now, as `Map<ref, { running, parked, council, held }>`: `running` the jobs queued or running for it
 * (`{ jobId }`), `parked` its runs waiting for a person (`{ by: "question" | "approval", action?, jobId, since }`,
 * `since` since when it has waited, epoch ms or null: a question since it opened under its key, however often it was asked
 * again since (`waitingSinceOf`, issue #1461), an approval since its run parked), `held` its requests waiting for a time or a condition (`{ until, jobId }`,
 * `until` epoch ms or null). `members` the project's member labels; `project` its id, so a held row another project's
 * runs hold (the row names its project) is left out.
 *
 * A resident's open question that names its item parks that item too (`{ by: "resident", resident, questionId, cue,
 * cueWords, jobId: null, since }`, `cueWords` the cue's fixed words, `since` when it opened under its key): `residentItems` the
 * question ids' items, `{ id: item }`, which only an operator's load reads (the item is the resident's own words,
 * `residentQuestionItems`); without it no resident's question marks anything. Its row in the snapshot is there while
 * the question is open (`readParkedRuns`), so an answered, withdrawn or expired one parks nothing. A To do a person holds until a
 * day at `now` (issue #1470) asks nobody, so its item is held until that day and not parked.
 *
 * A request its project's council looks at first at `now` is nobody's yet, by Needs you's own rule (`councilHas`, as `needsOf` asks
 * it): it is in `council` (`{ by, jobId, since }`) and never in `parked`. One whose council ended without settling it, or could not be
 * read, so that its row has none, is parked as any other. One whose answer a job works on (`answering`) asks nobody: that job runs.
 *
 * A run on a task's pull request asks on the pull request's number, while the roadmap holds the issue. So a request is of the task whose
 * card holds its run (`snapshot.work.cards`, the board's own joining of the two), where the page read the cards, and only else of its own
 * number; and of its own where the roadmap holds that and not the card's (`holds`, whether a reference is on it).
 *
 * A job whose sandbox waits paused for an answer is active in its queue and no running one (issue #1361, `pausedJob`): its question says
 * what the item waits for, so it is not in `running`.
 */
export function itemStatuses(snapshot, members = [], project = null, residentItems = null, now = null, holds = null) {
  const out = new Map();
  const at = (ref) => {
    if (!out.has(ref)) out.set(ref, { running: [], parked: [], council: [], held: [] });
    return out.get(ref);
  };
  const labels = (Array.isArray(members) ? members : []).filter((m) => typeof m === "string" && m.includes(":"));
  const rows = Array.isArray(snapshot?.parked) ? snapshot.parked : [];
  const named = new Set(rows.map((p) => p?.jobId));
  const waits = new Set(rows.filter((p) => p?.answered !== true && typeof p?.answering !== "string").map((p) => p?.jobId));
  // The machine's own word of it, for a job whose question's row is not there.
  const paused = new Set((Array.isArray(snapshot?.hostBudgets) ? snapshot.hostBudgets : []).flatMap((h) => (Array.isArray(h?.jobs) ? h.jobs : [])).filter((row) => row?.w === true).map((row) => row.id));
  for (const a of Array.isArray(snapshot?.active) ? snapshot.active : []) {
    const ref = refOfTarget(a?.kind, a?.target);
    const jobId = typeof a?.jobId === "string" ? a.jobId : null;
    const run = jobId?.replace(/\.r[1-9][0-9]{0,5}$/, "") ?? null;
    if (ref === null || (jobId !== null && (waits.has(jobId) || waits.has(run)))) continue;
    if (paused.has(jobId) && !named.has(jobId) && !named.has(run)) at(ref).parked.push({ by: "question", jobId: run, since: null });
    else at(ref).running.push({ jobId });
  }
  const tasks = new Map();
  for (const card of Object.values(snapshot?.work?.cards ?? {}).flatMap((lane) => (Array.isArray(lane) ? lane : []))) {
    for (const jobId of [...(card?.jobs ?? []), ...(card?.waits ?? []), ...(card?.asks ?? []), ...(card?.holds ?? []).map((h) => h?.jobId)]) tasks.set(jobId, card.item);
  }
  /** The reference a parked run is of: its task's, by the run `jobId`, else its own target's. */
  const refOf = (p, jobId) => {
    const own = refOfTarget(p.kind, p.target);
    const item = tasks.get(jobId);
    const task = own === null || typeof item !== "string" || item === own.toLowerCase() ? null : refOfItem(item, labels);
    return task === null || (holds !== null && holds(own) && !holds(task)) ? own : task;
  };
  const asked = residentItems !== null && typeof residentItems === "object" ? residentItems : null;
  for (const p of rows) {
    if (p?.answered === true) continue;
    if (typeof p?.resident === "string") {
      const id = p.question?.id;
      if (asked === null || p.question?.state !== "open" || typeof id !== "string" || !Object.hasOwn(asked, id)) continue;
      const ref = refOfItem(asked[id], labels);
      if (ref) at(ref).parked.push({ by: "resident", resident: p.resident, questionId: id, cue: typeof p.question.cue === "string" ? p.question.cue : null, cueWords: typeof p.question.cueWords === "string" ? p.question.cueWords : null, jobId: null, since: waitingSinceOf(p) });
      continue;
    }
    const answering = typeof p?.answering === "string" ? p.answering : null;
    const ref = p ? refOf(p, answering ?? p.jobId) : null;
    if (!ref) continue;
    if (answering !== null) {
      if (!at(ref).running.some((r) => r.jobId === answering)) at(ref).running.push({ jobId: answering });
      continue;
    }
    const since = waitingSinceOf(p);
    const hold = todoHeld(p.question, now);
    if (hold !== null) {
      at(ref).held.push({ until: hold.until, jobId: typeof p.jobId === "string" ? p.jobId : null });
      continue;
    }
    at(ref)[councilHas(p.council, now) ? "council" : "parked"].push(p.reason === "awaiting-approval" ? { by: "approval", action: typeof p.approval?.action === "string" ? p.approval.action : null, jobId: p.jobId ?? null, since } : { by: "question", ...(isTodo(p.question) ? { todo: true } : {}), jobId: p.jobId ?? null, since });
  }
  for (const h of Array.isArray(snapshot?.held?.rows) ? snapshot.held.rows : []) {
    if (typeof project === "string" && typeof h?.project === "string" && h.project !== project) continue;
    const ref = refOfHeld(h?.target, labels);
    if (ref) at(ref).held.push({ until: Number.isFinite(h.after) ? h.after : null, jobId: typeof h.jobId === "string" ? h.jobId : null });
  }
  return out;
}

/** What an item is called whose request its council looks at first: in no count of what waits for a person, and not finished either. */
export const WITH_COUNCIL = "with its council";

/** What waits on an item, as the one word a bar and a chip say first: `parked`, `council`, `held`, `running`, or null. */
export function statusWordOf(status) {
  if (!status) return null;
  if (status.parked.length > 0) return "parked";
  if (status.council?.length > 0) return "council";
  if (status.held.length > 0) return "held";
  if (status.running.length > 0) return "running";
  return null;
}

/**
 * The bars of a Gantt: `[{ ref, lane, start, end, estimated, after, waiting? }]` for every item on Now, Next and Later.
 * `items` the lanes' items in order (`{ ref, lane, forecast, after, waitSince? }`, `after` the references it depends on),
 * `now` today's start in epoch ms, `slots` the project's Now limit (how many items are worked side by side).
 *
 * An item that waits for a person (`waitSince`, when it began to: a parked run, a resident's question, the flow's
 * `waitsFor`) and has no forecast is no Now slot's to start: it is drawn from when it began waiting (held to
 * `ROADMAP_PAST_DAYS` back) to `ROADMAP_ESTIMATE_DAYS` after today, `waiting`, and what depends on it starts after that.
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
  // What waits for a person keeps its own place too: from when it began waiting, to the estimate after today.
  const floor = today - ROADMAP_PAST_DAYS * DAY_MS;
  for (const item of list) {
    if (bars.has(item.ref) || !Number.isFinite(item.waitSince)) continue;
    const start = Math.max(floor, Math.min(Math.floor(item.waitSince / DAY_MS) * DAY_MS, today));
    const end = today + ROADMAP_ESTIMATE_DAYS * DAY_MS;
    ends.set(item.ref, end);
    bars.set(item.ref, { ref: item.ref, lane: item.lane, start, end, estimated: true, after: afterOf(item), waiting: true });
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

/**
 * What was done, from the last read's facts (`INT-ROADMAP-STATE` `done`): each item closed in the `ROADMAP_DONE_DAYS`
 * days before `now`, the most recently closed first, at most `ROADMAP_DONE_MAX`, as `{ ref, member, kind, reason,
 * closedAt, began, from, start, capped }`. `began` is where the roadmap first held the item (`from: "lane"`, the facts'
 * `entered`), else its creation on the forge (`"created"`), else its close (`"closed"`); never after its close. `start`
 * is `began` held to the chart's window (`ROADMAP_PAST_DAYS` before today), `capped` when it was. References,
 * closed words and times alone: what a viewer and an agent read too.
 */
export function doneItems(facts, { now } = {}) {
  const list = facts && !facts.corrupt && Array.isArray(facts.done) ? facts.done : [];
  const since = now - ROADMAP_DONE_DAYS * DAY_MS;
  const floor = Math.floor(now / DAY_MS) * DAY_MS - ROADMAP_PAST_DAYS * DAY_MS;
  const seen = new Set();
  const out = [];
  for (const d of list) {
    if (typeof d?.ref !== "string" || seen.has(d.ref) || !Number.isFinite(d.closedAt) || d.closedAt < since || d.closedAt > now + DAY_MS) continue;
    seen.add(d.ref);
    const [began, from] = Number.isFinite(d.entered) && d.entered <= d.closedAt ? [d.entered, "lane"] : Number.isFinite(d.createdAt) && d.createdAt <= d.closedAt ? [d.createdAt, "created"] : [d.closedAt, "closed"];
    out.push({ ref: d.ref, member: typeof d.member === "string" ? d.member : null, kind: d.kind === "pr" ? "pr" : "issue", reason: ROADMAP_DONE_REASONS.includes(d.reason) ? d.reason : "closed", closedAt: d.closedAt, began, from, start: Math.max(began, floor), capped: began < floor });
  }
  return out.sort((a, b) => b.closedAt - a.closedAt).slice(0, ROADMAP_DONE_MAX);
}
