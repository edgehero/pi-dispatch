/**
 * A task dropped on another goal's row of a roadmap (issue #1674, `REQ-GOALS`): `goal-place` gives it that goal and, where it landed in another lane, moves it there, as one change
 * with one preview and one Undo. A drop in the lane it stood in changes its goal alone, as a body without a lane does. The Undo is of what was changed: a goal alone goes back without
 * the lane, and a lane alone as `roadmap-move`'s does.
 *
 * The two are written one after the other, each held to what the preview was made on: first its goal, then its lane. Where the second is refused the answer says that the first
 * was made. A person's alone, as `goal-task` is; an agent moves an item with `roadmap-move`, which gives it no goal.
 */
import { isGoalId } from "@edgehero/pi-dispatch/goals";
import { ROADMAP_LANE_NAMES, planPersonMove } from "@edgehero/pi-dispatch/roadmap-person";
import { escapeInterpreted } from "../panel.mjs";
import { MOVE_WORDS, moveOnGoals } from "./goal-moves.mjs";
import { applyIt, preview, taskAsked, taskChange, taskLines } from "./goals-actions.mjs";
import { applyMove, guard, linesWith, moveAsked, placeWords, laneLength, projectOf, readFor, settingsOf } from "./roadmap-actions.mjs";

const laneName = (lane) => (lane === null ? "no lane" : ROADMAP_LANE_NAMES[lane]);
/** The one action a drop on another row is; its row in the audit file is `goal-task`'s and, of the lane, a person's move. */
const place = {
  name: "goal-place", kind: "goal-place", paid: false, bulk: false, needs: ["goals", "roadmap"],
  preview: guard(async (body, ctx) => {
    const { project: p0, ref, goal, lane, position, above, below, back } = body ?? {};
    const project = projectOf({ project: p0 });
    const wrong = taskAsked({ ref, goal });
    if (wrong) return wrong;
    const stays = lane === undefined && position === undefined && above === undefined && below === undefined;
    const asked = stays ? null : moveAsked({ ref, lane, position, above, below, back });
    const got = await readFor(ctx, project);
    if (!got.read) return got;
    const { read } = got;
    const nowLimit = settingsOf(ctx, project)?.nowLimit ?? null;
    const on = ["now", "next", "later", "notPlanned"].find((l) => (read.current?.roadmap?.lanes?.[l] ?? []).some((e) => (l === "notPlanned" ? e.ref : e) === ref)) ?? null;
    const planned = stays || on === asked.lane ? null : planPersonMove({ project, current: read.current, facts: read.facts, pins: read.pins, refs: [ref], lane: asked.lane, position: asked.position, above: asked.above, below: asked.below, nowLimit });
    if (planned?.refusal) return { refusal: planned.refusal };
    const change = taskChange(ref, goal);
    // The goal may be the one it has by now, where somebody gave it that one since the page was drawn: then only its lane changes.
    let words = null;
    const task = await preview(ctx, (now, who) => { const out = change.build(now, who); words = out.set ?? null; return out; }, (said) => {
      const { head, then } = taskLines(said, ref, goal);
      return { target: isGoalId(goal) ? goal : ref, name: isGoalId(goal) ? said.goals.get(goal).name : null, ref, row: { ref, for: goal === "" ? null : goal }, summary: [head, ...then] };
    });
    if (task.refusal) return task;
    if (task.unchanged && planned === null) return task;
    const goals = await moveOnGoals(ctx, { project, planned: planned ?? { roadmap: read.current?.roadmap, changes: [{ ref, from: on, to: on }] }, read, set: words, back: back === true && planned !== null, operator: true });
    if (goals.lines[0] === MOVE_WORDS.unread) return { refusal: "The goals could not be read, so nothing was changed. Try again in a moment.", status: 503, state: "valkey" };
    const [head, ...then] = task.unchanged ? [`Move ${ref} from ${laneName(on)} to ${laneName(asked.lane)}`] : task.summary;
    const move = planned === null ? null : planned.changes[0];
    return {
      target: task.target ?? ref,
      payload: {
        project, ref, goal, name: task.payload?.name ?? null, task: task.unchanged ? null : { target: task.target, payload: task.payload }, was: { goal: change.was, lane: on, position: move?.fromAt ?? null },
        move: planned === null ? null : { project, roadmap: goals.roadmap, expectedId: planned.expectedId, back: back === true, changes: planned.changes, pinMoves: planned.pinMoves },
      },
      ...linesWith(goals, [
        head, ...then,
        ...(move === null ? [`It stays in ${laneName(on)}`] : [...(task.unchanged ? [] : [`It moves from ${laneName(on)} to ${laneName(move.to)}`]), `It then stands ${placeWords(move.to, move.toAt, laneLength(planned.roadmap, move.to))}`]),
        ...(planned?.pinMoves ?? []).map((m) => (m.to === null ? "Its pin comes off with it" : `Its pin goes with it: pinned to ${laneName(m.to)}`)),
        ...(planned !== null && planned.overNow !== null ? [`Now then holds ${planned.overNow} items, over the project's limit of ${nowLimit}: the flow asks to move one out`] : []),
        "Audited as goal-place, and in the roadmap's own log",
      ]),
      extra: { overNow: planned !== null && planned.overNow !== null, goals: true },
    };
  }),
  async apply(entry, ctx) {
    const { task, move } = entry.payload;
    if (task !== null) {
      const done = await applyIt("goal-task")(task, ctx);
      if (!done.ok) return done;
    }
    if (move === null) return { ok: true };
    const moved = await applyMove(move, ctx);
    return moved.ok || task === null ? moved : { ...moved, invalid: `Its goal was changed, and its lane was not: ${moved.invalid}`, partial: true };
  },
};

export const GOAL_PLACE_ACTIONS = Object.freeze([place]);
export const GOAL_PLACE_WRITE_RULES = Object.freeze({
  "goal-place": {
    fields: ["project", "ref", "goal", "lane", "position", "above", "below", "back"], danger: false, undo: () => "Put the task back where it was, and for what it was",
    inverse: ({ payload: { project, ref, was, task, move } }) => {
      const lane = { lane: was.lane, ...(was.position !== null && { position: was.position }) };
      if (task === null) return { action: "roadmap-move", body: { project, ref, ...lane, back: true } };
      return { action: "goal-place", body: { project, ref, goal: was.goal, ...(move !== null && lane), back: true } };
    },
    confirmLabel: ({ payload }) => (payload.move === null ? "Change its goal" : payload.task === null ? "Move" : "Move it and change its goal"),
    done: ({ payload }) => `${payload.ref} is for ${payload.name === null ? (payload.goal === "none" ? "no goal" : "what it was") : escapeInterpreted(payload.name)}${payload.move === null ? "" : `, and in ${laneName(payload.move.changes[0].to)}`}`,
  },
});
