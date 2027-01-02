/**
 * New goals an agent's session puts before the person it works for (issue #1912, `REQ-AGENT-REQUESTS`, `REQ-GOALS`), within the grant that person set for its token: whether it may, how often in a day, and what
 * of its words can be a goal. It makes none: a proposal waits on Goals, and the person confirms it there.
 *
 * WHAT IT NEVER OPENS, however wide the grant. A change of a goal that is there, its end, a join, a task's goal or a part: a proposal is new goals alone, in the projects of the grant.
 *
 * NO GOAL'S NAME GOES BACK. A session knows the goals it was told of by their ids. What is wrong with a proposal is said by the goal's number in it and by the rule, never by what another goal is called.
 */
import { changesOver, GOAL_CHANGES_MAX, GOAL_MADE_MAX, newGoalId } from "@edgehero/pi-dispatch/goal-changes";
import { aboutNow } from "@edgehero/pi-dispatch/goals-draft";
import { GOAL_HELPS_MAX, GOAL_LEVELS_MAX, GOAL_SUBGOALS_MAX, goalDayProblem, goalNameProblem, goalWhyProblem, isEnded, isGoalId } from "@edgehero/pi-dispatch/goals";
import { dayNumberOf } from "@edgehero/pi-dispatch/project-goal";
import { STACKED_MARKS } from "@edgehero/pi-dispatch/roadmap-decisions";
import { taskLabelProblem } from "@edgehero/pi-dispatch/task-kinds";
import { REQUEST_ACT_WORDS, saidOfBody, utcDay } from "./request-words.mjs";

export const GOALS_PROPOSE = "goals-propose";
/** The most one session proposes in a day (UTC). */
export const GOALS_PROPOSALS_DAY = 10;
export const GOALS_ASKED_DAY_PREFIX = "goals:asked:day:";
/** The longest label, as the form of New goal takes it. */
export const PROPOSED_LABEL_MAX = 100;
const KEEP_MS = 3 * 86_400_000;
const FIELDS = Object.freeze(["name", "why", "day", "label", "projects", "helps"]);
const TAKE = `
local n = tonumber(redis.call('GET', KEYS[1]) or '0')
if not n or n < 0 then return -1 end
if n + 1 > tonumber(ARGV[1]) then return 0 end
redis.call('INCR', KEYS[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return n + 1`;
const GIVE_BACK = `
local n = tonumber(redis.call('GET', KEYS[1]) or '0')
if not n or n < 1 then return 0 end
redis.call('DECR', KEYS[1])
return 1`;

const absent = (v) => v === undefined || v === null;
const oneLine = (problem) => (value) => (typeof value === "string" && /[\r\n\t]/.test(value) ? "must be on one line" : problem(value));
const TEXTS = Object.freeze({
  name: goalNameProblem, why: oneLine(goalWhyProblem), day: goalDayProblem,
  label: (value) => (typeof value === "string" && value.length > PROPOSED_LABEL_MAX ? `must be at most ${PROPOSED_LABEL_MAX} characters` : taskLabelProblem(value)),
});
const idsOf = (v) => (absent(v) ? [] : typeof v === "string" ? [v] : Array.isArray(v) && v.every((x) => typeof x === "string") && new Set(v).size === v.length ? v : null);

/**
 * The goals `list` names as changes of the goals in `read`, `{ proposed, about }`, or `{ refusal, status }`. Each is `{ name, why?, day?, label?, projects?, helps? }`, `helps` the ids of goals and `#1` the first
 * goal of this same list. `hides(text)` whether a text holds what looks like a secret.
 */
