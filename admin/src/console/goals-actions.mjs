/**
 * What a person changes of the goals (issue #1674, `REQ-GOALS`), each with a preview, an Undo and a row in the roadmaps' audit file:
 *
 *   goal-make      a new goal: its name, what it is for, its day, the goals it helps and what belongs to it
 *   goal-change    any of those. A field that is left out stays; one that is empty goes
 *   goal-help      let a goal help another one too, or no longer (`on`)
 *   goal-reached   say that a goal without subgoals is completed, or take that back (`on`); or that it is not yet, where its page asked (`later`). The name is the one of before #1723,
 *                  as the audit files have it
 *   goal-end       end a goal, or go on with an ended one (`again`). Its subgoals stay with the other goals they help
 *   goal-task      give a task a goal, say that it is for none (`none`), or take back what was said (empty)
 *   goal-place     give a task another goal and move it to a lane, as a drop on the Roadmap does (`goal-place.mjs`)
 *   goal-unmake    take a goal out that was just made: the Undo of `goal-make` alone
 *
 * A PREVIEW SAYS WHAT THE CHANGE DOES: the slack of each goal it touches before and after, and that one is completed or proven, or is not any more. What can not be is refused there and
 * named: a circle with the goals in it, a fourth level, a ninth subgoal. A day after that of a goal it helps is a warning.
 *
 * A PERSON'S ALONE (`action-policy.mjs`, `PAGE_UNASKABLE`): no job, tool, agent token, Assistant or kept page says what the work is measured against. Nothing here starts a run, writes
 * projects.json or asks a forge.
 */
import { randomBytes } from "node:crypto";
import { GOAL_LEVELS_MAX, GOAL_SUBGOALS_MAX, goalFieldsOf, isEnded, isGoalId, laterThan, storedGoalOf } from "@edgehero/pi-dispatch/goals";
import { isOver } from "@edgehero/pi-dispatch/goal-steps";
import { issueOfPull, partKey } from "@edgehero/pi-dispatch/goal-state";
import { LOCAL_ITEM_RE } from "@edgehero/pi-dispatch/local-item";
import { ROADMAP_REF_RE } from "@edgehero/pi-dispatch/roadmap-plan";
import { escapeInterpreted } from "../panel.mjs";
import { dayWords, goalSlackWords } from "./goal-part.mjs";
import { byOf, roleOf } from "./roadmap-actions.mjs";

export const GOAL_SET_ACTION_NAMES = Object.freeze(["goal-make", "goal-change", "goal-help", "goal-reached", "goal-end", "goal-task", "goal-place", "goal-unmake"]);
const FIELDS = Object.freeze(["name", "why", "day", "helps", "projects", "parts", "label"]);

const refuse = (refusal, status = 409) => ({ refusal, status });
const UNREAD = "The goals could not be read, so nothing was changed. Try again in a moment.";
const PROJECTS_UNREAD = "projects.json could not be read, so nothing was changed. Try again in a moment.";
const GONE = "There is no such goal any more. Reload the page; nothing was changed.";
export const STALE = "This goal was changed since the preview, so nothing was saved: preview it again";
const NOT_WRITTEN = "The goals could not be read, or the change could not be written down, so nothing was changed. Try again in a moment";
export const UNSURE = "Valkey did not answer the write, so this may or may not have happened: reload the page to see";

export const nameOf = (goal) => escapeInterpreted(goal.name);
export const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
export const whoOf = (ctx) => ({ at: ctx.now(), by: byOf(ctx), role: roleOf(ctx) });
const absent = (v) => v === undefined || v === null;

/** A list of a body: the ticked chips, or one value alone. */
const listOf = (value, name) => {
  const list = typeof value === "string" ? value.split(/[\s,]+/).filter((v) => v !== "") : value;
  return Array.isArray(list) && list.every((v) => typeof v === "string") ? { list: [...new Set(list)] } : { refusal: `${name} must be a list` };
};

