/**
 * A task with no forge (issue #1358, the WorkNewTaskCalm card): `folder-task-create`, `folder-task-again`, `folder-task-apply`,
 * `folder-task-put-back` and `folder-task-drop`, entries of the console's one action table, previewed and confirmed through its one pipeline (`actions.mjs`).
 *
 * WHO STARTS AND WHO APPLIES. A signed-in operator who read the preview, and nobody else: policy `person`, no agent token, no tool and no
 * fleet chat card, and a kept page never asks for one (`PAGE_UNASKABLE`). Starting is held to what `run-enqueue` is held to, by the
 * machine that has the folder and at the moment it takes the task (`folder-task-taker.mjs`).
 *
 * EACH CONFIRM WRITES ONE STEP OF THE TASK, in one compare and set, and says what its machine does next: the console itself reads no
 * folder and writes in none. Apply carries the digest of what the preview showed, the change and the folder both, so a folder
 * someone saved in since is not written to, and the person looks again.
 */
import { ASKED_FIRST, timesText } from "@edgehero/pi-dispatch/came-back";
import { folderTaskAsks, FOLDER_KEPT_MS, FOLDER_TASK_ASK_MS, FOLDER_TASKS_OPEN_MAX, FOLDER_TASKS_PROJECT_MAX } from "@edgehero/pi-dispatch/folder-tasks";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { AS_COMMITTED, WORK_LEFT_WORDS, FolderRefused, folderLookRefusal, folderWorkRefusal, heldOpen, keptUntil, leftWhat, planAgain, planApply, planDrop, planFolderTask, planPutBack, sizeSaid, workLeft } from "../folder-task-view.mjs";
import { projectsRead } from "../new-task-view.mjs";
import { nearlySameLines } from "../same-task-view.mjs";
import { picturesOfForm } from "../task-picture-view.mjs";
import { turnsText } from "../no-limit-words.mjs";
import { textHtml } from "./confirm-view.mjs";
import { html } from "./html.mjs";
import { applyIt, taskChange, whoOf } from "./goals-actions.mjs";
import { cameBackFor } from "../same-task-view.mjs";
import { todoTaskFor } from "../todo-task-view.mjs";
import { goalLines, goalNamed, modelKnown, modelOf } from "./new-task-actions.mjs";
import { byOf } from "./roadmap-actions.mjs";

const bytes = (text) => Buffer.byteLength(text, "utf8");
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const UNREAD = { refusal: "the deployment's Valkey did not answer, so nothing was changed", status: 503, state: "valkey" };
const LOST = "Valkey did not answer, so this may or may not have been done: reload the task's page before you ask again";
const MOVED = "the task moved on since the preview: look at it as it is now. Nothing was changed";
const ANSWERED = "pi was answered since the preview, or its question changed, so its run may be at work: look at the task, and cancel its run first. Nothing was dropped";
/** What a preview lists of the files of a change; the task's page shows all of them. */
const LISTED = 12;
const KEPT_DAYS = FOLDER_KEPT_MS / (24 * 60 * 60_000);
const line = (text, bar = text) => ({ text, bar });
const NEEDS = Object.freeze(["rm", "folderTasks"]);

/** A plan's own refusal, as the pipeline answers one. */
const planned = (plan) => async (body, ctx) => {
  try {
    return await plan(body, ctx);
  } catch (error) {
    if (error instanceof FolderRefused) return { refusal: error.message };
    throw error;
  }
};
const said = ({ summary, lines, ...more }) => ({ ...more, summary: [summary, ...lines.map((l) => l.text)], barLines: lines.map((l) => l.bar) });

/** What a run of it is, as the preview says it, each option of this task's own marked. */
export function runLines(fields, ctx) {
  const own = fields.options ?? {};
  const parts = [
    [`skill ${fields.flow}`, false], [`model ${modelOf(own, ctx.a.env, null)}`, own.model !== undefined],
    [own.maxTurns === undefined ? "the deployment's turns" : turnsText(own.maxTurns), own.maxTurns !== undefined], [own.image === undefined ? "the deployment's image" : `image ${own.image}`, own.image !== undefined],
  ];
  return line(`Its run: ${parts.map(([text, mine]) => `${text}${mine ? ", for this task alone" : ""}`).join("; ")}`);
}

