/**
 * A project's goal as the pages draw it (issue #1363, the WorkRoadmap card's `p-wrm-goal` and the WorkTimeline card's
 * `p-wtl-path`): its name and day, the days of slack, the path of items it still needs, and what keeps the slack unknown. One
 * way for every page that draws one: a project's Roadmap tab, Projects > Timeline, and the Projects list and Settings after them.
 *
 * The path and the slack are the worker's (`goal-path.mjs`), worked out here from the roadmaps the page read; nothing here
 * estimates. LATE AND NOT KNOWN ARE DIFFERENT WORDS: "3 days late" is a number the forecasts or the calendar give, "The slack is
 * not known" names each item that has no forecast or whose links were not read.
 *
 * WHO SEES WHAT. A goal's name is a person's words: an operator reads it, a viewer its day, its slack and its path's references
 * (REQ-CONSOLE-SECURITY). An agent's copy of a page holds the day alone (`agent-read.mjs`), so a goal without its name is drawn
 * without a path: which projects share it is not known there.
 */
import { goalPath } from "@edgehero/pi-dispatch/goal-path";
import { dayNumberOf, sharedGoals } from "@edgehero/pi-dispatch/project-goal";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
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
  none: "No goal with a day is set.",
  noneAct: "Give this project a goal and its day, and its slack and the path to it stand here.",
  unshared: "Which projects share this goal is not known here, so its slack and its path are not worked out.",
  set: "Set the goal",
  change: "Change the goal",
  whole: "The whole path",
});
const W = GOAL_DATE_WORDS;

/** What a roadmap's read gives the path: the roadmap in force and the last facts, or that it was not read. A roadmap that is off is none. */
function projectOf(p, read) {
  if (!p.roadmap || p.roadmap.mode === "off") return { id: p.id, roadmap: null, facts: null };
  if (!read || read.unreadable || read.current?.corrupt) return { id: p.id, unread: true, roadmap: null, facts: null };
  return { id: p.id, roadmap: read.current?.roadmap ?? null, facts: read.facts && !read.facts.corrupt ? read.facts : null };
}

/**
 * Every goal of `projects` (the snapshot's rows), the earliest day first: `[{ key, name, projects, dates, date, got }]`, `got` the
 * worker's `goalPath` over `reads` (project id to its roadmap's read), or null for a goal without its name.
 */
export function datedGoals({ projects, reads, now }) {
  const rows = (Array.isArray(projects) ? projects : []).filter((p) => p !== null && typeof p === "object");
  const today = Math.floor(now / DAY_MS);
  const byId = new Map(rows.map((p) => [p.id, p]));
  const nameless = rows.filter((p) => p.goal && typeof p.goal.name !== "string" && dayNumberOf(p.goal.date) !== null).map((p) => ({ key: `project:${p.id}`, name: null, projects: [p.id], dates: [p.goal.date], date: p.goal.date, got: null }));
  const goals = sharedGoals(rows).map((g) => ({ ...g, got: goalPath({ dates: g.dates, today, projects: g.projects.map((id) => projectOf(byId.get(id), reads.get(id))) }) }));
  return [...goals, ...nameless].sort((a, b) => a.dates[0].localeCompare(b.dates[0]));
}

/** The projects whose roadmap is on that share project `id`'s goal, itself left out: whose roadmaps a page of it reads too. */
export function goalSharers(projects, id) {
  const rows = (Array.isArray(projects) ? projects : []).filter((p) => p !== null && typeof p === "object");
  const goal = sharedGoals(rows).find((g) => g.projects.includes(id));
  return (goal?.projects ?? []).filter((p) => p !== id && rows.find((row) => row.id === p)?.roadmap && rows.find((row) => row.id === p).roadmap.mode !== "off");
}

/** A goal's day, or each where its projects say more than one. */
export const goalDays = (g, now) => listed(g.dates.map((date) => dayText(dateMs(date), now)));
/** A goal as a sentence names it: an operator reads its name, a viewer "the goal". */
export const goalSaid = (g, { operator }) => (operator && g.name !== null ? g.name : "the goal");

/** The slack in a few words, the drawing's note and a line's bold start: a number where one is known, and never a guess. A goal without its name has none worked out, so it is not known. */
export function slackWords({ got }) {
  switch (got?.state) {
    case "reached": return "nothing left to do";
    case "idle": return "nothing in Now or Next";
    case "slack": return got.days === 0 ? "no slack left" : `${plural(got.days, "day")} of slack`;
    case "late": case "past": return `${plural(got.days, "day")} late`;
    case "dates": return "no one day";
    default: return "slack not known";
  }
}

