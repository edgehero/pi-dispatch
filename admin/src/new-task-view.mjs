/**
 * New task as the console reads and plans it (issue #1358, the WorkNewTaskCalm card, `DES-NEW-TASK`): where a task may go, which
 * automation may pick it up, and what a person's form asks for. The page, the preview and the confirm read one planner, so
 * what a page offers is what its preview takes.
 *
 * The console writes the ASK and nothing on a forge: a worker that serves the repository makes the issue and queues the job
 * (`@edgehero/pi-dispatch/new-task`, whose rules these are). Everything here is config the operator wrote: projects.json's
 * members and the triggers file's label triggers.
 */
import { isOver } from "@edgehero/pi-dispatch/goal-steps";
import { isEnded, isGoalId } from "@edgehero/pi-dispatch/goals";
import { partsOf } from "@edgehero/pi-dispatch/project-parts";
import { repositoryOfItem, workLabelOf } from "@edgehero/pi-dispatch/work-record";
import { capWidens } from "@edgehero/pi-dispatch/cap-widens";
import { foldersOf } from "./folder-task-view.mjs";
import { poolTotals } from "./pool-names.mjs";
import { automationWith, makeNewTasks, taskAutomationsOf, taskMergeOf, taskOptionsOf, taskWordsOf, wordless } from "@edgehero/pi-dispatch/new-task";
import { namedPoolOf, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { automationName as nameOf } from "@edgehero/pi-dispatch/automation-name";

export const FORGE_WORDS = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });

/**
 * An automation by the name a person knows it by, the same on the form, the steps, the preview and the result: its own name,
 * else its skill and its row (`@edgehero/pi-dispatch/automation-name`, the one function every surface names one by).
 */
export const automationName = (a) => nameOf(a, a.index);

/**
 * Who may merge a task's pull request besides a person, in words, by what its automation allows (`taskMergeOf`). `null` is a
 * person alone, and `own` a task with an option of its own, which no run and no grant merges whatever its automation says.
 */
export const TASK_MERGE_WORDS = Object.freeze({
  null: "Merging stays yours.",
  own: "Merging stays yours: this task has an option of its own.",
  job: "pi may merge it itself, through the forge's checks.",
  gate: "pi-dispatch may merge it, once the forge's checks and this automation's merge grant allow it.",
});
export const taskMergeWords = (merge, own) => TASK_MERGE_WORDS[merge === null || merge === undefined ? "null" : own ? "own" : merge];

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/**
 * The asks over the console's held client, their ages by Valkey's own clock (`makeNewTasks`' default), never by this host's.
 * Every answer is an object: `{ unreadable }` where Valkey did not give one.
 */
export function makeNewTaskService({ redis, tasks = makeNewTasks({ redis }) }) {
  const guarded = async (fn) => {
    try {
      return await fn();
    } catch (error) {
      return { unreadable: codeOf(error) };
    }
  };
  return {
    /** Keep an ask for a worker: `{ outcome: "added", ask }`, `{ outcome: "same", id }`, `{ outcome: "full" }`, or `{ unreadable }`. */
    ask: (fields) => guarded(() => tasks.add(fields)),
    /** Whether these words were asked for already, on this repository, a moment ago: `{ id }`, null for none, or `{ unreadable }`. */
    sameAs: (fields) => guarded(async () => ({ id: await tasks.sameAs(fields) })),
    /** The newest press of Start it on an issue, as it stands now (issue #1724): `{ ask }`, `ask` null for none, or `{ unreadable }`. */
    startOf: (ref) => guarded(async () => ({ ask: await tasks.startOf(ref) })),
    /** The newest ask for each thing an issue was given, as they stand now (issue #1895): `{ asks }`, without the person's words, or `{ unreadable }`. */
    givenOf: (ref) => guarded(async () => {
      return { asks: (await tasks.givenOf(ref)).map(wordless) };
    }),
    /** How many asks no machine took yet, of those `of(ask)` names (issue #1762): `{ waiting }`, or `{ unreadable }`. */
    waiting: (of) => guarded(async () => ({ waiting: (await tasks.rows()).filter((r) => r.ask?.state === "pending" && of(r.ask)).length })),
    /** End those asks with nothing started: their automation is gone, which is what a machine would say of them. `{ ended }`, or `{ unreadable }`. */
    callOff: (of) => guarded(async () => {
      const settledAt = new Date(await tasks.now()).toISOString();
      let ended = 0;
      for (const row of await tasks.rows()) if (row.ask?.state === "pending" && of(row.ask) && (await tasks.swap(row, { ...wordless(row.ask), state: "refused", why: "automation-changed", settledAt }))) ended += 1;
      return { ended };
    }),
    /** One ask as it stands now, without the person's words: `{ ask }`, null for one that is gone, or `{ unreadable }`. */
    read: (id) => guarded(async () => {
      const ask = await tasks.read(id);
      return { ask: ask === null ? null : wordless(ask) };
    }),
  };
}