/** The goal `was` with what `body` says of it, or the refusal. `projects` the parsed projects.json, `goals` all goals. */
function goalWith(body, was, { projects, goals }) {
  const given = Object.fromEntries(FIELDS.map((key) => [key, body[key]]).filter(([, value]) => !absent(value)));
  for (const key of ["helps", "projects", "parts"]) {
    if (given[key] === undefined) continue;
    const got = listOf(given[key], key);
    if (got.refusal) return got;
    given[key] = got.list;
  }
  if (given.parts !== undefined) given.parts = given.parts.map((key) => { const [project, part] = key.split("/"); return { project, part }; });
  const next = { name: was?.name, why: was?.why, day: was?.day, projects: was?.projects ?? [], parts: was?.parts ?? [], label: was?.label, ...given };
  // What was there already stays, also a project or a part that is gone from projects.json: only what is given new is held to it.
  const known = { projects: next.projects.filter((id) => projects.some((p) => p.id === id)), parts: given.parts ?? [] };
  if (given.projects !== undefined && known.projects.length < next.projects.length) return { refusal: "A goal names only projects that projects.json has" };
  const checked = goalFieldsOf({ ...next, ...known }, { projects });
  if (checked.refusal) return checked;
  const helps = given.helps ?? was?.helps ?? [];
  const wrong = (given.helps ?? []).find((id) => !isGoalId(id) || !goals.has(id) || (isEnded(goals.get(id)) && !(was?.helps ?? []).includes(id)));
  if (wrong !== undefined) return { refusal: "A goal it is to help is not there, or was ended. Reload the page" };
  return { goal: { ...checked.goal, projects: given.projects === undefined ? was?.projects ?? [] : checked.goal.projects, parts: given.parts === undefined ? was?.parts ?? [] : checked.goal.parts, helps } };
}

/** Why the links can not be, as a sentence with the goals' names. */
function problemWords({ problem, goals }) {
  const name = (id) => nameOf(goals.get(id));
  if (problem.why === "deep") return `Goals go ${GOAL_LEVELS_MAX === 3 ? "three" : GOAL_LEVELS_MAX} levels deep. This would be the fourth. Nothing was saved.`;
  if (problem.why === "many") return `${name(problem.id)} has ${GOAL_SUBGOALS_MAX} subgoals, the most one goal can have. Nothing was saved.`;
  if (problem.why === "gone") return `${name(problem.id)} helps a goal that is not there. Change what it helps first; nothing was saved.`;
  // The goals between the two, in the order they help each other: the first one is what somebody wanted to help the second.
  const [id, on, ...rest] = problem.ids;
  if (on === undefined) return `${name(id)} can't help itself. Nothing was saved.`;
  return rest.length === 0 ? `${name(on)} already helps ${name(id)}, so ${name(id)} can't help it. Nothing was saved.` : `${name(on)} already helps ${name(id)} through ${listed(rest.map(name))}, so ${name(id)} can't help it. Nothing was saved.`;
}

/** What a change did to each goal, a sentence each: the ones it is about first, `but` one whose own line says it already. */
export function effectWords({ before, after, goals }, about, but = null) {
  const order = [...about, ...[...after.goals.keys()].filter((id) => !about.includes(id))].filter((id) => id !== but);
  return order.flatMap((id) => {
    const [was, now] = [before.goals.get(id), after.goals.get(id)];
    if (was === undefined || now === undefined || isEnded(goals.get(id))) return [];
    const name = nameOf(goals.get(id));
    if (was.state !== now.state && (isOver(was.state) || isOver(now.state))) return [isOver(now.state) ? `${name} is ${now.state} then${was.state === "proven" ? ", and no longer proven" : ""}` : `${name} is not ${was.state} any more then`];
    const [old, next] = [goalSlackWords(was.slack), goalSlackWords(now.slack)];
    return old === next ? [] : [`${name}: ${old} now, ${next} then`];
  });
}
/** That a goal is completed from the moment it is made, and that nobody knows yet whether a part keeps a completed goal open. A person's word holds until a part breaks, so there it says nothing. */
const madeOver = ({ after, goals }, id) => (isOver(after.goals.get(id)?.state) ? [`${nameOf(goals.get(id))} is completed as soon as it is made: all that belongs to it works`] : []);
const unlooked = ({ after, goals, read }, id, was) => (!isOver(after.goals.get(id)?.state) || goals.get(id).reached !== undefined ? [] : goals.get(id).parts
  .filter((p) => read.parts.get(partKey(p.project, p.part)) === null && !was.parts.some((x) => x.project === p.project && x.part === p.part))
  .map((p) => `Nobody could read ${p.project}/${p.part} yet: ${nameOf(goals.get(id))} is open again if it does not work`));