export function proposedOf(list, read, { hides = () => false, newId = newGoalId, who = { at: read.at, by: "session", role: "agent" } } = {}) {
  const no = (why, status = 400) => ({ refusal: `${why}. Nothing was proposed.`, status });
  if (!Array.isArray(list) || list.length === 0 || list.length > GOAL_MADE_MAX) return no(`A proposal is a list of 1 to ${GOAL_MADE_MAX} goals`);
  const ids = list.map(() => newId());
  const nth = (i) => (list.length === 1 ? "The goal" : `Goal ${i + 1}`);
  const [made, links] = [[], []];
  for (const [i, goal] of list.entries()) {
    if (goal === null || typeof goal !== "object" || Array.isArray(goal)) return no(`${nth(i)} is not written as a goal`);
    if (Object.keys(goal).some((key) => !FIELDS.includes(key))) return no(`${nth(i)} has a field a proposal does not take. It takes ${FIELDS.join(", ")}`);
    const said = {};
    for (const [key, problem] of Object.entries(TEXTS)) {
      if (absent(goal[key]) && key !== "name") continue;
      const why = problem(goal[key]);
      if (why !== null) return no(`${nth(i)}: ${key} ${why}`);
      // A pile of marks on one letter is drawn over the lines around it.
      if (STACKED_MARKS.test(goal[key])) return no(`${nth(i)}: ${key} has too many marks on one letter`);
      if (hides(goal[key])) return no(`${nth(i)}: ${key} holds what looks like a key or a token`);
      said[key] = goal[key].trim();
    }
    if (said.day !== undefined && dayNumberOf(said.day) < read.today) return no(`${nth(i)}: day has gone by`);
    const [projects, helps] = [idsOf(goal.projects), idsOf(goal.helps)];
    if (projects === null) return no(`${nth(i)}: projects must be a list of ids, each once`);
    if (projects.some((id) => !read.projects.some((p) => p.id === id))) return no(`${nth(i)} names a project that is not there`);
    if (helps === null) return no(`${nth(i)}: helps must be a list of goals, each once`);
    if (helps.length > GOAL_HELPS_MAX) return no(`${nth(i)}: helps takes at most ${GOAL_HELPS_MAX} goals`);
    for (const on of helps) {
      const own = /^#([1-9])$/.exec(on);
      const id = own === null ? on : ids[Number(own[1]) - 1];
      if (own !== null && (id === undefined || id === ids[i])) return no(`${nth(i)}: helps ${on} is no other goal of this proposal`);
      if (own === null && (!isGoalId(on) || !read.goals.has(on) || isEnded(read.goals.get(on)))) return no(`${nth(i)} names a goal to help that is not there, or that was ended`);
      links.push({ k: "help", goal: ids[i], on: id, why: null });
    }
    made.push({ k: "new", goal: ids[i], name: said.name, ...(said.why !== undefined && { for: said.why }), ...(said.day !== undefined && { day: said.day }), ...(said.label !== undefined && { label: said.label }), ...(projects.length > 0 && { projects: [...projects] }), why: null });
  }
  const proposed = [...made, ...links];
  if (proposed.length > GOAL_CHANGES_MAX) return no("These goals help too many others at once");
  const [first] = changesOver(read, proposed, who).left;
  if (first !== undefined) {
    const at = nth(ids.indexOf(first.goal));
    return no(first.k === "new" ? `${at} has the name of a goal that is there already, or that is in this proposal twice`
      : `${at} can't help what it names: that goal is completed, or this would make a circle, ${GOAL_LEVELS_MAX + 1} levels, or more than ${GOAL_SUBGOALS_MAX} subgoals under one goal`, 409);
  }
  return { proposed, about: aboutNow(proposed, read) };
}

/** `grantOf` of `agent-requests.mjs`, which reads the tokens file at each call; `projects()` the ids there are, or null where they could not be read. */
export function makeAgentGoals({ redis, grantOf, projects, now = Date.now }) {
  const keyOf = (name, day) => `${GOALS_ASKED_DAY_PREFIX}${day}:${name}`;
  const UNCOUNTED = { refusal: "What this session proposed today could not be counted, so nothing was proposed. Try again.", status: 503 };
  const OVER = { refusal: `This session proposed goals ${GOALS_PROPOSALS_DAY} times today, which is the most. Nothing was proposed. A day begins at 00:00 UTC.`, status: 429 };
  return {
    /** As `judge` of `agent-requests.mjs`, asked at the preview and again at the confirm. */
    async judge(session, action, body) {
      if (action !== GOALS_PROPOSE || session?.role !== "agent") return { none: true };
      const own = grantOf(session);
      if (own.none || own.refusal) return own;
      const { grant } = own;
      if (!grant.actions.includes("propose")) return { refusal: `The grant ${grant.by} gave this session does not let it ${REQUEST_ACT_WORDS.propose}.`, status: 403 };
      if (Object.keys(body ?? {}).some((key) => key !== "goals" && key !== "onWordOf")) return { refusal: "A session sends goals and on whose word (onWordOf) with this, and nothing else. Nothing was proposed.", status: 403 };
      const words = saidOfBody(body, { session: true });
      if (words.refusal) return { refusal: words.refusal, status: 400 };
      const known = projects();
      if (known === null) return { refusal: "The projects could not be read just now, so nothing was proposed. Try again.", status: 503 };
      const named = (Array.isArray(body.goals) ? body.goals : []).flatMap((g) => idsOf(g?.projects) ?? []);
      if (named.some((id) => !grant.projects.includes(id) || !known.includes(id))) return { refusal: "This grant does not name one of these projects. Nothing was proposed.", status: 403 };
      return { evidence: Object.freeze({ action, act: "propose", by: grant.by, at: grant.at, until: grant.until }), said: words.said };
    },
    /** The line of the preview that counts, or why none is left today. */
    async weigh(session) {
      let had;
      try { had = Number((await redis.get(keyOf(session.name, utcDay(now())))) ?? "0"); } catch { return UNCOUNTED; }
      if (!Number.isSafeInteger(had) || had < 0) return UNCOUNTED;
      return had >= GOALS_PROPOSALS_DAY ? OVER : { lines: [`Proposal ${had + 1} of ${GOALS_PROPOSALS_DAY} today`] };
    },
    /** Take one of the day, in one step, once the grant was asked a last time: `{ taken }` for `giveBack`, or `{ refusal, status }`. */
    async take(session, evidence) {
      const { grant = null } = grantOf(session);
      if (grant === null || grant.at !== evidence.at) return { refusal: "The grant this was asked under was stopped or changed. Nothing was proposed.", status: 403 };
      const key = keyOf(session.name, utcDay(now()));
      let n;
      try { n = Number(await redis.eval(TAKE, 1, key, String(GOALS_PROPOSALS_DAY), String(KEEP_MS))); } catch { return UNCOUNTED; }
      return n > 0 ? { taken: { key } } : n === 0 ? OVER : UNCOUNTED;
    },
    /** One that can't be given back stays counted, which only makes the day shorter. */
    async giveBack(taken) { try { await redis.eval(GIVE_BACK, 1, taken.key); } catch { /* counted */ } },
  };
}
