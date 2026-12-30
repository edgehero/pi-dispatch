/**
 * The console's reads of the goals and a person's changes to them (issue #1674, `REQ-GOALS`, `INT-GOALS`), over the reader's own Valkey client. The rules are the
 * worker's: one reader (goal-read.mjs), one look (goal-turn.mjs) and one store (goal-store.mjs), so no page says something else of a goal than its story does.
 *
 *   shown()          every goal as the pages draw it (`goalsShown`), kept `GOALS_KEEP_MS`: Home, Projects and every page of a project ask for it
 *   detail()         one goal's tasks as they stand, what is done for it and what it cost
 *   news(), story()  what happened to all of them, or to one, with one's days of slack
 *   plan(build, who) a preview: what a change does to each goal, over a fresh read. It writes nothing.
 *   moved(move)      what a move on a roadmap does to every goal: the forecasts it leads to, and how each goal stands before and after. It writes nothing.
 *   forget()         the pages read anew: after any act of this console, for a roadmap, a setting or a request that changed changes a goal with it
 *   apply(change, who)  the same change over a read of now. Where a goal it touches was changed since the preview, nothing is written.
 *
 * Words are left out where they are not an operator's (`operator: false`): a goal's name, its sentence, its label, who made it and what a request asks.
 */
import { makeApprovalStore } from "@edgehero/pi-dispatch/approval-state";
import { makeCouncilStore } from "@edgehero/pi-dispatch/council-record";
import { costOf, makeGoalReader, readHolds, standing } from "@edgehero/pi-dispatch/goal-read";
import { goalOrder, heldUp, partKey, tasksWithoutGoal } from "@edgehero/pi-dispatch/goal-state";
import { makeGoalStore } from "@edgehero/pi-dispatch/goal-store";
import { proofOf } from "@edgehero/pi-dispatch/goal-steps";
import { GOAL_NEWS_KEPT } from "@edgehero/pi-dispatch/goal-story";
import { heldChange } from "@edgehero/pi-dispatch/goal-turn";
import { goalsUnder, helpedBy, isEnded, subgoalMap } from "@edgehero/pi-dispatch/goals";
import { dayNumberOf } from "@edgehero/pi-dispatch/project-goal";
import { partsOf } from "@edgehero/pi-dispatch/project-parts";
import { makeQuestionStore } from "@edgehero/pi-dispatch/question-record";
import { jobItemRefOf, makeWorkReader } from "@edgehero/pi-dispatch/roadmap-drive";
import { makeRoadmapAudit } from "@edgehero/pi-dispatch/roadmap-store";
import { readsWith, shiftForecasts } from "@edgehero/pi-dispatch/roadmap-shift";

/** How long a page's read is kept: as the counts beside it on every page (`ROADMAP_NOW_KEEP_MS`). */
export const GOALS_KEEP_MS = 10_000;
/** How often a confirm reads again where somebody wrote in between. */
const TRIES = 3;

const codeOf = (error) => (typeof error?.code === "string" && error.code !== "" ? error.code : "error");
/** A goal without what only a read adds: what a preview was made on, and what its confirm holds the goal to. */
const recordOf = (goal) => { if (goal === undefined) return null; const { from, fileDay, days, ...rest } = goal; return JSON.stringify(rest); };
const saidOf = (entry) => (entry === undefined || entry === null || entry.role === "plan" ? null : entry.goal ?? "none");

/** `standing(read)` of a read as it is, worked out once: a page asks for it several times. */
const stood = new WeakMap();
const standsNow = (read) => stood.get(read) ?? stood.set(read, standing(read)).get(read);

/** The two steps a goal ends in, as a page has them: who said it is an operator's to read. */
const stepsShown = (steps, operator, parts = 0) => {
  if (steps === null) return null;
  const { at, on, ref, by, role } = steps.completed;
  return { completed: { at, ...(on !== undefined && { on }), ...(ref !== undefined && { ref }), ...(role !== undefined && { said: true }), ...(operator && by !== undefined && { by }) }, tested: steps.tested, proven: steps.proven, tests: steps.from !== null || parts > 0 };
};

