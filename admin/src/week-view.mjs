/**
 * What a project's week came to and what its runs taught, as a page draws them (issue #1572, epic #1327). READS ONLY, but for a person's
 * Not now and the console's own time zone.
 *
 * THE WEEK is the worker's record (`week-record.mjs`), never counted here a second way: the one kept where a worker closed the week, else
 * the same reader's count now, for this week and for a last week no worker closed yet. An older week nobody kept is not known.
 *
 * WHO READS IT. The counts, the two costs, the goal's numbers and why a number may be too low are every role's. What to change, which
 * automation the pipeline's own tasks came from, and everything What it learned says, folder names among it, are an operator's alone.
 */
import { deploymentFacts } from "@edgehero/pi-dispatch/capacity-cli";
import { LEARNED_MAX, learnedAnswer, learnedOf } from "@edgehero/pi-dispatch/learned";
import { makeOutcomeStore } from "@edgehero/pi-dispatch/outcome-store";
import { weekAfter, weekAt, weekEach, weekOf, weekSuggestions } from "@edgehero/pi-dispatch/week-record";
import { WEEK_KEPT, isNothingCounted, makeWeekReader, makeWeekStore } from "@edgehero/pi-dispatch/week-store";
import { triggerEntryDigest } from "./trigger-edit-core.mjs";

/** How many weeks the bars draw, the one shown among them. */
export const WEEKS_DRAWN = 4;
/** Which reasons leave each number open: a task that may be missing, what it was for, what was paid, what plans carried. */
export const TASKS_SHORT = Object.freeze(["days-gone", "earlier-runs-gone", "runs-unread", "tasks-unread"]);
export const KIND_SHORT = Object.freeze([...TASKS_SHORT, "labels-unread", "automations-unread"]);
export const COST_SHORT = Object.freeze(["days-gone", "runs-unread", "costs-unknown", "plans-unread"]);
/** A record as this page counts it, or null: one that is kept for the project's parts alone has no numbers (issue #1668). */
const counted = (record) => (record !== null && record.newer !== true && isNothingCounted(record) ? null : record);
/** `now` for the week that is not over. */
export const WEEK_NOW = "now";
/** The console's own time zone, which a week starts and ends in. */
export const consoleZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The Mondays a page may ask for: `{ now, last, first }`, this week, the one before it and the oldest kept. */
export function weekBounds(nowMs, zone) {
  const now = weekAt(nowMs, zone).week;
  return { now, last: weekAfter(now, -1), first: weekAfter(now, -WEEK_KEPT) };
}

/**
 * `automations()` the triggers file's rows and `plansFile()` the declared plans, as the worker's closer reads them. Every read throws where
 * Valkey does not answer: the caller says "could not be read" and never a zero.
 */
export function makeWeekService({ redis, paths, envFn = () => process.env, now = Date.now, zone = consoleZone, automations = () => null, plansFile = async () => ({ subscriptions: [], unread: true }), reader = null }) {
  const outcomes = makeOutcomeStore({ redis, now });
  // Made for each read: how long runs are kept and how many the mirror holds are the deployment's settings as they stand.
  async function readerNow() {
    if (reader !== null) return reader;
    const facts = await deploymentFacts(envFn());
    if (facts.problem) throw new Error("the deployment's settings could not be read");
    return makeWeekReader({ redis, logsDir: paths.logsDir, retentionDays: facts.retentionDays, localHost: facts.localHost, indexMax: facts.runMirrorMaxRuns, now, automations, plansFile });
  }
  const store = reader?.store ?? makeWeekStore({ redis });
  return {
    /** What a page of a project's parts reads by (progress-view.mjs): the zone, the kept weeks and the reader of now. */
    zone, store, readerNow,
    /** Say the console's zone, for the worker that closes the weeks. */
    async sayZone() { await store.sayZone(zone()); },
    /**
     * One project's week: `{ project, week, now, last, first, closed, record, weeks }`, `week` a Monday, `now` or null for the last one that is
     * over; `record` null where nothing is known of it, `{ newer: true }` for a later release's; `weeks` the four up to it, oldest first.
     */
    async read({ project, week = null }) {
      const own = zone();
      const bounds = weekBounds(now(), own);
      const monday = week === null ? bounds.last : week === WEEK_NOW ? bounds.now : week;
      if (weekOf(monday, own) === null || monday > bounds.now || monday < bounds.first) throw new RangeError("no week this page draws");
      const mondays = Array.from({ length: WEEKS_DRAWN }, (_, i) => weekAfter(monday, i - WEEKS_DRAWN + 1));
      const kept = (await store.read(project.id, mondays)).map(counted);
      let record = kept.at(-1);
      let closed = record !== null;
      if (monday === bounds.now || (record === null && monday === bounds.last)) {
        [record] = await (await readerNow()).read({ project, weeks: [weekOf(monday, own)] });
        closed = false;
        record = counted(record);
      }
      return { project: project.id, week: monday, ...bounds, closed, record, weeks: mondays.map((m, i) => ({ week: m, record: i === mondays.length - 1 ? record : kept[i] })) };
    },
    /** The last whole week of several projects, for one sentence each: a map of id to its kept record, null where none is kept. One read each. */
    async lastOf(ids) {
      const { last } = weekBounds(now(), zone());
      const got = await Promise.all(ids.map((id) => store.read(id, [last])));
      return new Map(ids.map((id, i) => [id, got[i][0]?.newer === true ? null : counted(got[i][0])]));
    },
    /**
     * What the runs taught (`learnedOf`), an operator's: each pattern with its automation as the file calls it and what can be proposed.
     * `got` the outcomes of 30 days with their automations' names (`readDeliveredByName`), `doc` the triggers file as it reads now, or null.
     */
    async learned({ got, doc = null, project = null }) {
      const report = got?.report;
      if (!["ready", "off", "not-started"].includes(report?.state)) return { state: "unread", list: [] };
      if (report.state !== "ready") return { state: report.state, list: [] };
      const triggerOf = new Map(report.rows.filter((r) => r.pull !== null && r.trigger !== null && (project === null || r.project === project)).map((r) => [r.runId, r.trigger]));
      const ids = [...triggerOf.keys()];
      const parts = Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => ids.slice(i * 500, (i + 1) * 500));
      const [records, folders] = await Promise.all([Promise.all(parts.map((part) => outcomes.getMany(part))).then((all) => all.flat()), outcomes.foldersOf(ids)]);
      const all = learnedOf({ outcomes: records.filter((r) => r !== null), folders, automationOf: (id) => triggerOf.get(id) ?? null, nowMs: now(), max: Infinity });
      const later = await outcomes.laterOf(all.map((l) => l.id));
      const entries = Array.isArray(doc?.triggers) ? doc.triggers : null;
      const floor = Array.isArray(doc?.mergeFloor) ? doc.mergeFloor : [];
      const list = all.filter((l) => !later.has(l.id)).slice(0, LEARNED_MAX).map((l) => {
        const named = (got.names ?? []).find((n) => n.key === l.automation) ?? null;
        const entry = named === null || entries === null ? null : entries[named.index] ?? null;
        const answer = learnedAnswer(l.folder, entry, floor);
        return { ...l, called: named?.label ?? null, index: named?.index ?? null, answer, pageDigest: answer === "propose" ? triggerEntryDigest(entry) : null };
      });
      return { state: "ready", partial: report.coverage.partial === true, list };
    },
    /** A person's Not now to a pattern, for 30 days, or its Undo. */
    async later(id, on) {
      if (on) return outcomes.sayLater(id);
      await outcomes.unsayLater(id);
      return true;
    },
  };
}

