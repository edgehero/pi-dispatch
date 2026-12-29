/**
 * The tasks of a project with no forge as the console reads and plans them (issue #1358, `REQ-FOLDER-TASK`, `DES-FOLDER-TASK`): the form on a
 * folder, what a person may ask of a task, and where each stands. The page, the previews and the confirms read this one module.
 *
 * The console keeps the task and writes its steps; the machine that has the folder runs it, and that machine alone reads the folder or
 * writes in it (`@edgehero/pi-dispatch/folder-changes`). A person's words, the folder's path, pi's words and the names of files are an
 * operator's: a viewer's and an agent's answers are built from `folderTaskFacts` and nothing else.
 */
import { basename } from "node:path";
import { readFolderChange, readFolderKept, readFolderLook } from "@edgehero/pi-dispatch/folder-changes";
import { FOLDER_KEPT_MS, FOLDER_SIZE_SAID_BYTES, FOLDER_TASKS_OPEN_MAX, FOLDER_TASKS_PROJECT_MAX, againStep, askApplyStep, askPutBackStep, dropStep, folderMember, folderNoteOf, folderPauseOf, folderTaskAsks, folderTaskFacts, folderTaskFields, folderTaskState, makeFolderTasks } from "@edgehero/pi-dispatch/folder-tasks";
import { readLiveHosts } from "@edgehero/pi-dispatch/host-registry";
import { localShort, parseLocalItem } from "@edgehero/pi-dispatch/local-item";
import { capWidens } from "@edgehero/pi-dispatch/cap-widens";
import { isGoalId } from "@edgehero/pi-dispatch/goals";

/** A refusal a plan throws, which the action answers as it is. */
export class FolderRefused extends Error {}
const refuse = (sentence) => { throw new FolderRefused(sentence); };
const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");
const UNREAD = "the deployment's Valkey did not answer, so where this task stands is not known. Nothing was changed";

/** A folder's own name, which is all a page says of where it is. */
export const folderName = (folder) => basename(folder) || folder;
/** A project's folders, each by its place in the project and its own name: a path is in no address and no form. */
export const foldersOf = (project) => (Array.isArray(project?.members) ? project.members : []).filter((m) => folderMember(m) !== null).map((folder, at) => ({ at, folder, name: folderName(folder) }));

/** The tasks over the console's held client. Every answer is an object: `{ unreadable }` where Valkey did not give one. */
export function makeFolderTaskService({ redis, tasks = makeFolderTasks({ redis }), hostsOf = async () => (await readLiveHosts(redis, { prune: false })).hosts ?? [] }) {
  const guarded = async (fn) => {
    try {
      return await fn();
    } catch (error) {
      return { unreadable: codeOf(error) };
    }
  };
  // Every host by its name, and the one name a worker with none goes by.
  const hostNames = async () => [...new Set([...((await hostsOf().catch(() => [])) ?? []).map((h) => h?.name).filter((name) => typeof name === "string"), "worker"])];
  return {
    /** Every task as it stands, for the lanes. Throws where Valkey did not answer. */
    rows: () => tasks.rows(),
    /** The titles of those of `items` that are such tasks, and who asked for each. */
    async titlesOf(items) {
      const wanted = new Set(items.filter((item) => parseLocalItem(item) !== null));
      const rows = wanted.size === 0 ? [] : (await tasks.rows()).filter(({ item, task }) => task !== null && wanted.has(item));
      return { titles: Object.fromEntries(rows.map(({ item, task }) => [item, task.title])), openedBy: Object.fromEntries(rows.map(({ item, task }) => [item, task.by])) };
    },
    read: (item) => guarded(async () => ({ task: await tasks.read(item) })),
    sameAs: (fields) => guarded(async () => ({ item: await tasks.sameAs(fields) })),
    add: (fields) => guarded(() => tasks.add(fields)),
    /** The change of a task as its machine sees it now, or `{ error }`. */
    change: (task) => (task?.change ? readFolderChange({ redis, host: task.change.host, item: task.item }) : Promise.resolve({ error: "missing" })),
    /** What an Apply of it kept, as its machine sees the folder now, or `{ error }`. */
    kept: (task) => (task?.kept ? readFolderKept({ redis, host: task.change.host, item: task.item }) : Promise.resolve({ error: "missing" })),
    /** What a folder is, from the machine that has it, or `{ error }`. */
    look: async (folder, { exact = false } = {}) => readFolderLook({ redis, hosts: await hostNames(), folder, exact }),
    again: (item, n, fields) => guarded(async () => ({ task: await tasks.step(item, (t, at) => againStep(t, n, { ...fields, at })) })),
    apply: (item, fields) => guarded(async () => ({ task: await tasks.step(item, (t, at) => askApplyStep(t, { ...fields, at })) })),
    putBack: (item, fields) => guarded(async () => ({ task: await tasks.step(item, (t, at) => askPutBackStep(t, { ...fields, at })) })),
    drop: (item, { n, question, by }) => guarded(async () => ({ task: await tasks.step(item, (t, at) => dropStep(t, { n, question, by, at })) })),
  };
}