/** The repositories of a project on a forge, as projects.json spells them. */
const repositoriesOf = (project) => (Array.isArray(project?.members) ? project.members : []).flatMap((member) => {
  const m = memberRepo(member);
  return m === null ? [] : [{ member, kind: m.kind, repo: m.repo }];
});

/** The projects a `readProjects` read found: none where no file is set or there, null where one could not be read. */
export const projectsRead = (read) => (Array.isArray(read?.projects) ? read.projects : read?.unset === true || read?.missing === true ? [] : null);

/** The triggers file's entries and its model roles, `{ text, path, entries, modelRoles }`, or `{ unread: true }`. */
export function readTaskTriggers({ path, fs }) {
  try {
    const text = fs.readFileSync(path, "utf8");
    const doc = parseTriggersDocument(text, path);
    return { text, path, entries: doc.triggers, modelRoles: doc.modelRoles ?? {} };
  } catch {
    return { unread: true };
  }
}

/** An automation as the page and a preview say it: what its run is, and why New task does not offer it. */
const shownAutomation = ({ index, name, digest, flow, labels, not, entry }, poolOf) => ({
  index, ...(name !== undefined && { name }), digest, flow, labels, not, merge: taskMergeOf(entry.run),
  run: { provider: entry.run.provider ?? null, model: entry.run.model ?? null, maxTurns: entry.run.maxTurns ?? null, image: entry.run.image ?? null, pool: entry.run.modelSelection !== undefined, ...(entry.run.modelSelection !== undefined && { mix: poolOf(entry.run) }) },
});
/** The models a run is drawn from, for its drawing: `{ name, candidates, weights }`, `name` a shared pool's, or null where they are not known. */
function mixOf(run, poolOfRun) {
  const pool = namedPoolOf(run.modelSelection) === null ? { name: null, ...run.modelSelection } : poolOfRun(run);
  return Array.isArray(pool?.candidates) ? { name: pool.name ?? null, candidates: pool.candidates, weights: poolTotals(pool) } : pool?.name ? { name: pool.name, candidates: null, weights: null } : null;
}

/**
 * What the page draws the form from: `{ projects, project, repositories, repository, automations, automation }`, the chosen
 * ones being those the address names, else the first that can start something, else the first there is. `optionsFor`: the automation is
 * the one the person's options are for, and not one they picked. A project or a
 * repository the address names and the deployment does not have is null, never another in its place: the person picks again. `query.draftOf` is
 * the folder a draft of pi's is for, `{ project, folder }` with its path: the form is on it where nothing else was picked, and `draftOf` says
 * which of the project's folders it is, by its place. `query.todoOf` is the To do the form is filled from, `{ project, item }`: the form is on its project and on the repository its task is in, or on its `folder`, where nothing else
 * was picked.
 * `projects` null where
 * projects.json could not be read; `triggersUnread` where the triggers file could not. `reserveOf(run)` is the worker's own
 * estimate of a run (`estimateReserve`): what the chosen one may spend and what it holds. `poolOf(run)` is the shared pool a run
 * names, as it stands in its project (`poolOfJob`); both are given the run with its repository, which leads to the project.
 */