/** Every goal of `read` (`makeGoalReader`) as the pages draw it, what comes first first. `task` a task whose page asks: `finished` is then the goal it was finished for, or null (issue #1724). */
export function goalsShown(read, { operator = false, task = null } = {}) {
  const now = standsNow(read);
  const parts = new Map(read.projects.flatMap((project) => partsOf(project).map((part) => [partKey(project.id, part.id), part.name])));
  const goals = goalOrder(read.goals, now.goals).map((id) => {
    const [goal, row] = [read.goals.get(id), now.goals.get(id)];
    const kept = read.kept.get(id) ?? null;
    const names = operator ? { name: goal.name, ...(goal.why !== undefined && { why: goal.why }), ...(goal.label !== undefined && { label: goal.label }), made: goal.made ?? null, ...(goal.reached && { said: goal.reached }), ...(goal.ended && { ended: goal.ended }) }
      : { name: null, made: goal.made ? { at: goal.made.at } : null, ...(goal.reached && { said: { at: goal.reached.at } }), ...(goal.ended && { ended: { at: goal.ended.at } }) };
    return {
      id, ...names, from: goal.from, ...(goal.day !== undefined && { own: goal.day }), ...(goal.days && { days: goal.days }), ...(goal.fileDay && { fileDay: goal.fileDay }),
      day: row.day, dayOf: row.dayOf, state: row.state, since: row.steps !== null ? (row.steps.proven ?? row.steps.completed).at : kept !== null && kept.state === row.state ? kept.since : null, spans: kept?.spans ?? [], slack: row.slack,
      steps: stepsShown(row.steps, operator, goal.parts.length), proof: proofOf(row.steps, read.at), ...(row.asks === true && { asks: true }),
      path: row.path, missing: row.missing, without: row.without, later: row.later, tasks: row.own, helps: helpedBy(read.goals, goal).map((g) => g.id), subgoals: row.subgoals, circle: row.circle === true,
      holds: row.holds.map(({ line, ...h }) => ({ ...h, ...(operator && line !== undefined && { line }) })), projects: row.projects, named: goal.projects,
      parts: goal.parts.map((p) => { const key = partKey(p.project, p.part); const at = read.parts.get(key); return { ...p, name: operator ? parts.get(key) ?? null : null, state: at?.state ?? null, since: at?.since ?? null }; }),
      done: [...read.done.values()].filter((d) => d.goal === id).length,
    };
  });
  return { at: read.at, today: read.today, newer: read.unread.length, sorted: [...now.sorted.keys()], goals, ...(task !== null && { finished: [...read.done].find(([ref]) => ref.toLowerCase() === task.toLowerCase())?.[1].goal ?? null }), free: tasksWithoutGoal(now), held: Object.fromEntries(heldUp(now.goals)), tasks: Object.fromEntries([...now.tasks].map(([ref, at]) => [ref, at])) };
}

/**
 * One goal in full, beside its row: `needs` the tasks of its path as they stand (`{ ref, project, lane, start, end, mine, state, after }`, `start` and `end` days' numbers, the day
 * after its last), `later` its tasks in Later, `done` what is finished for it and its subgoals, and `micros` what it cost, every task once.
 */
export function goalDetail(read, id) {
  const now = standsNow(read);
  const row = now.goals.get(id);
  const family = [id, ...goalsUnder(subgoalMap(read.goals), id).map((g) => g.id)];
  const starts = new Map(read.reads.flatMap((p) => Object.entries(p.roadmap?.forecast ?? {}).map(([ref, f]) => [ref, dayNumberOf(f?.start)])));
  const holding = new Set(row.holds.map((h) => h.ref));
  const mine = new Set(row.own.map((t) => t.ref));
  return {
    needs: row.path.map((t) => ({ ref: t.ref, project: t.project, lane: now.lanes.get(t.ref) ?? null, start: starts.get(t.ref) ?? null, end: t.end, after: t.after, mine: mine.has(t.ref), state: holding.has(t.ref) ? "you" : read.ran.has(t.ref.toLowerCase()) ? "work" : "line" })),
    done: [...read.done].filter(([, d]) => family.includes(d.goal)).map(([ref, d]) => ({ ref, project: d.project, at: d.at })).sort((a, b) => b.at - a.at),
    micros: costOf(family, { read, tasks: now.tasks }),
  };
}