export const laterWords = (goals, id, today) => laterThan(goals, id).map((g) => `${dayWords(goals.get(id).day, today)} is after ${nameOf(g)}, ${dayWords(g.day, today)}. That goal would wait for it`);

/** The preview every one of them shares: `build(read, who)` answers the change, or a refusal; `say(got)` its lines and what is kept for the Undo. */
export async function preview(ctx, build, say) {
  const got = await ctx.a.goals.plan(build, whoOf(ctx));
  if (got.unreadable) return { ...refuse(got.unreadable === "projects-unread" ? PROJECTS_UNREAD : UNREAD, 503), state: "valkey" };
  if (got.problem) return refuse(problemWords(got));
  if (got.refusal || got.unchanged) return got;
  const { summary, target, ...more } = say(got);
  // The first change of a goal of projects.json, or the first task or link given to it: from then on its record counts, also after an Undo.
  const first = got.payload.goals.map((g) => got.read.goals.get(g.id)).filter((g) => g?.from === "file");
  const kept = first.length === 0 ? [] : [`projects.json stays as it is: from now on ${first.length > 1 ? "these goals are" : `${first[0].id === target ? "this goal" : nameOf(first[0])} is`} changed here, also after an Undo`];
  const dayless = first.filter((g) => g.days !== undefined && got.goals.get(g.id).day === undefined).map((g) => `${nameOf(g)} has two days in projects.json, and none from now on until you give it one`);
  return { target, payload: { change: got.payload, ...more }, summary: [...summary, ...dayless, ...kept] };
}
/** What is said of a change that was not written, or of which nobody knows. */
export const unwritten = (got) => (got.unanswered === true ? { invalid: UNSURE, partial: true } : { invalid: got.unreadable === "no-logs-dir" ? "This console has no logs directory, so the change could not be written down and nothing was changed" : NOT_WRITTEN });
export const applyIt = (outcome) => async (entry, ctx) => {
  const { change, row = {} } = entry.payload;
  const got = await ctx.a.goals.apply(change, whoOf(ctx), { outcome, goal: entry.target, ...row });
  if (got.unreadable) return unwritten(got);
  if (got.outcome === "stale") return { invalid: STALE };
  if (got.outcome === "busy") return { invalid: "The goals were being changed at the same moment, so nothing was saved: try again" };
  // Issue #1724: a goal that was made opens on its own page, which says how to begin.
  return { ok: true, ...(outcome === "goal-made" && { goalMade: entry.target }) };
};
/** The record `goal` is stored as, with what `fields` puts in place of its own: a field that is undefined goes. */
const recordWith = (goal, fields) => {
  const next = { ...storedGoalOf(goal), ...fields };
  for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key];
  return next;
};
/** The goal a body names, `{ goal }`, or the refusal. */
const goalOf = (read, id, { ended = false } = {}) => {
  const goal = isGoalId(id) ? read.goals.get(id) : undefined;
  if (goal === undefined) return refuse(isGoalId(id) && read.unread.includes(id) ? "A newer release of pi-dispatch wrote this goal, so this console cannot change it. Upgrade the console." : GONE, 404);
  return isEnded(goal) && !ended ? refuse("This goal was ended. Go on with it first; nothing was changed.") : { goal };
};
/** What a goal's fields are, as a body that puts them back. */
const bodyOf = (goal) => ({ name: goal.name, why: goal.why ?? "", day: goal.day ?? "", helps: [...goal.helps], projects: [...goal.projects], parts: goal.parts.map((p) => `${p.project}/${p.part}`), label: goal.label ?? "" });

