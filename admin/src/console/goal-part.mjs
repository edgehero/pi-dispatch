/**
 * A goal as the pages of the work draw it (issue #1363, the WorkRoadmapCalm card's `p-wrm-goal` and the WorkTimelineCalm card's
 * `p-wtlc-goals`, `p-wtlc-rest`; issue #1674): its name and day, the days of slack, the path of items it still needs, and what keeps the slack unknown. One
 * way for every page that draws one: a project's Roadmap tab, Projects > Timeline and the Projects list.
 *
 * What a goal is, its path and its slack are the worker's (`goal-state.mjs`), as the page read them (`data.goals`, goals-service.mjs); nothing here
 * works one out. LATE AND NOT KNOWN ARE DIFFERENT WORDS: "3 days late" is a number the forecasts or the calendar give, "The slack is
 * not known" names each item that has no forecast or whose links were not read.
 *
 * WHO SEES WHAT. A goal's name is a person's words: an operator reads it, a viewer its day, its slack and its path's references
 * (REQ-CONSOLE-SECURITY). An agent's copy of a page holds days, states and references (`agent-read.mjs`), and never a goal's name.
 */
import { dayNumberOf } from "@edgehero/pi-dispatch/project-goal";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { isOver } from "@edgehero/pi-dispatch/goal-steps";
import { hrefOf } from "./addresses.mjs";
import { dayText } from "./when.mjs";
import { WITH_COUNCIL } from "./roadmap-status.mjs";

const DAY_MS = 86_400_000;
/** The link from `on` to `ref`, as a path's links are looked up. */
export const goalLink = (on, ref) => `${on} ${ref}`;
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const dayMs = (number) => number * DAY_MS;
const dateMs = (date) => dayMs(dayNumberOf(date));
/** The references a line names before it counts the rest; the table under it holds every one. */
const NAMED_MAX = 4;
const named = (refs) => (refs.length <= NAMED_MAX ? listed(refs) : `${refs.slice(0, NAMED_MAX - 1).join(", ")} and ${refs.length - NAMED_MAX + 1} more`);

/** The goal words, exported for the ledger and the tests. */
export const GOAL_DATE_WORDS = Object.freeze({
  none: "No goal of this project is open.",
  noneAct: "Give it a goal and a day, and its slack and the path to it stand here.",
  unread: "The goals could not be read just now.",
  set: "New goal",
  change: "Open the goal",
  whole: "The whole path",
});
const W = GOAL_DATE_WORDS;

/** What a goal's row stands on (`goalsShown`, goals-service.mjs), as the drawings of its path take it: the slack's word with its days counted up, the path, and what is not known. */
const gotOf = (g) => ({ state: g.slack.word, days: g.slack.days === null ? null : Math.abs(g.slack.days), path: g.path, missing: g.missing, projects: g.without, later: g.later });
const over = (g) => g.ended !== undefined || isOver(g.state);
const drawn = (g) => ({ id: g.id, key: g.id, name: g.name, projects: g.projects, dates: g.days ?? (g.day === null ? [] : [g.day]), got: gotOf(g) });
const rowsOf = (goals) => (Array.isArray(goals?.goals) ? goals.goals : []);

/** Every goal that has a day of its own and is not over, the earliest day first: `[{ id, key, name, projects, dates, got }]`. `goals` what a page read of them, or null. */
export const datedGoals = (goals) => rowsOf(goals).filter((g) => !over(g) && (g.own !== undefined || g.days !== undefined)).map(drawn).sort((a, b) => a.dates[0].localeCompare(b.dates[0]));

/** Every completed goal whose proof ends on a day still to come at `now`, the earliest first: `[{ id, projects, due }]`. One whose days are over waits for a test alone, and has no day. */
export const provenSoon = (goals, now) => rowsOf(goals).filter((g) => g.ended === undefined && g.state === "completed" && Number.isFinite(g.proof?.due) && g.proof.due > now)
  .map((g) => ({ id: g.id, projects: g.projects, due: g.proof.due })).sort((a, b) => a.due - b.due);

/** Every goal that is completed or proven, the newest first, one that was proven more than `days` ago left out: `[{ id, name, projects, goal }]`, `goal` the row as the page read it. */
export const doneGoals = (goals, now, days) => rowsOf(goals).filter((g) => g.ended === undefined && isOver(g.state) && (g.state !== "proven" || g.steps.proven.at >= now - days * DAY_MS))
  .map((g) => ({ id: g.id, name: g.name, projects: g.projects, goal: g })).sort((a, b) => b.goal.steps.completed.at - a.goal.steps.completed.at);

/**
 * Which goal each task is for, over every project: `({ ref, project, lane, closes }) => goal | null`. Its own, else the goal of the issue its pull request closes, else the one goal that counts all of
 * its project's Now and Next (`ROADMAP_GOALS_WORDS.counts`). Undefined where the goals were not read, and where
 * which goal each task was given to is not in them, as in an agent's copy.
 */