/** The console's zone, said once as it starts and tried again each minute until Valkey took it. Returns what ends the trying. */
export function sayZoneOnce(weeks, { setIntervalFn = setInterval, clearIntervalFn = clearInterval } = {}) {
  let timer = null;
  const stop = () => { if (timer !== null) clearIntervalFn(timer); timer = null; };
  const say = () => Promise.resolve().then(() => weeks.sayZone()).then(stop, () => {});
  timer = setIntervalFn(() => void say(), 60_000);
  timer?.unref?.();
  void say();
  return stop;
}

/** A project's last whole week as its Overview says it: `{ record }`, null where none is kept, or `{ unread: true }`. Counts and costs alone. */
export const lastWeekShown = (got, id) => (got instanceof Map ? { record: got.get(id) === null || got.get(id) === undefined ? null : barOf({ week: null, record: got.get(id) }).record } : { unread: true });

const total = (record) => Object.values(record.finished).reduce((a, b) => a + b, 0);
const barOf = ({ week, record }) => (record === null || record.newer === true ? { week, record: null } : { week, record: { finished: record.finished, each: weekEach(record), paid: record.paid, plan: record.plan, totalShort: record.short.some((word) => TASKS_SHORT.includes(word)), tasksShort: record.short.some((word) => KIND_SHORT.includes(word)), costShort: record.short.some((word) => COST_SHORT.includes(word)), total: total(record) } });

/**
 * The week as `role` may read it, plain data for the panel: `{ state, project, week, ... }`, `state` `ready`, `none` (nothing known of it), `newer`
 * or `unread`. `before` is the week before it, and null for this week, which compares nothing. `goalName` the project's goal, a person's words, and
 * `decisions`, `openDecisions`' list: both an operator's.
 */
export function weekShown(got, { role = "viewer", goalName = null, decisions = [] } = {}) {
  if (got === null || got === undefined || got.unread === true) return { state: "unread" };
  const { project, week, now, last, first, closed, record } = got;
  const at = { project, week, now, last, first, isNow: week === now, closed };
  if (record?.newer === true) return { state: "newer", ...at };
  if (record === null) return { state: "none", ...at, weeks: got.weeks.map(barOf) };
  const weeks = got.weeks.map(barOf);
  const operator = role === "operator";
  return {
    state: "ready", ...at, weeks, ...weeks.at(-1).record, toMs: record.toMs, fromMs: record.fromMs, zone: record.zone,
    before: week === now ? null : weeks.at(-2).record,
    goal: record.goal === null ? null : { ...record.goal, name: operator ? goalName : null },
    why: record.short, days: record.days, unsorted: total(record) > 0 && record.finished.none === total(record),
    // What to change is about what can still be changed: the week that is not over and the last one.
    ...(operator && { selfFrom: record.selfFrom, change: week === now || week === last ? weekSuggestions(record, { decisions }) : [] }),
  };
}