/** What of a goal a change says otherwise, as sentences. `goals` names the ones it helps. */
function changedWords(was, now, { goals, today }) {
  const out = [];
  const names = (ids) => listed(ids.map((id) => nameOf(goals.get(id))));
  if (now.name !== was.name) out.push(`Its name: ${escapeInterpreted(was.name)} becomes ${escapeInterpreted(now.name)}`);
  if (now.why !== was.why) out.push(now.why === undefined ? "Nothing says what it is for" : `What it is for: ${escapeInterpreted(now.why)}`);
  if (now.day !== was.day) out.push(`Its day: ${was.day === undefined ? "none" : dayWords(was.day, today)} becomes ${now.day === undefined ? "none" : dayWords(now.day, today)}`);
  const [more, less] = [now.helps.filter((id) => !was.helps.includes(id) && goals.has(id)), was.helps.filter((id) => !now.helps.includes(id) && goals.has(id))];
  if (more.length > 0) out.push(`It helps ${names(more)}`);
  if (less.length > 0) out.push(`It no longer helps ${names(less)}`);
  const said = (g) => JSON.stringify([g.projects, g.parts, g.label ?? null]);
  if (said(now) !== said(was)) out.push(`What belongs to it: ${belongsWords(now)}`);
  return out;
}
/** What belongs to a goal, in words. */
const belongsWords = (goal) => listed([...goal.projects.map((id) => `the project ${id}`), ...goal.parts.map((p) => `the part ${p.part} of ${p.project}`), ...(goal.label === undefined ? [] : [`the label ${escapeInterpreted(goal.label)}`])]) || "what a person or pi gives it";

const make = {
  name: "goal-make", kind: "goal-make", paid: false, bulk: false, needs: ["goals"],
  async preview(body, ctx) {
    const { name, why, day, helps, projects, parts, label } = body ?? {};
    const id = `g${randomBytes(6).toString("hex")}`;
    return preview(ctx, (read, who) => {
      const got = goalWith({ name: name ?? "", why, day, helps, projects, parts, label }, null, read);
      if (got.refusal) return refuse(`${got.refusal}. Nothing was made.`, 400);
      return { goals: [{ v: 1, id, ...got.goal, made: who }] };
    }, (got) => {
      const goal = got.goals.get(id);
      const helped = goal.helps.map((on) => nameOf(got.goals.get(on)));
      return {
        target: id, name: goal.name, row: { config: { ...bodyOf(goal) } },
        summary: [`Make the goal ${nameOf(goal)}${goal.day === undefined ? ", with no day" : `, by ${dayWords(goal.day, got.read.today)}`}`, helped.length === 0 ? "It helps no other goal" : `It helps ${listed(helped)}`, `What belongs to it: ${belongsWords(goal)}`, ...laterWords(got.goals, id, got.read.today), ...madeOver(got, id), ...effectWords(got, []), "It starts nothing and costs nothing"],
      };
    });
  },
  apply: applyIt("goal-made"),
};