export function goalOfTasks(goals) {
  if (!Array.isArray(goals?.goals) || goals.tasks === undefined) return () => undefined;
  const byId = new Map(goals.goals.map((g) => [g.id, g]));
  const taskOf = new Map(Object.entries(goals.tasks).map(([ref, at]) => [ref.toLowerCase(), at]));
  const only = (id) => { const of = (goals.sorted ?? []).includes(id) ? [] : goals.goals.filter((g) => !over(g) && g.named.includes(id)); return of.length === 1 ? of[0] : null; };
  return ({ ref, project, lane, closes }) => {
    const at = taskOf.get(ref.toLowerCase()) ?? taskOf.get((closes ?? []).find((on) => taskOf.has(on.toLowerCase()))?.toLowerCase());
    return byId.get(at?.goal ?? at?.over) ?? (lane === "later" ? null : only(project));
  };
}
/** Every goal `g` helps, however many levels up, itself first; and with `down` everything that helps it too. `byId` every goal by its id. */
export function goalsNear(g, byId, { down = true } = {}) {
  const reach = (next) => { const seen = new Set([g.id]); for (const id of seen) for (const on of next(byId.get(id) ?? g)) seen.add(on); return seen; };
  return [...new Set([...reach((x) => x.helps), ...(down ? reach((x) => x.subgoals) : [])])];
}

/** The goals of project `id` that are not over: the ones that name it or a part of it first, then the ones a task of it is for, each kind by its day. */
export function goalsOfProject(goals, id) {
  const near = (g) => (g.named.includes(id) || g.parts.some((p) => p.project === id) ? 0 : g.tasks.some((t) => t.project === id) ? 1 : 2);
  return rowsOf(goals).filter((g) => !over(g) && g.projects.includes(id)).sort((a, b) => near(a) - near(b) || (a.day ?? "9999").localeCompare(b.day ?? "9999")).map(drawn);
}

/** The projects whose roadmap is on that work toward the goal project `id` shows, itself left out: whose roadmaps a page of it reads too. */
export function goalSharers(projects, goals, id) {
  const on = new Set((Array.isArray(projects) ? projects : []).filter((p) => p?.roadmap && p.roadmap.mode !== "off").map((p) => p.id));
  return (goalsOfProject(goals, id)[0]?.projects ?? []).filter((p) => p !== id && on.has(p));
}

/** A goal's day, or each where its projects say more than one, or that it has none. */
export const goalDays = (g, now) => (g.dates.length === 0 ? "no day" : listed(g.dates.map((date) => dayText(dateMs(date), now))));
/** A goal as a sentence names it: an operator reads its name, a viewer "the goal". */
export const goalSaid = (g, { operator }) => (operator && g.name !== null ? g.name : "the goal");

/** Where a goal for project `id` is made: the page Goals with its form open and the project in it. */
export const newGoalHref = (id) => `${hrefOf("goals", { project: id, form: "new" })}#p-wgl-new`;

/** The slack in a few words, the drawing's note and a line's bold start: a number where one is known, and never a guess. */
export const slackWords = ({ got }) => goalSlackWords({ word: got.state, days: got.days === null ? null : ["late", "past"].includes(got.state) ? -got.days : got.days });

/** A day (`2027-01-15`) as a page writes it, on `today`, the day's number. */
export const dayWords = (date, today) => dayText(dateMs(date), dayMs(today));
/** The slack of a goal in a few words (issue #1674, `goalsNow`): `{ word, days }`, `days` below 0 for a late one. The same words on every page and in every preview. */
export function goalSlackWords({ word, days }) {
  if (days !== null) return days < 0 ? `${plural(-days, "day")} late` : days === 0 ? "no slack left" : `${plural(days, "day")} of slack`;
  return { later: "not in time", idle: "nothing in Now or Next", none: "no day", dates: "no one day", completed: "completed" }[word] ?? "slack not known";
}

/** Why the slack is not known, a sentence each, naming the items: `short` a reference as the page draws it. */
export function missingWords({ got }, short, on = () => false) {
  const of = (why) => got.missing.filter((row) => row.why === why);
  const refs = (rows) => named(rows.map((row) => short(row.ref)));
  const none = of("no-forecast"), passed = of("forecast-passed"), items = of("item-unread"), links = of("links-unread"), blockers = of("blocker-unread");
  const project = (why) => got.projects.filter((p) => p.why === why).map((p) => p.id);
  // `on(id)` whether that project keeps a roadmap: one whose first update has not run yet has nothing to read either.
  const [first, off] = [project("none").filter(on), project("none").filter((id) => !on(id))];
  return [
    none.length > 0 ? `${refs(none)} ${none.length === 1 ? "has" : "have"} no forecast.` : null,
    passed.length > 0 ? `The forecast of ${refs(passed)} went by with ${passed.length === 1 ? "it" : "them"} still open.` : null,
    items.length > 0 ? `${refs(items)} ${items.length === 1 ? "was" : "were"} not read on the forge.` : null,
    links.length > 0 ? `What blocks ${refs(links)} was not read whole.` : null,
    blockers.length > 0 ? `${refs(blockers)} ${blockers.length === 1 ? "waits" : "wait"} for ${named([...new Set(blockers.flatMap((row) => row.on))].map(short))}, which no read of the goal's projects holds.` : null,
    off.length > 0 ? `${named(off)} ${off.length === 1 ? "keeps" : "keep"} no roadmap, so what the goal needs there is not known.` : null,
    first.length > 0 ? `The roadmap of ${named(first)} waits for its first update, so what the goal needs there is not known.` : null,
    project("items-unread").length > 0 ? `The open items of ${named(project("items-unread"))} were not read whole, so what is left there is not known.` : null,
    project("unread").length > 0 ? `The roadmap of ${named(project("unread"))} could not be read.` : null,
  ].filter(Boolean);
}