// ---- what a person asks for ------------------------------------------------------------------------------------------------------------

/**
 * New task on a folder, against projects.json as it is now: `{ fields, folder }`, `fields` what is kept but who asked. Throws `FolderRefused`
 * with the sentence a person reads; nothing is written, and the folder itself is read by its machine alone (`look`).
 */
export function planFolderTask(body, { projects }) {
  const { project, folder, title, body: text, doneWhen, flow, model, maxTurns, image, uncommitted, pauseHours, goal } = body ?? {};
  if (!Array.isArray(projects)) refuse("the projects file could not be read, so which folder this is for is not known; nothing was made");
  const entry = typeof project === "string" ? projects.find((p) => p?.id === project) : undefined;
  if (entry === undefined) refuse("pick one of the projects this deployment has; nothing was made");
  const place = foldersOf(entry).find((f) => f.at === folder);
  if (place === undefined) refuse(`say which folder of ${project} this is for; nothing was made`);
  // A model with no provider before it is taken for none: a folder has no automation whose provider it could be.
  const of = typeof model === "string" && model.trim() !== "" ? model.trim() : null;
  if (of !== null && !/^[^/]+\/.+/.test(of)) refuse("name the model as provider/model; nothing was made");
  const named = of === null ? {} : { provider: of.slice(0, of.indexOf("/")), model: of.slice(of.indexOf("/") + 1) };
  const made = folderTaskFields({ project, folder: place.folder, title, body: text, doneWhen, flow, ...named, maxTurns, image, uncommitted, pauseHours, by: "operator" });
  if (made.refusal) refuse(`${made.refusal}; nothing was made`);
  const turns = made.fields.options?.maxTurns;
  // Issue #1707: the goal it is for, which the goals keep and not the task's own record.
  if (goal !== undefined && goal !== null && goal !== "" && goal !== "none" && !isGoalId(goal)) refuse("goal must be the id of a goal, none, or left out; nothing was made");
  return { fields: made.fields, folder: place, ...(typeof goal === "string" && goal !== "" && { goal: goal === "none" ? null : goal }), widens: turns === undefined ? null : capWidens("maxTurns", undefined, turns) };
}

/** Why no run starts on a folder as its machine sees it, a sentence, or null where one would. `flow` the skill chosen, where one is. */
export function folderLookRefusal(look, { flow = null, name: called = null } = {}) {
  if (look?.error) return null;
  const name = called === null ? "this folder" : `the folder ${called}`;
  if (look.git === "no-repo") return `${name} is not a git folder, so there is nothing to copy or to compare. Run git init there and commit, or keep the task on a forge`;
  if (look.git === "no-commit") return `${name} has no commit yet, and a run works on a copy of the last one. Commit once there`;
  if (look.starts === "run-roots") return `${look.host} starts no run in ${name}: add it, or a folder above it, to PI_DISPATCH_RUN_ROOTS there`;
  if (look.starts === "allowance") return `${look.host} starts no run from here: PI_DISPATCH_RUN_PER_HOUR is 0 there`;
  if (flow === null) return look.skills.some((s) => s.may) ? null : `no skill of ${name} may be started from here: one says so with \`ai-trigger: allow\` in its committed SKILL.md`;
  const skill = look.skills.find((s) => s.name === flow);
  if (skill === undefined) return `the last commit of ${name} has no skill ${flow}`;
  return skill.may ? null : `the skill ${flow} does not let itself be started from here: its committed SKILL.md needs \`ai-trigger: allow\``;
}