const change = {
  name: "goal-change", kind: "goal-change", paid: false, bulk: false, needs: ["goals"],
  async preview(body, ctx) {
    const { goal: id, name, why, day, helps, projects, parts, label } = body ?? {};
    let was = null;
    return preview(ctx, (read) => {
      const at = goalOf(read, id);
      if (at.refusal) return at;
      was = storedGoalOf(at.goal);
      const got = goalWith({ name, why, day, helps, projects, parts, label }, was, read);
      if (got.refusal) return refuse(`${got.refusal}. Nothing was changed.`, 400);
      const next = recordWith(at.goal, { why: undefined, day: undefined, label: undefined, ...got.goal });
      const own = (g) => JSON.stringify(bodyOf(g));
      return own(next) === own(was) && at.goal.days === undefined ? { unchanged: `${nameOf(was)} says that already; nothing was changed` } : { goals: [next] };
    }, (got) => {
      const [goal, { today }] = [got.goals.get(id), got.read];
      return {
        target: id, name: goal.name, before: bodyOf(was), row: { before: bodyOf(was), config: bodyOf(goal) },
        summary: [`Change the goal ${nameOf(was)}`, ...changedWords(was, goal, { goals: got.goals, today }), ...(goal.day === was.day ? [] : laterWords(got.goals, id, today)), ...unlooked(got, id, was), ...effectWords(got, [id])],
      };
    });
  },
  apply: applyIt("goal-changed"),
};

const help = {
  name: "goal-help", kind: "goal-help", paid: false, bulk: false, needs: ["goals"],
  async preview(body, ctx) {
    const { goal: id, helps: on, stop } = body ?? {};
    if (stop !== undefined && stop !== true) return refuse("stop must be true or left out", 400);
    const no = stop === true;
    return preview(ctx, (read) => {
      const at = goalOf(read, id);
      if (at.refusal) return at;
      const other = goalOf(read, on);
      if (other.refusal) return other;
      const has = at.goal.helps.includes(on);
      if (has !== no) return { unchanged: `${nameOf(at.goal)} ${no ? "does not help" : "helps"} ${nameOf(other.goal)} already; nothing was changed` };
      return { goals: [recordWith(at.goal, { helps: no ? at.goal.helps.filter((x) => x !== on) : [...at.goal.helps, on] })] };
    }, (got) => ({
      target: id, name: got.goals.get(id).name, on: got.goals.get(on).name, body: { goal: id, helps: on, ...(!no && { stop: true }) }, no, row: { helps: on, stop: no },
      summary: [`${nameOf(got.goals.get(id))} ${no ? "no longer helps" : "helps"} ${nameOf(got.goals.get(on))}`, ...(no ? [] : laterWords(got.goals, id, got.read.today)), ...effectWords(got, [on, id])],
    }));
  },
  apply: applyIt("goal-changed"),
};

/** Where its page asked whether a goal is completed: that it is not yet, so the page asks no more, or (`later` false) that it may ask again. */
function notYet(id, later, on, ctx) {
  if (typeof later !== "boolean" || on !== undefined) return refuse("later must be true or false, and stands without on", 400);
  return preview(ctx, (read, who) => {
    const at = goalOf(read, id);
    if (at.refusal) return at;
    if (later === (at.goal.notYet !== undefined)) return { unchanged: `${nameOf(at.goal)} ${later ? "is said not to be completed yet" : "asks already"}; nothing was changed` };
    return { goals: [recordWith(at.goal, { notYet: later ? who : undefined })] };
  }, (got) => ({
    target: id, name: got.goals.get(id).name, later, row: { later },
    summary: later ? [`${nameOf(got.goals.get(id))} is not completed yet`, "Its page asks no more. Say it there yourself once it is", "It closes no task"] : [`Ask again whether ${nameOf(got.goals.get(id))} is completed`, "It closes no task"],
  }));
}
const reached = {
  name: "goal-reached", kind: "goal-reached", paid: false, bulk: false, needs: ["goals"],
  async preview(body, ctx) {
    const { goal: id, on, later } = body ?? {};
    if (later !== undefined) return notYet(id, later, on, ctx);
    if (typeof on !== "boolean") return refuse("on must be true or false", 400);
    return preview(ctx, (read, who) => {
      const at = goalOf(read, id);
      if (at.refusal) return at;
      if (on && [...read.goals.values()].some((g) => !isEnded(g) && g.helps.includes(id))) return refuse(`${nameOf(at.goal)} has subgoals: it is completed once they all are. Nothing was changed.`);
      if (!on && at.goal.reached === undefined) return { unchanged: `Nobody said that ${nameOf(at.goal)} is completed; nothing was changed` };
      if (on && at.goal.reached !== undefined) return { unchanged: `${nameOf(at.goal)} is said to be completed already; nothing was changed` };
      return { goals: [recordWith(at.goal, { reached: on ? who : undefined, ...(on && { notYet: undefined }) })] };
    }, (got) => ({
      target: id, name: got.goals.get(id).name, on, row: { on },
      summary: [on ? `Say that ${nameOf(got.goals.get(id))} is completed` : `Take back that ${nameOf(got.goals.get(id))} is completed`, ...effectWords(got, [], id), ...(on ? [got.goals.get(id).parts.length > 0 ? "It goes back by itself when a part of it breaks" : "Nothing tests it, so it does not become proven by itself"] : ["Its tasks and parts say from now on whether it is completed"]), "It closes no task"],
    }));
  },
  apply: applyIt("goal-reached"),
};

