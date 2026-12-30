/**
 * The one search in the top line (issue #1449, the WorkShell card): what words it takes, which tasks they find, and which page they open.
 * It draws nothing: `/search?q=` sends the person to a page that exists (`resolveSearch`), and words that name no one thing go to Tasks,
 * whose list they filter (`taskMatcher`). REJECTED: a results page, or a list under the field while typing: the design draws neither, and
 * Tasks is already the list of what was found.
 *
 * WHO FINDS WHAT. A run by its id, a project by its id or its name and a task by its number, for every role. A task's title is a stranger's text and an
 * operator's alone (`workTitles`), so nobody else's search looks at one: `taskMatcher` is handed no titles for them, and what a page says of a
 * search that found nothing is the same whether a title had the words or not. The redirect never looks at a title for anyone: which page
 * opened would say what it holds. A project's own name is no agent's to read (`agent-read.mjs` leaves it out of its copy), so an agent's
 * words find a project by its id alone: opened by its name, the redirect would confirm a guess of it.
 */
import { BACKEND_NAMES } from "@edgehero/pi-dispatch/backends";
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { cardItems } from "./task-board.mjs";
import { parseRunFilter } from "../run-filter.mjs";
import { RUN_ID_RE } from "./panels/common.mjs";

/** The address the top line's form opens; the server answers it with a redirect (`server.mjs` `getSearch`). */
export const SEARCH_PATH = "/search";
/** The most characters a search takes, counted as a field's `maxlength` counts them; both search fields say the same. */
export const SEARCH_MAX = 200;
/** The search of Tasks and of Needs you, which narrows them as it is typed (issue #1706). */
const taskSearch = (words) => Object.freeze({ placeholder: words, label: words, narrows: true });
export const TASK_SEARCH = taskSearch("Search tasks, by number or title");
/** And to a viewer, whose search reads no title (issue #1449). */
export const TASK_SEARCH_VIEWER = taskSearch("Search tasks, by number");
/** What the search on top of Settings says it looks for (issue #1717, `settings-search.mjs`). */
export const SETTINGS_SEARCH = Object.freeze({ placeholder: "Search settings", label: "Search settings" });
/** What is no part of a word anyone types: control characters, line and paragraph ends, and the marks that turn a line's direction. */
const NO_WORD_RE = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u;

/** A search's words as they are looked for: trimmed, one form of each letter, `{ words }`, null for none, or `{ refusal }`, which never repeats them. */
export function searchWords(raw) {
  const words = typeof raw === "string" ? raw.normalize("NFC").trim() : "";
  if (NO_WORD_RE.test(words) || words.length > SEARCH_MAX) return { refusal: `q must be words to search for, at most ${SEARCH_MAX} characters, with no control characters` };
  return { words: words === "" ? null : words };
}