/** The day something kept since `at` goes, as a person reads it. */
export const keptUntil = (at) => new Date(Date.parse(at) + FOLDER_KEPT_MS).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/** What a set left to the person holds: what the files held before an Apply, or, `late`, what a program that had them open wrote after they were replaced. */
export const leftWhat = (l) => { const files = `${l.files} ${l.files === 1 ? "file" : "files"} of yours`; return `What ${l.late ? `a program wrote last in ${files}` : `${files} held before an Apply`}`; };

/** The size of what is kept of a person's on their machine, in brackets or after `before`, where it is enough to matter there; else nothing. */
export const sizeSaid = (bytes, before = null) => (!(bytes > FOLDER_SIZE_SAID_BYTES) ? "" : before === null ? ` (${Math.round(bytes / 1024 ** 2)} MB)` : `${before}${Math.round(bytes / 1024 ** 2)} MB`);

/** Where a set of a task's kept files is on its machine, as a person finds it there. */
export const keptPlace = (task, id) => `.folder-changes/.kept/${localShort(task.item)}/${id} under its artifacts folder (PI_ARTIFACTS_DIR)`;

/** Why a file of the uncommitted work stays out of a copy, after its name (`FOLDER_WORK_LEFT`). */
export const WORK_LEFT_WORDS = Object.freeze({
  secret: "holds secrets by its name", hidden: "is one git was told not to look at", link: "is a symbolic link", special: "is no plain file", git: "is a repository of its own", name: "has a name no copy takes",
  case: "is another spelling of a committed name, which this disk holds as one",
});
/** The ones that stay, in two: `out`, of which the copy has nothing, and `as`, which it has as they were last committed; and how many more there are, with one of the two. */
export function workLeft({ left, leftMore }) {
  const [out, as] = [left.filter((l) => !l.committed), left.filter((l) => l.committed)];
  return { out, outMore: out.length > 0 ? leftMore : 0, as, asMore: out.length > 0 ? 0 : leftMore };
}
/** What is said of the second kind, after their names. */
export const AS_COMMITTED = "The copy has the last committed version, as in every run";
/** Why the folder's uncommitted work cannot go along in a copy, a sentence, or null where it can. `look` as its machine sees it now, to the byte: what cannot be shown is not copied. */
export function folderWorkRefusal(look) {
  if (look?.error) return "no machine that has the folder answered just now, so what would go along cannot be shown: take the tick off, or ask again once it is back";
  if (look.work === null || (!look.work.over && look.work.digest === undefined)) return `what is not committed in the folder could not be listed on ${look.host}, so it cannot go along: look at git's settings and ignore files there, or take the tick off`;
  return look.work.over ? "what is not committed in the folder is more than a copy takes (5,000 files, 512 MB): commit it, have git ignore what does not belong, or take the tick off" : null;
}

/** The task `item` names, as it stands, for one of its buttons. Throws `FolderRefused`. */
export async function openTaskFor(item, service) {
  if (parseLocalItem(item) === null) refuse("say which task this is for; nothing was changed");
  const got = await service.read(item);
  if (got.unreadable) refuse(UNREAD);
  if (got.task === null) refuse("there is no such task any more; nothing was changed");
  if (got.task.closed) refuse(`${localShort(item)} is over: its change was ${got.task.closed.how === "applied" ? "applied" : "dropped"}; nothing was changed`);
  return got.task;
}

/** Issue #1474: why neither another run nor an Apply is taken while pi waits for an answer: a run goes on from what these would replace. */
export const ASKS_FIRST = "pi asks something on this task, and goes on from this change with the answer: answer it first, or withdraw it";