const end = {
  name: "goal-end", kind: "goal-end", paid: false, bulk: false, needs: ["goals"],
  async preview(body, ctx) {
    const { goal: id, again } = body ?? {};
    if (again !== undefined && again !== true) return refuse("again must be true or left out", 400);
    const on = again === true;
    return preview(ctx, (read, who) => {
      const at = goalOf(read, id, { ended: true });
      if (at.refusal) return at;
      if (isEnded(at.goal) !== on) return { unchanged: `${nameOf(at.goal)} ${on ? "was not ended" : "was ended already"}; nothing was changed` };
      return { goals: [recordWith(at.goal, { ended: on ? undefined : who })] };
    }, (got) => {
      const name = nameOf(got.goals.get(id));
      const subs = [...got.goals.values()].filter((g) => !isEnded(g) && g.helps.includes(id));
      const [alone, others] = [subs.filter((g) => !g.helps.some((x) => x !== id && got.goals.has(x) && !isEnded(got.goals.get(x)))), subs.filter((g) => g.helps.some((x) => x !== id && got.goals.has(x) && !isEnded(got.goals.get(x))))];
      return {
        target: id, name: got.goals.get(id).name, again: on, row: { again: on },
        summary: on ? [`Go on with ${name}`, "Its subgoals and its tasks count for it again", ...effectWords(got, [id])] : [
          `End ${name}`, ...(others.length > 0 ? [`${listed(others.map(nameOf))} ${others.length === 1 ? "stays" : "stay"} with the other goals ${others.length === 1 ? "it helps" : "they help"}`] : []),
          ...(alone.length > 0 ? [`${listed(alone.map(nameOf))} then ${alone.length === 1 ? "helps" : "help"} no other goal`] : []), "Its own tasks are for no goal until somebody gives them one; none is closed", ...effectWords(got, []), "Its story stays",
        ],
      };
    });
  },
  apply: applyIt("goal-ended"),
};

/**
 * The change that gives task `ref` goal `id` (`none` for no goal, empty to take back what was said), for the goals service's `plan`: `{ build, was }`, `was` what a person or pi had
 * said of it before, as the same field.
 */