/** The number in `12`, `#12` or `!12`, as its digits, or null for any other words. */
const numberOf = (words) => /^[#!]?([0-9]{1,19})$/.exec(words)?.[1] ?? null;

/**
 * Whether words name a task by its number: `12` and `#12` any task (or its pull request) of that number, `web#12` and `acme/web#12` that one
 * alone, with or without its forge before it. Whole numbers only, so 12 is never 120.
 */
function namesTask(words) {
  const n = numberOf(words);
  if (n !== null) return (card) => cardItems(card).some((item) => typeof item === "string" && /[#!]([0-9]+)$/.exec(item)?.[1] === n);
  const ref = words.toLowerCase();
  if (!/^[^\s]+[#!][0-9]{1,19}$/.test(ref)) return () => false;
  return (card) => cardItems(card).some((item) => typeof item === "string" && (item === ref || item.replace(/^[a-z]+:/, "") === ref || item.toLowerCase().endsWith(`/${ref}`)));
}

/**
 * Which cards a search for `words` leaves: by their number, and by their title where `titles` holds it, every word somewhere in it in any
 * letter case. `titles` is an operator's page's alone; without it a search finds tasks by number.
 */
export function taskMatcher(words, titles = null) {
  const named = namesTask(words);
  const parts = words.toLowerCase().split(/\s+/);
  return (card) => {
    if (named(card)) return true;
    const title = titles !== null && typeof titles === "object" && Object.hasOwn(titles, card?.item) ? titles[card.item] : null;
    if (typeof title !== "string") return false;
    const text = title.normalize("NFC").toLowerCase();
    return parts.every((part) => text.includes(part));
  };
}

/** Every card on the board, Done's too. */
export const allCards = (snapshot) => WORK_LANES.flatMap((lane) => (Array.isArray(snapshot?.work?.cards?.[lane]) ? snapshot.work.cards[lane] : []));

/** The projects of the projects file, each `{ id, name }`: `name` is what a person called it there (people read it on Projects, an agent nowhere), or null. */
const projectsOf = (snapshot) => (Array.isArray(snapshot?.projects?.projects) ? snapshot.projects.projects.filter((p) => typeof p?.id === "string").map((p) => ({ id: p.id, name: typeof p.name === "string" && p.name !== "" ? p.name : null })) : []);
const folded = (text) => text.normalize("NFC").toLowerCase();

/** The projects whose id or name has every word, `{ id, name }`, in the projects file's order. */
export function projectsNamed(snapshot, words) {
  const parts = folded(words).split(/\s+/);
  return projectsOf(snapshot).filter(({ id, name }) => { const text = folded(`${id} ${name ?? ""}`); return parts.every((part) => text.includes(part)); });
}

/** The one project that `words` name whole: by its id, else, where `byNames`, by its name where no other has it. */
function projectOf(snapshot, words, byNames) {
  const all = projectsOf(snapshot);
  const byId = all.find(({ id }) => id === folded(words));
  const byName = !byNames ? [] : all.filter(({ name }) => name !== null && folded(name.trim()) === folded(words));
  return byId ?? (byName.length === 1 ? byName[0] : undefined);
}

/** Whether the runs page's own search takes these words (`run-filter.mjs`): a link to it is drawn only then, never one it would refuse. */
export const runsTake = (words) => parseRunFilter({ q: words }).filter?.q === words;

/** Issue #1361: the words that name one of Fleet's views whole. */
const FLEET_VIEWS = Object.freeze({ fleet: "fleet", machines: "fleet", jobs: "jobs", queues: "jobs", locks: "locks", network: "network", venues: "venues" });
/** Issue #1320: and the words that name a part of one, by its address. */
const FLEET_PARTS = Object.freeze({ agent: ["venues", "p-wvc-agents"], agents: ["venues", "p-wvc-agents"] });
/** The machine, the venue or the view of Fleet that `words` name whole, as a page, its query and the part of it to open, or null. */
function fleetPlaceOf(snapshot, words) {
  const name = folded(words);
  const machine = (Array.isArray(snapshot?.hostBudgets) ? snapshot.hostBudgets : []).find((h) => typeof h?.name === "string" && folded(h.name) === name);
  if (machine) return { page: "host", query: { name: machine.name } };
  if (BACKEND_NAMES.includes(name)) return { page: "venues", query: { name } };
  if (Object.hasOwn(FLEET_PARTS, name)) return { page: FLEET_PARTS[name][0], query: {}, part: FLEET_PARTS[name][1] };
  return Object.hasOwn(FLEET_VIEWS, name) ? { page: FLEET_VIEWS[name], query: {} } : null;
}

/**
 * Where `words` lead, `{ page, query }` for `pageHref`, with the `part` of the page to open where they name one: the run of that id, the project of that id or name, the task that alone has that number, else
 * Tasks as a list, filtered by them. A number is a task's before it is a run's. What could not be read finds nothing and stops nothing: Tasks
 * says itself what it could not read. The board's tasks alone are looked at, today's done among them. `role` is who asks: a project's name
 * is matched for an operator and a viewer alone.
 */
export async function resolveSearch(fleet, words, role = null) {
  const ask = async (read) => { try { return await read(); } catch { return null; } };
  const mayBeRun = RUN_ID_RE.test(words);
  const [snapshot, record] = await Promise.all([
    ask(() => fleet?.snapshot?.({ waiting: true, work: "cards" })),
    mayBeRun ? ask(() => fleet?.runById?.(words)) : null,
  ]);
  // A run is on record once it ended; one that runs or waits is in the queue's lists alone.
  const queued = [snapshot?.active, snapshot?.waiting?.rows, snapshot?.parked].some((rows) => Array.isArray(rows) && rows.some((r) => r?.jobId === words));
  const run = mayBeRun && (queued || Boolean(record?.record) || Boolean(record?.invalid)) ? { page: "run", query: { id: words } } : null;
  const number = numberOf(words) !== null;
  if (run !== null && !number) return run;
  const project = projectOf(snapshot, words, role === "operator" || role === "viewer")?.id;
  if (project !== undefined && !number) return { page: "project-home", query: { id: project } };
  const tasks = allCards(snapshot).filter(namesTask(words));
  // Over lanes read in part another task may have the number too, so the list says so rather than open the one that was read.
  if (tasks.length === 1 && snapshot.work.read === "whole") return { page: "task", query: { item: tasks[0].item } };
  if (tasks.length === 0 && run !== null) return run;
  if (tasks.length === 0 && project !== undefined) return { page: "project-home", query: { id: project } };
  if (tasks.length === 0) {
    const place = fleetPlaceOf(snapshot, words);
    if (place !== null) return place;
  }
  return { page: "tasks", query: { view: "list", q: words } };
}