export function taskPlaces({ projects, triggers, query = {}, reserveOf = () => null, poolOf = () => null }) {
  if (!Array.isArray(projects)) return { projects: null };
  const entries = triggers?.unread === true ? [] : triggers?.entries ?? [];
  const offered = (member) => taskAutomationsOf(entries, member).filter((a) => a.not === null);
  const rows = projects.filter((p) => typeof p?.id === "string").map((p) => ({ id: p.id, repositories: repositoriesOf(p), folders: foldersOf(p).map(({ at, name }) => ({ at, name })) }));
  const starts = (p) => p.repositories.some((r) => offered(r.member).length > 0);
  // An automation that was named alone goes before both: its own page leads here, and says nothing of where.
  const alone = query.project === undefined && query.repository === undefined && Number.isSafeInteger(query.automation) ? query.automation : null;
  const takes = (r) => alone !== null && offered(r.member).some((a) => a.index === alone);
  const project = rows.find((p) => p.id === query.project) ?? (query.project === undefined ? rows.find((p) => p.repositories.some(takes)) ?? rows.find(starts) ?? rows.find((p) => p.repositories.length > 0) ?? rows[0] : undefined) ?? null;
  const repositories = project?.repositories ?? [];
  // A folder of the project (issue #1358): the one the address names by its place, or, where no repository is there to take a task, the first.
  const folders = project?.folders ?? [];
  const { draftOf, todoOf } = query;
  // A To do's own repository (issue #1860), where its task is an issue of one of the project's.
  const ofTodo = typeof todoOf?.item === "string" && project?.id === todoOf.project && query.folder === undefined ? repositories.find((r) => r.member.toLowerCase() === repositoryOfItem(todoOf.item)) : undefined;
  const ofDraft = draftOf === undefined ? null : foldersOf(projects.find((p) => p?.id === draftOf.project)).find((f) => f.folder === draftOf.folder) ?? null;
  // A folder's To do stays on its folder: the one it names, or the only one there is. Where neither says it the person picks, and never a repository on a forge for them.
  const todoFolder = todoOf?.folder !== undefined && draftOf === undefined && project?.id === todoOf.project && query.repository === undefined ? (folders.length === 1 ? folders[0] : foldersOf(projects.find((p) => p?.id === project.id)).find((f) => f.folder === todoOf.folder || f.name === todoOf.folder))?.at ?? -1 : undefined;
  const at = query.folder ?? (query.repository === undefined && draftOf !== undefined && project?.id === draftOf.project ? ofDraft?.at ?? -1 : todoFolder);
  const folder = query.repository !== undefined ? null : Number.isSafeInteger(at) ? folders.find((f) => f.at === at) ?? null : repositories.length === 0 ? folders[0] ?? null : null;
  const repository = folder !== null || at !== undefined ? null : repositories.find((r) => r.member === query.repository) ?? (query.repository === undefined ? ofTodo ?? repositories.find(takes) ?? repositories.find((r) => offered(r.member).length > 0) ?? repositories[0] : undefined) ?? null;
  const found = repository === null ? [] : taskAutomationsOf(entries, repository.member);
  const placed = (run) => ({ ...run, kind: repository.kind, repo: repository.repo });
  const automations = found.map((a) => shownAutomation(a, (run) => mixOf(run, (own) => poolOf(placed(own)))));
  // The one a draft of pi's suggests is picked only where it is still the automation pi was shown, and none else was asked for.
  const { suggested } = query;
  const one = (index) => (Number.isSafeInteger(index) ? automations.find((a) => a.index === index && a.not === null) : undefined);
  const fits = automations.find((a) => a.index === suggested?.index && a.digest === suggested?.digest && a.not === null);
  const picked = query.automation === undefined ? undefined : one(query.automation);
  // Where a draft of pi's placed the task with none of them, none is picked for the person either: Create task would start one nobody chose.
  // Nor where the automation that was named alone serves no repository of a project.
  const named = alone !== null && picked === undefined;
  const unplaced = ((query.placed === false && query.automation === undefined && fits === undefined) || named) && automations.some((a) => a.not === null);
  // The one the person's options were set for, which they did not pick: it stays, with them, beside pi's suggestion. Where pi has none for the
  // task the options wait, and nothing is picked.
  const setFor = query.automation === undefined && !unplaced ? one(query.options) : undefined;
  const asked = picked ?? setFor ?? (query.automation === undefined ? fits : undefined);
  const automation = asked ?? (unplaced ? null : automations.find((a) => a.not === null)) ?? null;
  const reserve = automation === null ? (folder === null ? null : reserveOf({ kind: "local", folder: foldersOf(projects.find((p) => p?.id === project.id)).find((f) => f.at === folder.at)?.folder })) : reserveOf(placed(found.find((a) => a.index === automation.index).entry.run));
  return { limitMicros: reserve?.capMicros ?? null, holdMicros: reserve?.dollarsMicros ?? null, ...(reserve?.pool ? { pool: reserve.pool } : {}), ...(reserve?.noLimit === true ? { capLifted: true } : {}), projects: rows, project, repositories, repository, ...(folder !== null && { folder }), ...(folder === null && at !== undefined && query.repository === undefined && { folderGone: true }), ...(ofDraft !== null && { draftOf: { at: ofDraft.at, name: ofDraft.name } }), automations, automation, ...(unplaced && { unplaced: true, ...(named && { named: true }) }), ...(setFor && { optionsFor: true }), ...(triggers?.unread === true && { triggersUnread: true }) };
}