export function taskChange(ref, id) {
  const key = ref.toLowerCase();
  const out = { was: "", build(read, who) {
    const at = isGoalId(id) ? goalOf(read, id) : null;
    if (at?.refusal) return at;
    if (!LOCAL_ITEM_RE.test(ref) && !read.reads.some((p) => (p.facts?.items ?? []).some((i) => i.ref.toLowerCase() === key)) && !read.done.has(key)) return refuse(`${ref} is no open task of a project with a roadmap, as far as its last read knows. Nothing was changed.`, 404);
    // A pull request that closes an open issue is that issue's work (`openTasks`): a goal of its own would say nothing.
    const items = read.reads.flatMap((p) => p.facts?.items ?? []);
    const issue = id === "" ? null : issueOfPull(items.find((i) => i.ref.toLowerCase() === key), new Set(items.map((i) => i.ref)));
    if (issue !== null) return refuse(`${ref} closes ${issue}, so it is for what ${issue} is for. Give ${issue} the goal. Nothing was changed`);
    const said = read.set.get(key);
    out.was = said === undefined || said.role === "plan" ? "" : said.goal ?? "none";
    if (out.was === id) return { unchanged: `${ref} is ${id === "" ? "with no word of a person" : "said to be so"} already; nothing was changed` };
    return { set: new Map([[key, id === "" ? null : { goal: id === "none" ? null : id, ...who }]]) };
  } };
  return out;
}
/** What `taskChange` did, in words: what is asked, and whose the task was and is where that is another goal. `ids` the two goals. */
export function taskLines(got, ref, id) {
  const of = (now) => [...now.tasks].find(([r]) => r.toLowerCase() === ref.toLowerCase())?.[1]?.goal ?? null;
  const [old, next] = [of(got.before), of(got.after)];
  const name = (g) => (g === null ? "no goal" : nameOf(got.goals.get(g)));
  return {
    head: id === "" ? `Take back what was said of ${ref}` : id === "none" ? `${ref} is for no goal` : `${ref} is for ${name(id)}`,
    then: old === next ? [] : [`It was for ${name(old)}, and is for ${name(next)} then`], ids: [old, next].filter((g) => g !== null),
  };
}
/** Whether a body names a goal of a task as those two take it, or the refusal. */
export const taskAsked = ({ ref, goal: id }) => {
  if (typeof ref !== "string" || (!ROADMAP_REF_RE.test(ref) && !LOCAL_ITEM_RE.test(ref))) return refuse("ref must name a task as the roadmap spells it, such as github:acme/web#12", 400);
  if (typeof id !== "string" || (id !== "" && id !== "none" && !isGoalId(id))) return refuse("goal must be a goal's id, none, or empty to take back what was said", 400);
  return null;
};

const task = {
  name: "goal-task", kind: "goal-task", paid: false, bulk: false, needs: ["goals"],
  async preview(body, ctx) {
    const { ref, goal: id } = body ?? {};
    const wrong = taskAsked({ ref, goal: id });
    if (wrong) return wrong;
    const local = LOCAL_ITEM_RE.test(ref);
    // A task on a folder is on no roadmap: whether it is there is its own record's to say.
    if (local) {
      const at = await ctx.a.folderTasks?.read?.(ref);
      if (at === undefined || at?.unreadable) return { ...refuse("The deployment's Valkey did not answer, so whether this task is still there is not known. Nothing was changed", 503), state: "valkey" };
      if (!at?.task) return refuse(`${ref} is no task pi-dispatch keeps. Nothing was changed.`, 404);
    }
    const change = taskChange(ref, id);
    return preview(ctx, change.build, (got) => {
      const { head, then, ids } = taskLines(got, ref, id);
      return {
        target: isGoalId(id) ? id : ref, body: { ref, goal: change.was }, name: isGoalId(id) ? got.goals.get(id).name : null, ref, row: { ref, for: id === "" ? null : id },
        summary: [head, ...then, ...effectWords(got, ids), ...(local ? [] : ["Its place on the roadmap stays"])],
      };
    });
  },
  apply: applyIt("goal-task"),
};