/** The price and the reserve of a run with these options, or its refusal. */
function costOf(fields, folder, ctx) {
  const own = fields.options ?? {};
  if (own.model !== undefined && modelKnown(ctx, own.provider, own.model) === false) return { refusal: `no price is known here for ${own.provider}/${own.model}, and a run needs one: pick a model on Models, or leave it to the deployment. Nothing was made` };
  const reserve = ctx.a.rm.estimateReserve?.({ ...own, kind: "local", folder, flow: fields.flow }, ctx.reserveInputs()) ?? null;
  return reserve?.invalid ? { refusal: `${reserve.invalid}. Nothing was made` } : { reserve };
}

/** What of the folder's uncommitted work goes along, and what stays, each by its name; past fifty a count. */
export const namesLine = (lead, rows, more, after) => line(`${lead}: ${rows.map((row) => `${row.path}${after(row)}`).join(", ")}${more > 0 ? `, and ${more} more` : ""}`,
  html`${lead}: ${rows.map((row, i) => html`${i === 0 ? null : ", "}<span class="code">${row.path}</span>${after(row)}`)}${more > 0 ? `, and ${more} more` : null}`);
export const workLines = (look) => {
  const { out, outMore, as, asMore } = workLeft(look.work);
  const why = (l) => ` ${WORK_LEFT_WORDS[l.why]}`;
  return [
    ...(look.work.count === 0 ? [line("Nothing uncommitted goes along")] : [namesLine(`Goes along, ${plural(look.work.count, "file")}`, look.work.files, look.work.filesMore, (f) => (f.gone ? " (deleted)" : ""))]),
    ...(out.length === 0 ? [] : [namesLine("Stays out", out, outMore, why)]),
    ...(as.length === 0 ? [] : [namesLine("What you changed stays out", as, asMore, why), line(AS_COMMITTED)]),
    line("Exactly that goes along: where one of these files changes before the copy is made, or another comes, the run does not start"),
  ];
};

/** How to get back after an Apply, before it: what of the person's own is kept and for how long, and what becomes of the new files. */
const backLines = ({ files, paths, bytes, added }, host) => (files === 0
  ? (added === 0 ? [] : [line(`Git has all that is written over. The ${plural(added, "new file")} it adds ${added === 1 ? "stays" : "stay"} until you delete ${added === 1 ? "it" : "them"}`)])
  : [namesLine(`${files === 1 ? "1 of these files holds" : `${files} of these files hold`} work of yours that is not committed`, paths.map((path) => ({ path })), files - paths.length, () => ""),
    line(`${host} keeps a copy of ${files === 1 ? "it" : "each"} for ${KEPT_DAYS} days first${sizeSaid(bytes, ", ")}`),
    line(`Put them back, on the task's page, makes the folder what it was before the Apply${added === 0 ? "" : `, and takes away the ${plural(added, "new file")} it adds`}`)]);

/** What a Drop does not take: the folder, and what was copied of the person's own, until when. */
const staysLines = (task) => {
  const host = task.change?.host ?? task.host;
  const left = (task.left ?? []).filter((l) => !l.gone);
  const lost = task.change?.undone?.why === "host-lost";
  return [
    lost ? line(`${host} began to apply it and was not heard of since: once it is back it puts the folder as it was, or says on this page that all of it is in. What it copied of your files first stays there for ${KEPT_DAYS} days`) : line("The folder stays as it is"),
    ...left.map((l) => line(`${leftWhat(l)} stays on ${host} until ${keptUntil(l.at)}: ${l.paths.slice(0, LISTED).join(", ")}${l.files > Math.min(LISTED, l.paths.length) ? `, and ${l.files - Math.min(LISTED, l.paths.length)} more` : ""}`)),
    ...(task.copies ?? []).map((c) => line(`What ${host} copied before an Apply that did not go in, ${plural(c.files, "file")}${sizeSaid(c.bytes)}, stays there until ${keptUntil(c.at)}`)),
  ];
};

/** Of a database or a log: a program that has it open goes on writing in the file that was moved aside. */
const openLines = (files) => {
  const names = heldOpen(files);
  return names.length === 0 ? [] : [line(`Close what has ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""} open first: what a program writes there in the meantime can be lost`)];
};

/** Issue #1474: what becomes of a run that asks. */
const pauseLine = (hours) => line(hours === null ? "Where pi asks something, its sandbox closes: your answer starts one more run, with what it changed so far" : `Where pi asks something, its sandbox waits up to ${plural(hours, "hour")} for your answer, and holds no job slot. After that your answer starts one more run`);

const COPY = (uncommitted) => `It works on a copy of the folder, from its last commit${uncommitted ? ", with the work there that is not committed" : ""}. The folder itself is not changed`;

