/**
 * What a move on a roadmap does to the goals (issue #1674, `REQ-GOALS`), said before anybody confirms it: each goal it changes, with its slack before and after. It is a sum over
 * the forecasts the roadmap holds (`roadmap-shift.mjs`, `goal-state.mjs`) and no model is asked. A goal that stays as it is is not named, and a move no goal feels says so.
 *
 * A goal's name is a person's words: an operator reads it, an agent reads the goal's id.
 */
import { isEnded } from "@edgehero/pi-dispatch/goals";
import { dayOf } from "@edgehero/pi-dispatch/goal-read";
import { goalOrder } from "@edgehero/pi-dispatch/goal-state";
import { shiftForecasts } from "@edgehero/pi-dispatch/roadmap-shift";
import { escapeInterpreted } from "../panel.mjs";
import { goalSlackWords, missingWords } from "./goal-part.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";

export const MOVE_WORDS = Object.freeze({
  none: "No goal changes",
  same: "No goal gets more or less slack",
  unread: "What it does to the goals could not be read",
});

const named = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** A slack as an order: what is better is higher. One nobody knows is neither. */
const worth = ({ word, days }) => (word === "completed" ? Infinity : word === "later" ? -Infinity : days);
export const effectTone = (was, now) => { const [a, b] = [worth(was), worth(now)]; return a === null || b === null || a === b ? "idle" : b < a ? "failed" : "ok"; };

/**
 * What each goal feels of a move, `[{ id, name, was, now, tone, why }]`, the ones the moved items are for first: `was` and `now` its slack in words, `why` why a slack is not known.
 * `got` the goals service's `moved`, `refs` the items, `short` a reference as the page draws it. `operator` whether a goal's name may be said.
 */
export function moveEffects({ before, after, goals }, { refs, operator, short = (ref) => ref }) {
  const moved = new Set(refs.map((r) => r.toLowerCase()));
  const holds = (row) => row !== undefined && [...row.own, ...row.path].some((t) => moved.has(t.ref.toLowerCase()));
  const own = (row) => row !== undefined && row.own.some((t) => moved.has(t.ref.toLowerCase()));
  const nameOf = (id) => (operator ? goals.get(id).name : `goal ${id}`);
  const rows = goalOrder(goals, after.goals).filter((id) => !isEnded(goals.get(id)) && before.goals.has(id)).flatMap((id) => {
    const [was, now] = [before.goals.get(id), after.goals.get(id)];
    const [old, next] = [goalSlackWords(was.slack), goalSlackWords(now.slack)];
    const unknown = now.slack.word === "unknown" && (holds(was) || holds(now));
    if (old === next && !unknown) return [];
    // A goal that has no task in Later itself waits for the subgoal that has: that one's name says more than the same words twice.
    const late = now.slack.word === "later" && !now.own.some((t) => t.lane === "later") ? now.subgoals.filter((g) => after.goals.get(g)?.slack.word === "later") : [];
    const why = now.slack.word === "unknown" ? missingWords({ got: { missing: now.missing, projects: now.without } }, short).slice(0, 2).join(" ") : "";
    return [{ id, name: nameOf(id), was: old, now: late.length > 0 ? `waits for ${named(late.map(nameOf))}` : next, tone: effectTone(was.slack, now.slack), why, own: own(was) || own(now) }];
  });
  return [...rows.filter((r) => r.own), ...rows.filter((r) => !r.own)].map(({ own: _, ...row }) => row);
}

/** An effect as a sentence, for a summary and a log. */
const effectText = (e) => `${escapeInterpreted(e.name)}: ${e.was} now, ${e.now} then${e.why === "" ? "" : `. ${e.why.replace(/\.$/, "")}`}`;
/** The same as a line of the preview's bar and of pi's suggestion: the name, before, an arrow, after. */
export const effectHtml = (e) => html`<span class="ef-l"><b>${e.name}</b><span>${e.was}</span>${ui.icon("chev-r", { size: "sm" })}<span class="sr">then </span><b class="${`tone-${e.tone}`}">${e.now}</b></span>${e.why === "" ? null : html`<small>${e.why}</small>`}`;

/** The effects as the WorkRoadmapCalm card lists them, a line for each goal. */
export const effectsHtml = (effects) => html`<ul class="ef">${effects.map((e) => html`<li><span>${e.name}</span><span>${e.was}</span>${ui.icon("chev-r", { size: "sm" })}<b class="${`tone-${e.tone}`}"><span class="sr">then </span>${e.now}</b>${e.why === "" ? null : html`<small>${e.why}</small>`}</li>`)}</ul>`;

/**
 * A planned move with what it does to the goals: `{ roadmap, effects, felt, lines, bar }`: the roadmap to write, its forecasts after the move, whether a goal's words change with it
 * or nobody could read that, then the goals' lines as text and as the bar draws them. `planned` `roadmap-person.mjs`' plan over `read`, its roadmap null where nothing moves, `set` what goes with it of the tasks' goals, `back` whether it is an Undo, `forecasts` false where the roadmap brings
 * its own. A console that has no goals service,
 * or whose goals did not read, still moves: the forecasts are then the project's own.
 */
export async function moveOnGoals(ctx, { project, planned, read, set = null, back = false, forecasts = true, operator }) {
  const moves = planned.changes;
  const refs = moves.map((m) => m.ref);
  const shifts = forecasts ? moves : [];
  const got = typeof ctx.a.goals?.moved === "function" ? await ctx.a.goals.moved({ project, planned: planned.roadmap, moves: shifts, back, set, facts: read.facts ?? null }) : null;
  if (got === null || got.unreadable) {
    const roadmap = planned.roadmap === null ? null : shiftForecasts({ planned: planned.roadmap, project, reads: [{ id: project, roadmap: read.current?.roadmap ?? null, facts: read.facts }], moves: shifts, back, today: dayOf(ctx.now()) });
    const lines = got === null ? [] : [MOVE_WORDS.unread];
    return { roadmap, effects: [], felt: got !== null, lines, bar: lines };
  }
  const effects = moveEffects(got, { refs, operator });
  const lines = effects.length > 0 ? effects.map(effectText) : [...got.goals.values()].some((g) => !isEnded(g)) ? [set === null ? MOVE_WORDS.none : MOVE_WORDS.same] : [];
  return { roadmap: got.roadmap, effects, felt: effects.some((e) => e.was !== e.now), lines, bar: effects.length > 0 ? effects.map(effectHtml) : lines };
}