/** Why the slack is not known, a sentence each, naming the items: `short` a reference as the page draws it. */
export function missingWords({ got }, short) {
  if (got === null) return [];
  const of = (why) => got.missing.filter((row) => row.why === why);
  const refs = (rows) => named(rows.map((row) => short(row.ref)));
  const none = of("no-forecast"), passed = of("forecast-passed"), items = of("item-unread"), links = of("links-unread"), blockers = of("blocker-unread");
  const project = (why) => got.projects.filter((p) => p.why === why).map((p) => p.id);
  return [
    none.length > 0 ? `${refs(none)} ${none.length === 1 ? "has" : "have"} no forecast.` : null,
    passed.length > 0 ? `The forecast of ${refs(passed)} went by with ${passed.length === 1 ? "it" : "them"} still open.` : null,
    items.length > 0 ? `${refs(items)} ${items.length === 1 ? "was" : "were"} not read on the forge.` : null,
    links.length > 0 ? `What blocks ${refs(links)} was not read whole.` : null,
    blockers.length > 0 ? `${refs(blockers)} ${blockers.length === 1 ? "waits" : "wait"} for ${named([...new Set(blockers.flatMap((row) => row.on))].map(short))}, which no read of the goal's projects holds.` : null,
    project("none").length > 0 ? `${named(project("none"))} ${project("none").length === 1 ? "keeps" : "keep"} no roadmap, so what the goal needs there is not known.` : null,
    project("items-unread").length > 0 ? `The open items of ${named(project("items-unread"))} were not read whole, so what is left there is not known.` : null,
    project("unread").length > 0 ? `The roadmap of ${named(project("unread"))} could not be read.` : null,
  ].filter(Boolean);
}

/** The slack's sentence: its words in bold and what they mean. */
function slackSentence(g, { now }) {
  const { got } = g;
  const words = slackWords(g);
  const bold = `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
  if (got.state === "unknown") return ["The slack is not known.", null];
  if (got.state === "idle") return [bold, `${plural(got.open, "item")} ${got.open === 1 ? "is" : "are"} open elsewhere in its projects; the goal counts one once it stands in Now or Next.`];
  if (got.state === "dates") return ["No one day.", `${g.projects.length === 2 ? "Its two projects" : "Its projects"} say ${goalDays(g, now)}, so no slack is counted until they say the same.`];
  if (got.state === "late") return [bold, `The last forecast on its path ends after ${goalDays(g, now)}.`];
  if (got.state === "past") return [bold, `${goalDays(g, now)} went by with ${plural(got.path.length, "item")} still open.`];
  return [bold, null];
}

/** The path in words, as the card says it: each item in order, the ones that wait for a person or are with their council marked, then the goal's day. */
function pathSentence(g, { now, short, waits, council, operator, then = false }) {
  const { path } = g.got;
  if (path.length === 0) return null;
  const mark = (ref) => `${short(ref)}${waits.has(ref) ? (operator ? " (needs you)" : " (needs a person)") : council.has(ref) ? ` (${WITH_COUNCIL})` : ""}`;
  const more = path.length - NAMED_MAX;
  const refs = path.slice(0, NAMED_MAX).map((row) => mark(row.ref));
  // The last is said after a "then" where nothing follows it; on the timeline the goal's own day does.
  const words = more > 0 ? `${refs.join(", ")} and ${more} more` : then || refs.length === 1 ? refs.join(", ") : `${refs.slice(0, -1).join(", ")}, then ${refs.at(-1)}`;
  return then ? `${words}, then ${goalSaid(g, { operator })} on ${goalDays(g, now)}.` : `On its path: ${words}.`;
}

/**
 * What a goal's panel says under its heading: the slack and the path in one line, then each thing that keeps the slack unknown,
 * and, folded, every item of the path with its forecast. `waits` the references that wait for a person, `council` the ones that are with
 * their council and no person's yet, `short` a reference as
 * the page draws it, `parts` the page's own `say`, `note` and `fold`.
 */
export function goalLines(g, { now, short, waits, council = new Set(), operator, then = false, parts }) {
  const { say, note, fold } = parts;
  if (g.got === null) return note(W.unshared);
  const [bold, text] = slackSentence(g, { now });
  const path = pathSentence(g, { now, short, waits, council, operator, then });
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
  const path = g.got?.path ?? [];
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