/** Run a task again, planned: `{ task, fields, look }`, `look` the folder as its machine sees it now where the uncommitted work goes along, else null. */
export async function planAgain(body, service) {
  const { item, n, on: goesOn, note, uncommitted, pauseHours } = body ?? {};
  const task = await openTaskFor(item, service);
  if (folderTaskAsks(task) !== null) refuse(`${ASKS_FIRST}; nothing was started`);
  if (task.run.n !== n) refuse("the task has run again since this page was drawn: look at it as it is now; nothing was started");
  if (task.run.state !== "ended") refuse("a run of this task is on its way already; nothing was started");
  if (task.change !== null && task.change.state !== "waiting") refuse("its change is being applied to the folder; nothing was started");
  // The form's tick, or the word itself.
  const on = goesOn === true || goesOn === "change" ? "change" : "folder";
  if (on === "change" && task.change === null) refuse("there is no change of this task to go on from; nothing was started");
  const said = folderNoteOf(note);
  if (said.refusal) refuse(`${said.refusal}; nothing was started`);
  // Left out, the task's own stays (issue #1474).
  const pause = pauseHours === undefined ? {} : folderPauseOf(pauseHours);
  if (pause.refusal) refuse(`${pause.refusal}; nothing was started`);
  const look = uncommitted === true ? await service.look(task.folder, { exact: true }) : null;
  const no = look === null ? null : folderWorkRefusal(look);
  if (no !== null) refuse(`${no}. Nothing was started`);
  return { task, look, fields: { on, note: said.note, uncommitted: uncommitted === true, ...(look !== null && { work: look.work.digest }), ...(pause.hours !== undefined && { pauseHours: pause.hours }) } };
}

/** Drop a task, planned: its open question goes with it, and so does a sandbox that waits for its answer. */
export async function planDrop(body, service) {
  const task = await openTaskFor(body?.item, service);
  if (task.run.state !== "ended" && folderTaskAsks(task) === null) refuse("a run of this task is on its way: cancel it first; nothing was dropped");
  if (task.change !== null && task.change.state !== "waiting") refuse("its change is being applied to the folder; nothing was dropped");
  return { task };
}

/** Why its change is not seen now, in a sentence. */
export const CHANGE_UNSEEN = Object.freeze({
  "host-unavailable": (host) => `${host}, which has the folder and the change, gave no answer`,
  "host-busy": (host) => `${host} is showing other changes right now`,
  "folder-unread": (host) => `${host} failed to read the folder`,
  "folder-gone": (host) => `the folder is not on ${host} any more, at the place the project names`,
  "change-other": (host) => `what ${host} keeps is another change than this task's: run the task again`,
});
export const changeUnseen = (error, host) => (CHANGE_UNSEEN[error] ?? CHANGE_UNSEEN["folder-unread"])(host);
/** Why a file of the folder does not take the change, after its name. */
export const MISFIT_WORDS = Object.freeze({
  changed: "changed in the folder since pi's copy was made", gone: "is gone from the folder", there: "is in the folder already", link: "is a symbolic link in the folder",
  git: "is in a repository of its own", special: "is no plain file", folder: "is a folder there",
  case: "is there under another spelling of its name, and this disk holds the two as one",
});
/**
 * The way out of a change that does not fit, by what is first in the way of it (`readFolderChange`'s change). Of names that differ in their
 * capitals: where the change is about a file that was there, the folder has another name for it now, and the old one helps; where it is a new
 * one, pi gave it or its folder that name, and nobody but pi can take it back.
 */
export function misfitWay({ files, misfits: [misfit] }) {
  if (misfit.why !== "case") return "Run the task again with the folder's uncommitted work, so pi starts from the folder as it is";
  return files?.find((f) => f.path === misfit.path)?.how === "added"
    ? "Run the task again, and tell pi to keep the names as the folder has them: this disk takes two that differ in their capitals for one"
    : "Give the file in the folder, or the folder it is in, the name the change has, and apply again";
}
/** The files of a change, beside the new ones, that a program may have open all along: a database and a log. */
export const heldOpen = (files) => (files ?? []).filter((f) => f.how !== "added" && /\.(?:sqlite3?|db3?|log)(?:-(?:wal|shm|journal))?$/i.test(f.path)).map((f) => f.path);