/** The slack's sentence: its words in bold and what they mean. */
function slackSentence(g, { now, short }) {
  const { got } = g;
  const words = slackWords(g);
  const bold = `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
  if (got.state === "unknown") return ["The slack is not known.", null];
  if (got.state === "idle") return [bold, "No slack is counted until a task of it stands there."];
  if (got.state === "none") return ["No day.", "It has no slack until it has a day."];
  if (got.state === "later") return [bold, `${named(got.later.map(short))} ${got.later.length === 1 ? "is" : "are"} for it and ${got.later.length === 1 ? "stands" : "stand"} in Later.`];
  if (got.state === "dates") return ["No one day.", `${g.projects.length === 2 ? "Its two projects" : "Its projects"} say ${goalDays(g, now)}, so no slack is counted until they say the same.`];
  if (got.state === "late") return [bold, `The last forecast on its path ends after ${goalDays(g, now)}.`];
  if (got.state === "past") return [bold, `${goalDays(g, now)} went by with ${plural(got.path.length, "item")} still open.`];
  return [bold, null];
}

/** The path in words, as the WorkTimelineCalm card says it: each item in order, the ones that wait for a person or are with their council marked, then the goal's day. */
function pathSentence(g, { now, short, waits, council, operator }) {
  const { path } = g.got;
  if (path.length === 0) return null;
  const mark = (ref) => `${short(ref)}${waits.has(ref) ? (operator ? " (needs you)" : " (needs a person)") : council.has(ref) ? ` (${WITH_COUNCIL})` : ""}`;
  const more = path.length - NAMED_MAX;
  const refs = path.slice(0, NAMED_MAX).map((row) => mark(row.ref));
  return `${refs.join(", ")}${more > 0 ? ` and ${more} more` : ""}, then ${goalSaid(g, { operator })} on ${goalDays(g, now)}.`;
}

/**
 * What Projects > Timeline says of a goal under its heading: the slack and the path in one line, then each thing that keeps the slack unknown,
 * and, folded, every item of the path with its forecast. `waits` the references that wait for a person, `council` the ones that are with
 * their council and no person's yet, `short` a reference as
 * the page draws it, `parts` the page's own `say`, `note` and `fold`.
 */
export function goalLines(g, { now, short, waits, council = new Set(), operator, parts }) {
  const { say, note, fold } = parts;
  const [bold, text] = slackSentence(g, { now, short });
  const path = pathSentence(g, { now, short, waits, council, operator });
  const why = missingWords(g, short);
  const table = g.got.path.length === 0 ? null : fold(W.whole, plural(g.got.path.length, "item"), ui.tbl({
    label: "The path to the goal",
    stack: true,
    heads: ["Item", "Project", "Its last day", "Waits for"],
    rows: g.got.path.map((row) => [
      html`<span class="code">${row.ref}</span>`,
      html`<a class="link" href="${hrefOf("project-roadmap", { id: row.project })}">${row.project}</a>`,
      row.end === null ? "no forecast" : `${dayText(dayMs(row.end - 1), now)}${g.got.missing.some((m) => m.ref === row.ref && m.why === "forecast-passed") ? ", gone by" : ""}`,
      row.after.length === 0 ? "-" : html`${row.after.map((ref, i) => html`${i > 0 ? ", " : null}<span class="code">${short(ref)}</span>`)}`,
    ]),
  }));
  return html`${say(bold, [text, path].filter(Boolean).join(" ") || null)}${why.map(note)}${table}`;
}

/**
 * A goal as the timelines draw it (`roadmap-gantt.mjs`): its name (an operator's, else null), its days, its slack beside the last,
 * the items on its path, the links between them, and the items its day follows: those nothing else on the path waits for.
 */
export function goalOnGantt(g, { now, operator }) {
  const { path } = g.got;
  const waitedFor = new Set(path.flatMap((row) => row.after));
  const words = slackWords(g);
  return {
    title: operator ? g.name : null,
    at: g.dates.map(dateMs),
    note: `${goalDays(g, now)}: ${words}`,
    path: new Set(path.map((row) => row.ref)),
    links: new Set(path.flatMap((row) => row.after.map((on) => goalLink(on, row.ref)))),
    after: path.filter((row) => !waitedFor.has(row.ref)).map((row) => row.ref),
  };
}