/** Issue #1707: gives the task its goal once it has a reference, as `goal-task` would. Whether it is kept. */
async function giveGoal(item, goal, ctx) {
  if (!ctx.a.goals?.plan) return false;
  const id = goal ?? "none";
  const got = await ctx.a.goals.plan(taskChange(item, id).build, whoOf(ctx));
  if (got.payload === undefined) return got.unchanged !== undefined;
  const done = await applyIt("goal-task")({ target: goal ?? item, payload: { change: got.payload, row: { ref: item, for: goal } } }, ctx);
  return done.ok === true;
}

export const FOLDER_TASK_ACTIONS = [
  {
    name: "folder-task-create",
    kind: "folder-task-create",
    paid: true,
    bulk: false,
    movesTask: true,
    needs: Object.freeze(["rm", "paths", "folderTasks"]),
    preview: planned(async (body, ctx) => {
      const { pictures, same: shown, back, todo } = body ?? {};
      const read = ctx.a.rm.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
      const projects = projectsRead(read);
      const { fields: asked, folder, goal } = planFolderTask(body, { projects });
      const came = await picturesOfForm(pictures, ctx.a.taskPictures);
      if (came.refusal) return came;
      const again = await cameBackFor(back, { title: asked.title, body: asked.body ?? null, member: null, project: projects?.find((p) => p?.id === asked.project) }, ctx);
      if (again?.refusal) return again;
      // Issue #1860: the To do it is made from, which names it once it is there.
      const from = await todoTaskFor(todo, ctx);
      if (from?.refusal) return from;
      const fields = { ...asked, ...(again !== null && { body: again.body }), ...(came.pictures !== null && { pictures: came.pictures }) };
      const same = await ctx.a.folderTasks.sameAs(fields);
      if (same.unreadable) return UNREAD;
      if (same.item) return { refusal: `you made this same task a moment ago, as ${localShort(same.item)}: open it, or change its words`, refusalHtml: html`You made this same task a moment ago: <a class="link" href="${`/tasks/${encodeURIComponent(same.item)}`}">${localShort(same.item)}</a>. Open it, or change its words.` };
      const look = await ctx.a.folderTasks.look(folder.folder, { exact: fields.uncommitted === true });
      const no = folderLookRefusal(look, { flow: fields.flow, name: folder.name });
      if (no !== null) return { refusal: `${no}. Nothing was made` };
      const stays = fields.uncommitted === true ? folderWorkRefusal(look) : null;
      if (stays !== null) return { refusal: `${stays}. Nothing was made` };
      const cost = costOf(fields, folder.folder, ctx);
      if (cost.refusal) return cost;
      const forGoal = await goalNamed(goal, ctx);
      if (forGoal?.refusal) return forGoal;
      const lines = [
        line(`Title: ${fields.title}`, html`Title: <b>${fields.title}</b>`),
        line(fields.body === undefined ? "No text" : `Text: as below, ${bytes(fields.body)} bytes, as you wrote it${again === null ? "" : ", with what was tried before"}`),
        ...(again === null ? [] : [line(again.said)]),
        // The third time a forge's task may be opened alone. One of a folder is a run and nothing else, so what is left to choose is said here.
        ...(again !== null && again.tried.length >= ASKED_FIRST ? [line(`It came back ${timesText(again.tried)}, and a folder has no issue to open alone: this lets pi look for the cause, and Cancel makes nothing`)] : []),
        ...(came.line === null ? [] : [line(came.line)]),
        line(`Kept in pi-dispatch, as the next number of ${fields.project}. No forge is asked anything`),
        line(`${look.error ? "No machine that has the folder answered just now: it waits for one" : `${look.host} takes it`} within ${FOLDER_TASK_ASK_MS / 60_000} minutes, or nothing starts`),
        ...goalLines(forGoal),
        runLines(fields, ctx),
        line(COPY(fields.uncommitted)),
        ...(fields.uncommitted === true ? workLines(look) : []),
        pauseLine(fields.pauseHours ?? null),
        // Issue #1698: what the form showed as nearly the same and open.
        ...(await nearlySameLines(shown, projects?.find((p) => p?.id === fields.project), ctx)).map((text) => line(text)),
        line("What it changed waits in In review until a person applies it to the folder, or drops it"),
        ...(from === null ? [] : [line(from.said)]),
      ];
      return { ...said({ summary: `Make a task of ${fields.project} on the folder ${folder.name}, and start pi on it`, lines }), target: fields.project, payload: { fields: { ...fields, ...(fields.uncommitted === true && { work: look.work.digest }) }, ...(goal !== undefined && { goal }), ...(from?.from && { todo: from.from }), ...(again !== null && { back: again.tried }) }, reserve: cost.reserve, holds: [{ data: { ...fields.options, kind: "local", folder: folder.folder, flow: fields.flow }, reserve: cost.reserve }], ...(fields.body !== undefined && { diff: textHtml(fields.body) }) };
    }),
    async apply(entry, ctx) {
      const out = await ctx.a.folderTasks.add({ ...entry.payload.fields, by: byOf(ctx) });
      if (out?.unreadable) return { invalid: LOST, partial: true };
      if (out.outcome === "same") return { invalid: `this same task was made a moment ago, as ${localShort(out.item)}` };
      if (out.outcome === "full") return { invalid: `${FOLDER_TASKS_OPEN_MAX} tasks are open already: apply or drop some first. Nothing was made` };
      if (out.outcome === "project-full") return { invalid: `${FOLDER_TASKS_PROJECT_MAX} tasks of ${entry.payload.fields.project} are open already: apply or drop some first. Nothing was made` };
      // The task stands by itself: a goal that could not be kept is said, and never takes it back.
      const kept = entry.payload.goal === undefined ? true : await giveGoal(out.item, entry.payload.goal, ctx);
      // What it came from is kept a year, so the next time says that it came back before.
      const noted = entry.payload.back === undefined ? "ok" : await Promise.resolve().then(() => ctx.a.sameTasks.noteCameBack(out.item, entry.payload.back)).catch(() => null);
      const told = entry.payload.todo === undefined ? "ok" : await Promise.resolve().then(() => ctx.a.todoTasks.note(entry.payload.todo, { how: "made", item: out.item })).catch(() => null);
      const notes = [kept ? null : "its goal could not be kept: give it one on its own page", noted === "ok" ? null : "that it came back could not be kept, so the next time it is not counted", told === "ok" ? null : "the To do it comes from could not be told, so it does not name this task"].filter((note) => note !== null);
      return { ok: true, folderTask: out.item, ...(notes.length > 0 && { note: notes.join("; ") }) };
    },
  },
  {
    name: "folder-task-again",
    kind: "folder-task-again",
    paid: true,
    bulk: false,
    movesTask: true,
    needs: NEEDS,
    preview: planned(async (body, ctx) => {
      const { task, look, fields } = await planAgain(body, ctx.a.folderTasks);
      const cost = costOf(task, task.folder, ctx);
      if (cost.refusal) return cost;
      const lines = [
        line(fields.note === null ? "Nothing more is said to pi than the task" : `pi gets what you say below, ${bytes(fields.note)} bytes`),
        line(`${COPY(fields.uncommitted)}${fields.on === "change" ? ". It goes on from what the last run changed, put on top" : ""}`),
        ...(look === null ? [] : workLines(look)),
        line(task.change === null ? "What it changes waits for you, as before" : "What the last run changed stays kept until this one has something in its place"),
        pauseLine(fields.pauseHours === undefined ? task.pauseHours ?? null : fields.pauseHours),
        runLines(task, ctx),
      ];
      return { ...said({ summary: `Run ${localShort(task.item)} again`, lines }), target: task.item, payload: { item: task.item, n: task.run.n, fields }, reserve: cost.reserve, holds: [{ data: { ...task.options, kind: "local", folder: task.folder, flow: task.flow }, reserve: cost.reserve }], ...(fields.note !== null && { diff: textHtml(fields.note) }) };
    }),
    async apply(entry, ctx) {
      const { item, n, fields } = entry.payload;
      const out = await ctx.a.folderTasks.again(item, n, { ...fields, by: byOf(ctx) });
      if (out.unreadable) return { invalid: LOST, partial: true };
      return out.task === null ? { invalid: MOVED } : { ok: true, folderTask: item };
    },
  },
  {
    name: "folder-task-apply",
    kind: "folder-task-apply",
    paid: false,
    bulk: false,
    movesTask: true,
    needs: NEEDS,
    preview: planned(async (body, ctx) => {
      const { task, change, fields } = await planApply(body, ctx.a.folderTasks);
      const files = (change.files ?? []).slice(0, LISTED);
      const more = task.change.files - files.length;
      const HOW = { added: "new", changed: "changed", deleted: "deleted", mode: "only whether it may be run" };
      const lines = [
        ...(task.change.partial ? [line("Its run did not finish, so this is what it had changed by then")] : []),
        ...files.map((f) => line(`${f.path}: ${HOW[f.how]}${f.lines.length === 0 ? "" : `, ${f.added} in and ${f.removed} out`}`, html`<span class="code">${f.path}</span>: ${HOW[f.how]}${f.lines.length === 0 ? null : `, ${f.added} in and ${f.removed} out`}`)),
        ...(more > 0 ? [line(`and ${more} more, on the task's page`)] : []),
        ...openLines(change.files),
        line(`${task.change.host} writes them in the folder. Nothing of them is run, and nothing is committed`),
        line("All of them or none: where the folder changed in one of them by then, nothing is written and the change stays kept"),
        ...backLines(change.keeps, task.change.host),
      ];
      return { ...said({ summary: `Apply ${localShort(task.item)} to the folder: ${plural(task.change.files, "file")}`, lines }), target: task.item, payload: { item: task.item, fields, keeps: change.keeps.files } };
    }),
    async apply(entry, ctx) {
      const { item, fields } = entry.payload;
      const out = await ctx.a.folderTasks.apply(item, { ...fields, by: byOf(ctx) });
      if (out.unreadable) return { invalid: LOST, partial: true };
      return out.task === null ? { invalid: MOVED } : { ok: true, folderTask: item };
    },
  },
  {
    name: "folder-task-put-back",
    kind: "folder-task-put-back",
    paid: false,
    bulk: false,
    movesTask: true,
    needs: NEEDS,
    preview: planned(async (body, ctx) => {
      const { task, kept, fields } = await planPutBack(body, ctx.a.folderTasks);
      // What stays comes first: it is the one thing of it that does not go back. Then what their last commit has, which may be newer than the Apply.
      const rank = (f) => (f.stays ? 0 : f.committed ? 1 : 2);
      const files = [...kept.files].sort((a, b) => rank(a) - rank(b)).slice(0, LISTED);
      const more = kept.files.length - files.length;
      const HOW = { added: "taken away, the Apply added it", changed: "as it was", deleted: "there again", mode: "as it was, only whether it may be run" };
      const rest = task.change.files - kept.files.length;
      const lines = [
        ...files.map((f) => { const how = f.stays ? "stays, you went on in it since" : f.committed ? `${HOW[f.how]}. What it holds now is as your last commit has it, so git keeps that` : HOW[f.how]; return line(`${f.path}: ${how}`, html`<span class="code">${f.path}</span>: ${how}`); }),
        ...(more > 0 ? [line(`and ${more} more`)] : []),
        ...(rest > 0 ? [line(`The other ${plural(rest, "file")} of the Apply ${rest === 1 ? "stays" : "stay"} as pi made ${rest === 1 ? "it" : "them"}: ${rest === 1 ? "it was" : "they were"} committed, so git has what ${rest === 1 ? "it" : "they"} held`)] : []),
        ...openLines(kept.files),
        line(`${task.change.host} writes them, with the times they had. What pi made of these files is gone then, and nothing is committed`),
        line(`All of them or none: where ${kept.files.some((f) => f.committed) ? "another" : "one"} of them changed since the Apply, nothing is written and your files stay kept`),
      ];
      return { ...said({ summary: `Make the folder what it was before ${localShort(task.item)} was applied: ${plural(kept.files.filter((f) => !f.stays).length, "file")}`, lines }), target: task.item, payload: { item: task.item, fields } };
    }),
    async apply(entry, ctx) {
      const { item, fields } = entry.payload;
      const out = await ctx.a.folderTasks.putBack(item, { ...fields, by: byOf(ctx) });
      if (out.unreadable) return { invalid: LOST, partial: true };
      return out.task === null ? { invalid: MOVED } : { ok: true, folderTask: item };
    },
  },
  {
    name: "folder-task-drop",
    kind: "folder-task-drop",
    paid: false,
    bulk: false,
    forgetsQuestions: true,
    movesTask: true,
    needs: NEEDS,
    preview: planned(async (body, ctx) => {
      const { task } = await planDrop(body, ctx.a.folderTasks);
      const asks = folderTaskAsks(task);
      // Its question was answered and no run was made with that yet, as where its machine is away: a person may drop it, told that the answer goes too.
      const answered = asks !== null && task.run.state === "ended" && (await ctx.a.rm.planQuestionWithdraw({ url: ctx.a.paths?.valkeyUrl, logsDir: ctx.a.paths?.logsDir, now: ctx.now, ...asks })).plan?.answered === true;
      const lines = [
        line(task.change === null ? "It has no change that waits" : `What pi changed, ${plural(task.change.files, "file")}, is thrown away on ${task.change.host}: it cannot be brought back`),
        ...staysLines(task),
        ...(answered ? [line("What pi asked was answered, and no run has begun with that yet: the answer is thrown away with it, and pi goes on with nothing")] : asks === null ? [] : [line("What pi asked is withdrawn with it: nobody can answer it any more, and a sandbox that waits for the answer is closed")]),
        line("The task stays to be read, with its runs and what they cost"),
      ];
      return { ...said({ summary: `Drop ${localShort(task.item)}`, lines }), target: task.item, payload: { item: task.item, n: task.run.n, ...(asks !== null && { asks, waits: task.run.state !== "ended", ...(answered && { answered }) }) } };
    }),
    async apply(entry, ctx) {
      const { asks, waits, answered, n } = entry.payload;
      const withdraw = (open) => ctx.a.rm.withdrawQuestion({ kind: "question-withdraw", open, ...asks }, { url: ctx.a.paths?.valkeyUrl, by: byOf(ctx), now: ctx.now });
      // Its question goes first, and only one nobody answered: who comes first is the question's own to say, so a task is never dropped
      // under a run an answer woke, nor an answer thrown away that somebody was told pi goes on with. One that is over by itself holds nothing
      // up, unless its run is still there, which may then be at work.
      if (asks && !answered) {
        const gone = await withdraw(true);
        if (gone.partial || gone.unreachable) return gone;
        if (gone.ok !== true && (waits || !["question-closed", "question-missing"].includes(gone.refused))) return { invalid: ANSWERED };
      }
      const out = await ctx.a.folderTasks.drop(entry.payload.item, { n, question: asks ?? null, by: byOf(ctx) });
      if (out.unreadable) return { invalid: LOST, partial: true };
      if (out.task === null) return { invalid: MOVED };
      // An answer they were told goes too: the task first, which only a run made since holds up, and no run is made of one that is over. Its
      // worker withdraws the question by itself as well (`makeFolderQuestionPolicy`): this only spares everybody the wait.
      if (answered) await withdraw(false);
      return { ok: true, folderTask: entry.payload.item };
    },
  },
];