/**
 * The same places, with what the chosen folder is (`look`, folder-task-view.mjs), read from the machine that has it. Its path is this host's and the
 * projects file's, and is in nothing the page is drawn from.
 */
export async function withFolderLook(places, { projects, look }) {
  const path = places.folder === undefined ? undefined : foldersOf((projects ?? []).find((p) => p?.id === places.project.id)).find((f) => f.at === places.folder.at)?.folder;
  return path === undefined ? places : { ...places, look: await Promise.resolve().then(() => look(path)).catch(() => ({ error: "folder-unread" })) };
}

/** A refusal a plan throws, which the action answers as it is. */
export class TaskRefused extends Error {}
const refuse = (sentence) => { throw new TaskRefused(sentence); };

/**
 * A form's body against projects.json and the triggers file as they are now: `{ ask, member, base, entry, words, options }`,
 * `ask` what is kept for a worker. Throws `TaskRefused` with the sentence a person reads; nothing is read of a forge or of
 * Valkey, and nothing is written.
 */
export function planNewTask(body, { projects, triggers }) {
  const { project, repository, automation, digest, title, body: text, doneWhen, start, only, flow, model, maxTurns, image, goal } = body ?? {};
  if (!Array.isArray(projects)) refuse("the projects file could not be read, so where this task would go is not known; nothing was made");
  if (only !== undefined && only !== "open") refuse("only must be open, for opening the issue alone, or left out; nothing was made");
  const entry = typeof project === "string" ? projects.find((p) => p?.id === project) : undefined;
  if (entry === undefined) refuse("pick one of the projects this deployment has; nothing was made");
  const repositories = repositoriesOf(entry);
  if (repositories.length === 0) refuse(`${project} has no repository on a forge: a task of it is made on one of its folders. Nothing was made`);
  const place = repositories.find((r) => r.member === repository) ?? (repository === undefined && repositories.length === 1 ? repositories[0] : undefined);
  if (place === undefined) refuse(`${project} has ${repositories.length === 1 ? "one repository" : "several repositories"}: say which one this task is for (${repositories.map((r) => r.repo).join(", ")}); nothing was made`);
  const words = taskWordsOf({ title, body: text, doneWhen, member: place.member });
  if (words.refusal) refuse(`${words.refusal}; nothing was made`);
  if (goal !== undefined && goal !== null && goal !== "" && goal !== "none" && !isGoalId(goal)) refuse("goal must be the id of a goal, none, or left out; nothing was made");
  // Issue #1674: the goal it is for. Left out, what its label and its part say holds.
  const base = { project, member: place.member, ...(typeof goal === "string" && goal !== "" && { goal: goal === "none" ? null : goal }), ...words };
  // Only open the issue: its button, or Create task with Let pi start right away taken off. No automation is read for it.
  if (only === "open" || start !== true) return { ask: { ...base, mode: "open" }, place, words, options: {} };
  if (triggers?.unread === true) refuse("the triggers file could not be read, so which automation picks this task up is not known; nothing was made");
  const found = taskAutomationsOf(triggers?.entries ?? [], place.member).find((a) => a.index === automation);
  if (found === undefined || typeof digest !== "string") refuse(`no automation of ${place.repo} stands there: pick one, or only open the issue; nothing was made`);
  if (found.digest !== digest) refuse("this automation changed since the page was drawn: reload the page and look at it again; nothing was made");
  if (found.not === "off") refuse(`${automationName(found)} is switched off, so nothing starts it: switch it on first, or pick another; nothing was made`);
  if (found.not !== null) refuse(`New task does not start this automation (${found.not}); nothing was made`);
  // One box for the model, as `provider/model`, split where every other list of models is (`splitModelEntry`): at its first
  // slash. A name with no slash is of the automation's own provider.
  const split = typeof model === "string" && model.includes("/") ? splitModelEntry(model) : { model };
  if (split === null) refuse("name the model as provider/model; nothing was made");
  const chosen = taskOptionsOf({ flow, provider: split.provider, model: split.model, maxTurns, image }, found.entry);
  if (chosen.refusal) refuse(`${chosen.refusal}; nothing was made`);
  const own = automationWith(triggers.text, triggers.path, found.index, chosen.options);
  if (own.refusal) refuse(`${own.refusal}; nothing was made`);
  const merge = taskMergeOf(found.entry.run);
  return { ask: { ...base, mode: "start", automation: { index: found.index, ...(found.name !== undefined && { name: found.name }), digest: found.digest, flow: found.flow, labels: found.labels, ...(merge !== null && { merge }) }, options: chosen.options }, place, words, options: chosen.options, automation: found, entry: own.entry,
    // Why its own turn limit lets this one task do more than its automation, or null (issue #1456).
    widens: chosen.options.maxTurns === undefined ? null : capWidens("maxTurns", found.entry.run.maxTurns ?? undefined, chosen.options.maxTurns) };
}