/**
 * `makeGoalsService({ redis, logsDir, fs, projects, queues, now })`: `projects()` the parsed projects.json, or null where it could not be read; `queues()` every job queue of the fleet.
 */
export function makeGoalsService({ redis, logsDir, fs, projects, queues = async () => [], now = () => Date.now() }) {
  const audit = typeof logsDir === "string" && logsDir !== "" ? makeRoadmapAudit({ logsDir, ...(fs ? { fs } : {}) }) : { append() { throw Object.assign(new Error("no logs directory"), { code: "no-logs-dir" }); } };
  const store = makeGoalStore({ redis, audit, now });
  // Made on the first read, for a console that is started without a Valkey still draws its pages.
  let held = null;
  const reader = () => {
    if (held !== null) return held;
    const [questions, approvals, councils] = [makeQuestionStore({ redis }), makeApprovalStore({ redis }), makeCouncilStore({ redis, now })];
    held = makeGoalReader({
      redis, store, now, holds: () => readHolds({ questions, approvals, councils, now: now() }), busy: makeWorkReader({ queues, questions: () => questions, refOf: (data) => jobItemRefOf(data)?.toLowerCase() ?? null }),
      projects: () => { const list = projects(); if (list === null) throw Object.assign(new Error("projects.json could not be read"), { code: "projects-unread" }); return list; },
    });
    return held;
  };
  const read = () => reader()();
  const guarded = async (fn) => { try { return await fn(); } catch (error) { return { unreadable: codeOf(error), ...(error?.unanswered === true && { unanswered: true }) }; } };
  let kept = null;
  /** The read the pages share, `{ read }` or `{ unreadable }`: another one where it was begun no later than `since`, for a worker changes goals too and tells no console. */
  const recent = async (since = 0) => {
    const at = now();
    if (kept !== null && kept.at > since && at >= kept.at && at - kept.at < GOALS_KEEP_MS) return kept;
    const mine = epoch;
    const got = await guarded(async () => ({ read: await read() }));
    if (!got.unreadable && mine === epoch) kept = { at, ...got };
    return got;
  };
  // Moved on by each change made here, so a read begun before it is never kept after it.
  let epoch = 0;

  /** The change `build` makes of `read`, held to the rules of what helps what: `{ change, got }` or what `build` refused with. */
  const planned = (now_, build, who) => {
    const { goals = [], gone = [], set = new Map(), ...said } = build(now_, who);
    return said.refusal !== undefined || said.unchanged !== undefined ? said : heldChange(now_, { goals, gone, set }, who);
  };
  return {
    store,
    /** `{ goals, free, held, ... }` (`goalsShown`), or `{ unreadable }`. */
    async shown({ operator = false, task = null } = {}) {
      const got = await recent();
      return got.unreadable ? got : goalsShown(got.read, { operator, task });
    },
    /** `goalDetail` of one goal, null where there is none, or `{ unreadable }`. */
    async detail(id) {
      const got = await recent();
      return got.unreadable ? got : got.read.goals.has(id) ? goalDetail(got.read, id) : null;
    },
    /** What happened to all goals, the newest first. A line's words are an operator's. */
    news: ({ operator = false, n = GOAL_NEWS_KEPT } = {}) => guarded(async () => ({ events: (await store.events(null, n)).map((e) => eventShown(e, operator)) })),
    story: (id, { operator = false } = {}) => guarded(async () => {
      const [events, slack] = await Promise.all([store.events(id), store.slackDays(id)]);
      return { events: events.map((e) => eventShown(e, operator)), slack };
    }),
    /** `{ was, before, after, goals, payload, ... }`, or `build`'s refusal, or `{ problem, goals }`. */
    plan: (build, who) => guarded(async () => {
      const base = await read();
      const out = planned(base, build, who);
      if (out.got === undefined) return out;
      const { change, got } = out;
      const touched = [...change.goals.map((g) => g.id), ...change.gone];
      return {
        read: base, before: got.before, after: got.after, goals: got.goals, events: got.events,
        payload: {
          goals: change.goals, gone: change.gone, set: [...change.set].map(([ref, v]) => [ref, v === null ? null : v.goal ?? "none"]),
          was: touched.map((id) => [id, recordOf(base.goals.get(id))]), said: [...change.set.keys()].map((ref) => [ref, saidOf(base.set.get(ref))]),
        },
      };
    }),
    /**
     * What a move does to the goals (`roadmap-shift.mjs`): `{ roadmap, before, after, goals }`, or `{ unreadable }`. `planned` the roadmap of `project` with the move in it, null where nothing moves on it, `moves`
     * `[{ ref, from, to }]`, `back` whether it is an Undo, `set` a Map of tasks to the word that goes with it, `current` and `facts` the project's roadmap and items as the
     * caller read them. `kept` takes the pages' own read, for a page that shows what a move would do; a preview reads anew.
     */
    moved: ({ kept: shared = false, ...move }) => guarded(async () => {
      const got = shared ? await recent() : { read: await read() };
      if (got.unreadable) return got;
      return movedOver(got.read, move);
    }),
    /** `fn(read)` over the pages' own read, or `{ unreadable }`; `fresh` over a read of now, `since` over one begun after that moment, which the pages share from then on. */
    over: (fn, { fresh = false, since = 0 } = {}) => guarded(async () => { const got = fresh ? { read: await read() } : await recent(since); return got.unreadable ? got : fn(got.read); }),
    forget() { epoch += 1; kept = null; },
    /** A previewed change written: `{ outcome: "applied" }`, `stale` where what it touches changed since, `busy`, or `{ unreadable }`, with `unanswered` where the write was sent: without it nothing was changed. `row` what the audit file says of it, one row or several; `still(read)` what else has to be so, over the very read it is written at. */
    apply: (payload, who, row, { still = () => true } = {}) => guarded(async () => {
      epoch += 1;
      kept = null;
      try {
        for (let tries = 0; tries < TRIES; tries++) {
          const base = await read();
          if (!still(base)) return { outcome: "stale" };
          if (payload.was.some(([id, was]) => recordOf(base.goals.get(id)) !== was) || payload.said.some(([ref, was]) => saidOf(base.set.get(ref)) !== was)) return { outcome: "stale" };
          const set = new Map(payload.set.map(([ref, goal]) => [ref, goal === null ? null : { goal: goal === "none" ? null : goal, at: who.at, by: who.by, role: who.role }]));
          if ([...set.values()].some((v) => v?.goal && (!base.goals.has(v.goal) || isEnded(base.goals.get(v.goal))))) return { outcome: "stale" };
          const out = planned(base, () => ({ goals: payload.goals, gone: payload.gone, set }), who);
          if (out.got === undefined) return { outcome: "stale" };
          if (await store.write({ ...out.got.write, rows: (Array.isArray(row) ? row : [row]).map((r) => ({ ...r, writer: { kind: who.role, by: who.by } })) })) return { outcome: "applied" };
        }
        return { outcome: "busy" };
      } finally {
        epoch += 1;
        kept = null;
      }
    }),
  };
}