/** The same on the way back, after an Apply: the folder is to be as the Apply left it. */
const BACK_WORDS = Object.freeze({ ...MISFIT_WORDS, changed: "changed in the folder since it was applied", gone: "is gone from the folder since it was applied", there: "is in the folder again" });
/** Why a change can never be applied from here, after the name of what is in the way. */
export const BLOCKED_WORDS = Object.freeze({
  link: "is a symbolic link", git: "is part of a git repository of its own, or below .git", name: "has a name no folder here may hold", special: "is no plain file",
  case: "differs from another only in its capitals", "too-large": "is larger than a change may hold", "too-many": "there are more files than a change may hold",
});

/**
 * Apply, planned: the change as its machine sees it this moment. `{ task, change, fields }`, `fields` the digests of what was shown, which the
 * confirm carries: another change or another state of the folder by then writes nothing.
 */
export async function planApply(body, service) {
  const task = await openTaskFor(body?.item, service);
  if (folderTaskAsks(task) !== null) refuse(`${ASKS_FIRST}; nothing was applied`);
  if (task.run.state !== "ended") refuse("a run of this task is on its way, and may change what it made; nothing was applied");
  if (task.change === null) refuse("there is no change to apply: its last run left none; nothing was applied");
  if (task.change.state !== "waiting") refuse("its change is being applied already; nothing was asked twice");
  const [held] = task.change.blocked;
  if (held) refuse(`this change is never written from here: ${held.path === "." ? BLOCKED_WORDS[held.why] : `${held.path} ${BLOCKED_WORDS[held.why]}`}. Run the task again and say so; nothing was applied`);
  const seen = await service.change(task);
  if (seen.error) refuse(`${changeUnseen(seen.error, task.change.host)}; nothing was applied`);
  const [misfit] = seen.change.misfits;
  if (misfit) refuse(`it does not fit any more: ${misfit.path} ${MISFIT_WORDS[misfit.why] ?? "is not as pi found it"}${seen.change.misfits.length + seen.change.misfitsMore > 1 ? `, and ${seen.change.misfits.length + seen.change.misfitsMore - 1} more` : ""}. The change stays kept. ${misfitWay(seen.change)}. Nothing was applied`);
  const { keeps } = seen.change;
  if (keeps.over) refuse(`${keeps.files === 1 ? "1 file it writes over holds" : `${keeps.files} files it writes over hold`} work that is not committed, too much to keep a copy of first (${Math.ceil(keeps.bytes / 1024 ** 2)} MB). Commit it, and apply again. Nothing was applied`);
  return { task, change: seen.change, fields: { digest: seen.change.digest, expected: seen.change.expected } };
}

/**
 * Put back what an Apply kept, planned as the Apply was: `{ task, kept, fields }`, the folder as its machine sees it this moment. Only of a task that
 * is applied, once, and while it is kept.
 */
export async function planPutBack(body, service) {
  const { item } = body ?? {};
  if (parseLocalItem(item) === null) refuse("say which task this is for; nothing was changed");
  const got = await service.read(item);
  if (got.unreadable) refuse(UNREAD);
  const task = got.task;
  if (task === null) refuse("there is no such task any more; nothing was changed");
  if (!task.kept) refuse(`nothing of yours was kept for ${localShort(item)}: its Apply wrote over nothing that git does not have. Nothing was changed`);
  if (task.kept.state === "back") refuse("they were put back already, and that is done once; nothing was changed");
  if (task.kept.state === "gone") refuse("they were kept for 7 days, and those are over; nothing was changed");
  if (task.kept.state !== "kept") refuse("they are being put back already; nothing was asked twice");
  const seen = await service.kept(task);
  if (seen.error) refuse(`${changeUnseen(seen.error, task.change.host)}; nothing was put back`);
  const [misfit] = seen.kept.misfits;
  const rest = seen.kept.misfits.length + seen.kept.misfitsMore - 1;
  if (misfit) refuse(`the folder is not as the Apply left it: ${misfit.path} ${BACK_WORDS[misfit.why] ?? "is another by now"}${rest > 0 ? `, and ${rest} more` : ""}. Nothing is written over it. Your files stay kept on ${task.change.host}, in ${keptPlace(task, task.kept.id)}, where kept.json says which is which; nothing was put back`);
  return { task, kept: seen.kept, fields: { expected: seen.kept.expected } };
}

export { FOLDER_TASKS_OPEN_MAX, FOLDER_TASKS_PROJECT_MAX, folderTaskFacts, folderTaskState };