/** Their write rules; `paidLabel` is the table's own, so a paid confirm names its cost as every other one does. */
export const folderTaskWriteRules = (paidLabel) => ({
  "folder-task-create": {
    fields: ["project", "folder", "title", "body", "doneWhen", "pictures", "same", "back", "todo", "flow", "model", "maxTurns", "image", "uncommitted", "pauseHours", "goal"],
    danger: false,
    undo: () => "Cancel its run on its task, or drop the task. The folder is not changed by it.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Create task", out.reserve),
    done: (out) => `Made a task of ${out.target}; its machine starts pi on it`,
  },
  "folder-task-again": {
    fields: ["item", "n", "on", "note", "uncommitted", "pauseHours"],
    danger: false,
    undo: () => "Cancel its run on its task. The folder is not changed by it.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Run it again", out.reserve),
    done: (out) => `${localShort(out.target)} runs again`,
  },
  "folder-task-apply": {
    fields: ["item"],
    danger: false,
    undo: (out) => (out.payload?.keeps > 0
      ? { bar: `Put them back, on the task's page, for ${KEPT_DAYS} days`, after: `Put them back, on this page, for ${KEPT_DAYS} days once it is applied.`, elsewhere: true }
      : "Nothing is committed, so git in the folder shows what changed, and puts back what it had."),
    inverse: () => null,
    confirmLabel: () => "Apply to the folder",
    done: (out) => `Asked its machine to apply ${localShort(out.target)} to the folder`,
  },
  "folder-task-put-back": {
    fields: ["item"],
    danger: false,
    undo: () => "It is done once, and what pi made of these files is gone. Make the task again to have it done again.",
    inverse: () => null,
    confirmLabel: () => "Put them back",
    done: (out) => `Asked its machine to put back what ${localShort(out.target)} wrote over`,
  },
  "folder-task-drop": {
    fields: ["item"],
    danger: true,
    undo: () => "What pi changed is gone. Make the task again to have it done again.",
    inverse: () => null,
    confirmLabel: () => "Drop it",
    done: (out) => `Dropped ${localShort(out.target)}`,
  },
});