/** `moved` over a read: see there. */
export function movedOver(read, { project, planned, moves, back = false, set = null, current = null, facts = null }) {
  // The caller may have read the roadmap after this read was kept: what a move does is then judged on the roadmap it was planned over.
  const own = read.reads.find((r) => r.id === project);
  const stands = own?.roadmap ?? null;
  const settings = read.projects.find((p) => p.id === project)?.roadmap;
  const off = !settings || settings.mode === "off";
  const base = current === null || stands === null || JSON.stringify(stands) === JSON.stringify(current) ? read : { ...read, reads: readsWith(read.reads, { project, roadmap: current }) };
  // A roadmap that is switched off counts for no goal, and its links are still what a forecast goes by.
  const reads = own?.facts || facts === null ? base.reads : base.reads.map((r) => (r.id === project ? { ...r, facts } : r));
  const roadmap = planned === null ? null : shiftForecasts({ planned, project, reads, moves, back, today: base.today });
  const words = new Map(base.set);
  for (const [ref, word] of set ?? []) if (word === null) words.delete(ref); else words.set(ref, word);
  return { roadmap, goals: base.goals, before: standsNow(base), after: off || roadmap === null ? standing(base, { set: words }) : standing({ ...base, reads: readsWith(base.reads, { project, roadmap }) }, { set: words }) };
}

/** A line of a story for who reads it: who did it and what a request asks are an operator's to read. */
const eventShown = (e, operator) => { if (operator) return e; const { by, line, ...rest } = e; return rest; };