const unmake = {
  name: "goal-unmake", kind: "goal-unmake", paid: false, bulk: false, needs: ["goals"],
  async preview(body, ctx) {
    const { goal: id } = body ?? {};
    let name = null;
    return preview(ctx, (read) => {
      const at = goalOf(read, id, { ended: true });
      if (at.refusal) return at;
      name = at.goal.name;
      if (!id.startsWith("g")) return refuse("This goal comes from projects.json or a plan, so it can not be taken out here. End it instead.");
      if ([...read.goals.values()].some((g) => g.helps.includes(id)) || [...read.set.values()].some((s) => s.goal === id) || [...read.done.values()].some((d) => d.goal === id)) return refuse("Other goals or tasks belong to this one by now, so it can not be taken out. End it instead.");
      return { gone: [id] };
    }, (got) => ({ target: id, name, row: {}, summary: [`Take the goal ${escapeInterpreted(name)} out again`, "Its story goes with it", ...effectWords(got, [])] }));
  },
  apply: applyIt("goal-unmade"),
};

export const GOAL_SET_ACTIONS = Object.freeze([make, change, help, reached, end, task, unmake]);

const named = (out) => escapeInterpreted(out.payload.name);
export const GOAL_SET_WRITE_RULES = Object.freeze({
  "goal-make": {
    fields: [...FIELDS], danger: false, undo: () => "Take the goal out again", inverse: (out) => ({ action: "goal-unmake", body: { goal: out.target } }),
    confirmLabel: () => "Make the goal", done: (out) => `Made the goal ${named(out)}`,
  },
  "goal-change": {
    fields: ["goal", ...FIELDS], danger: false, undo: () => "Put the goal back as it was", inverse: (out) => ({ action: "goal-change", body: { goal: out.target, ...out.payload.before } }),
    confirmLabel: () => "Change the goal", done: (out) => `Changed the goal ${named(out)}`,
  },
  "goal-help": {
    fields: ["goal", "helps", "stop"], danger: false, undo: (out) => (out.payload.no ? "Let it help that goal again" : "Let it help that goal no longer"), inverse: (out) => ({ action: "goal-help", body: out.payload.body }),
    confirmLabel: (out) => (out.payload.no ? "Take the link away" : "Link the goals"), done: (out) => `${named(out)} ${out.payload.no ? "no longer helps" : "helps"} ${escapeInterpreted(out.payload.on)}`,
  },
  "goal-reached": {
    fields: ["goal", "on", "later"], danger: false, undo: (out) => (out.payload.later !== undefined ? (out.payload.later ? "Let it ask again" : "Let it ask no more") : out.payload.on ? "Take back that it is completed" : "Say again that it is completed"),
    inverse: (out) => ({ action: "goal-reached", body: { goal: out.target, ...(out.payload.later !== undefined ? { later: !out.payload.later } : { on: !out.payload.on }) } }),
    confirmLabel: (out) => (out.payload.later !== undefined ? (out.payload.later ? "Not yet" : "Ask again") : out.payload.on ? "Say it is completed" : "Take it back"),
    done: (out) => (out.payload.later !== undefined ? `${named(out)} ${out.payload.later ? "is not completed yet, and its page asks no more" : "asks again whether it is completed"}` : out.payload.on ? `${named(out)} is completed` : `Nobody says any more that ${named(out)} is completed`),
  },
  "goal-end": {
    fields: ["goal", "again"], danger: false, undo: (out) => (out.payload.again ? "End the goal again" : "Go on with the goal"), inverse: (out) => ({ action: "goal-end", body: { goal: out.target, ...(!out.payload.again && { again: true }) } }),
    confirmLabel: (out) => (out.payload.again ? "Go on with it" : "End the goal"), done: (out) => (out.payload.again ? `Went on with ${named(out)}` : `Ended ${named(out)}`),
  },
  "goal-task": {
    fields: ["ref", "goal"], danger: false, undo: () => "Put the task back where it was", inverse: (out) => ({ action: "goal-task", body: out.payload.body }),
    confirmLabel: () => "Change its goal", done: (out) => (out.payload.name === null ? `Changed what ${out.payload.ref} is for` : `${out.payload.ref} is for ${named(out)}`),
  },
  "goal-unmake": { fields: ["goal"], danger: false, undo: () => "No undo: make the goal again", inverse: () => null, confirmLabel: () => "Take the goal out", done: (out) => `Took the goal ${named(out)} out` },
});