/**
 * Issue #1674: the goals a new task of `project` may be for, and the one that fits: `{ fit, goals }`, `goals` as Goals has them (`goalsShown`, for an operator), the project's own first, `fit` the id of the one whose label, or a part's
 * label, goes on the task, else of the one goal that names the project alone, or null where none or two fit. No model is asked: pi gives it one later where this says none.
 */
export function goalsForNew(goals, { project, labels = [] }) {
  const open = (Array.isArray(goals) ? goals : []).filter((g) => !isEnded(g) && !isOver(g.state));
  const on = new Set(labels.map(workLabelOf));
  const named = (label) => typeof label === "string" && on.has(workLabelOf(label));
  const parts = new Map(partsOf(project).map((p) => [p.id, p.label]));
  const only = (list) => (list.length === 1 ? list[0].id : null);
  const byLabel = open.filter((g) => named(g.label));
  const byPart = open.filter((g) => g.parts.some((p) => p.project === project.id && named(parts.get(p.part))));
  const mine = (g) => g.projects.includes(project.id) || (g.named ?? []).includes(project.id);
  const fit = byLabel.length > 0 ? only(byLabel) : byPart.length > 0 ? only(byPart) : only(open.filter((g) => (g.named ?? []).includes(project.id)));
  return { fit, goals: [...open.filter(mine), ...open.filter((g) => !mine(g))].map(({ id, name }) => ({ id, name })) };
}
