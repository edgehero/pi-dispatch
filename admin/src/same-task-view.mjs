/**
 * Looks like one you have, as the console finds it (issue #1698, `DES-SAME-TASK`): the tasks of a project that look like the one a person is writing.
 *
 * TWO LOOKS. The first reads the titles pi-dispatch keeps itself and what it knows of each (`work:titles:*`, the lane facts, a folder's own tasks), which is
 * one look at Valkey, so it is there at once. The second asks the forges too, through a machine that holds the credential (`same-task-asks.mjs`), and is
 * never waited for longer than `SAME_ASK_MS`. Where both know a task the forge's word holds, and what pi-dispatch knows of its run stands beside it.
 *
 * The person's words stay here. What goes to a machine is loose words of them, with anything that looks like a key taken out first.
 */
import { CAUSE_FIRST, makeCameBack, timesText, triedOf, triedWith, withCameBack } from "@edgehero/pi-dispatch/came-back";
import { publishRedactor, secretValuesIn } from "@edgehero/pi-dispatch/doctor-results";
import { folderTaskFacts } from "@edgehero/pi-dispatch/folder-tasks";
import { commentAutomationOf } from "@edgehero/pi-dispatch/new-task";
import { makeFieldsOf, newItemRef } from "@edgehero/pi-dispatch/roadmap-asks";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { SAME_TASKS_SHOWN, commonWordsOf, oneName, sameTasksOf, sameTitle, saysEnough, standsOf, taskSaid } from "@edgehero/pi-dispatch/same-task";
import { SAME_FORGES, SAME_NOT_MAX, SAME_REPOS_MAX, makeSameAsks } from "@edgehero/pi-dispatch/same-task-asks";
import { redactAsRead } from "@edgehero/pi-dispatch/task-draft";
import { TASK_PICTURES_MAX } from "@edgehero/pi-dispatch/task-pictures";
import { dayText } from "./console/when.mjs";
import { automationName } from "./new-task-view.mjs";
import { escapeInterpreted } from "./panel.mjs";
import { shortRef } from "./words.mjs";
import { WORK_FORGE_ITEM_RE, readTitlesIn, repositoryOfItem, workFactsKey } from "@edgehero/pi-dispatch/work-record";

/** The most of a person's text that is read, which is what an issue may hold. */
export const SAME_TEXT_MAX = 16_384;
/** How long what runs now is waited for: a page says "open" without it. */
const LANES_MS = 1_500;
const REF_RE = /^(?:(?:github|gitlab|forgejo|azure):[^\s#!]{1,200}|local:[a-z0-9-]{1,64})#[1-9][0-9]{0,9}$/i;
const FIELDS = Object.freeze(["project", "repository", "title", "body", "not", "forge", "short", "back", "used", "goal", "use"]);

/**
 * A page's question rebuilt from its closed fields, or `{ refusal }`. With `back`, one that was fixed and came back, it asks what was tried and nothing else, and
 * `used` whether the person chose to take that along (`cameBack`). `goal` is a task of a goal's form, whose forge is asked for its own repository alone, and
 * `use` the issue of that one that takes its place.
 */
export function sameQuestionOf(body) {
  const bad = (what) => ({ refusal: `${what}. Nothing was looked for` });
  if (body === null || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((k) => !FIELDS.includes(k))) return bad("this takes a project, a repository, a title, a body, not, forge and short");
  const { project, repository, title = "", body: text = "", not = [], forge = false, short = false, back, used = false, goal = false, use } = body;
  if (typeof project !== "string" || (repository !== undefined && typeof repository !== "string")) return bad("name the project the task is for");
  if (typeof title !== "string" || typeof text !== "string" || typeof forge !== "boolean" || typeof short !== "boolean") return bad("title and body are text, and forge and short are true or false");
  if (!Array.isArray(not) || not.length > SAME_NOT_MAX || !not.every((ref) => typeof ref === "string" && REF_RE.test(ref))) return bad(`not names at most ${SAME_NOT_MAX} tasks`);
  if (typeof goal !== "boolean" || (goal && repository === undefined) || (use !== undefined && (!goal || back !== undefined || typeof use !== "string" || !REF_RE.test(use)))) return bad("a task of a goal names its repository, and use one task of it");
  const one = back === undefined ? null : triedOf(back);
  if (typeof used !== "boolean" || (back !== undefined && one === null)) return bad("back names one task that was fixed, by its reference and its title, and used is true or false");
  return { project, repository, title: title.slice(0, 1_024), body: text.slice(0, SAME_TEXT_MAX), not, forge, short, ...(one !== null && { back: one, used }), ...(goal && { goal }), ...(use !== undefined && { use }) };
}

/** A task pi-dispatch keeps itself, as it stands: applied to its folder, ended another way, or open. */
const folderStands = (task) => { const { closed } = folderTaskFacts(task); return closed === null ? { state: "open" } : { state: closed.how === "applied" ? "applied" : "closed", at: closed.at }; };

const factsOf = (raw) => { try { const f = JSON.parse(raw); return f !== null && typeof f === "object" ? f : null; } catch { return null; } };
const within = (work, ms) => { let timer; return Promise.race([Promise.resolve(work).catch(() => null), new Promise((resolve) => { timer = setTimeout(resolve, ms, null); })]).finally(() => clearTimeout(timer)); };

/**
 * `redis` the console's held client, `folderTasks` the tasks on folders (`rows()`), `envOf()` what the redactor knows this deployment's secrets by.
 */
export function makeSameTaskService({ redis, folderTasks, envOf = () => ({}), asks = makeSameAsks({ redis }), prefix = undefined }) {
  const at = prefix === undefined ? [] : [prefix];
  const known = async (items) => { const raws = items.length === 0 ? [] : await redis.mget(...items.map((item) => workFactsKey(item, ...at))); return items.map((_, i) => (typeof raws?.[i] === "string" ? factsOf(raws[i]) : null)); };
  const redactor = () => publishRedactor(secretValuesIn(envOf() ?? {}));
  const backs = makeCameBack({ redis, ...(prefix !== undefined && { prefix }), redact: (text) => redactor()(text) });
  /** Every title this deployment keeps of a project's repositories and folders: `[{ ref, title, item, facts }]`. */
  async function own(project) {
    const redact = redactor();
    const members = (Array.isArray(project?.members) ? project.members : []).filter((m) => memberRepo(m) !== null);
    const byName = new Map(members.map((m) => [m.toLowerCase(), m]));
    // A work item of Azure DevOps belongs to its project, and one that pi-dispatch opened is kept under that name. Here it has the name of a repository of it, as every other one, and stands once.
    const projects = new Map(members.map((m) => [repositoryOfItem(newItemRef(m, 1).toLowerCase()), m.toLowerCase()]).filter(([name]) => !byName.has(name)).reverse());
    const read = (await readTitlesIn(redis, [...members, ...projects.keys()], { ...(prefix !== undefined && { prefix }), redact })).map((t) => { const at = projects.get(repositoryOfItem(t.item)); return { ...t, keptAs: t.item, item: at === undefined ? t.item : `${at}${t.item.slice(repositoryOfItem(t.item).length)}` }; });
    const all = projects.size === 0 ? read : read.filter((t, i) => read.findIndex((one) => oneName(one.item) === oneName(t.item)) === i);
    const titles = all.filter(({ item }) => WORK_FORGE_ITEM_RE.test(item) && !item.includes("!"));
    const facts = await known(titles.map(({ keptAs }) => keptAs));
    // What its pull request was called, where that is kept too: what was changed, in one line.
    const changes = new Map(all.map(({ item, title }) => [item, title]));
    const changeOf = (item, n) => (Number.isSafeInteger(n) ? ["#", "!"].map((mark) => changes.get(`${repositoryOfItem(item)}${mark}${n}`)).find((title) => title !== undefined) ?? null : null);
    const kept = typeof folderTasks?.rows === "function" ? (await folderTasks.rows()).filter(({ task }) => task !== null && task.project === project.id) : [];
    return [
      ...titles.map(({ item, title }, i) => ({ ref: `${byName.get(repositoryOfItem(item)) ?? repositoryOfItem(item)}${item.slice(repositoryOfItem(item).length)}`, item, title, facts: facts[i], change: changeOf(item, facts[i]?.pr?.number) })).filter(({ facts: f }) => f?.type !== "pull_request"),
      ...kept.map(({ item, task }) => ({ ref: item, item, title: task.title, facts: { folder: folderStands(task) } })),
    ];
  }
  const rowOf = ({ ref, item, title, facts, change = null }) => { const stands = standsOf(facts); return { ref, item, title, ...stands, ...(stands.pr !== undefined && change !== null && { change }), known: true }; };
  return {
    /**
     * The tasks that look the same: `{ rows, unread, azure, left }`, the closest first, each `{ ref, title, state, at?, pr?, change?, by?, why?, both, known?, lane? }`. `unread` the
     * repositories a forge did not answer for, each with why, `azure` whether the project has one of Azure DevOps, whose search is not asked, and `left` how many are past the most that are asked. Null where too
     * little was written to look for anything. `lanes()` each task's lane by its name, as the board has it (`{ [item]: lane }`), or null. Throws where Valkey
     * did not answer. For a task of a goal (`goal`) the forge is asked for its own repository alone: up to eight of them stand on one form.
     */
    async look({ project, repository, title, body, not = [], forge = false, goal = false, signal = null, lanes = async () => null }) {
      const redact = redactor();
      const clean = (text) => redactAsRead(text, redact).replace(/\[redacted[^\]]*\]/gi, " ");
      const words = { title: clean(title), body: clean(body) };
      const tasks = (await own(project)).map(rowOf);
      const common = commonWordsOf(tasks.map((t) => t.title));
      const said = taskSaid(words, common);
      // One that says word for word what is written is the same whatever its words are, also where each of them is too common to look for.
      const away = new Set(not.map((ref) => ref.toLowerCase()));
      const twins = tasks.filter((t) => !away.has(t.item) && sameTitle(words, t.title)).map((t) => ({ ...t, both: { files: [], words: [], title: true, score: 100 } }));
      const standing = (rows, laned) => rows.slice(0, SAME_TASKS_SHOWN).map((t) => ({ ...t, ...(t.state === "open" && laned?.[t.item] !== undefined && { lane: laned[t.item] }) }));
      if (!saysEnough(said)) return twins.length === 0 ? null : { rows: standing(twins, forge ? await within(lanes(), LANES_MS) : null), unread: [], azure: false, left: 0 };
      const mine = [...twins, ...sameTasksOf(said, tasks, { common, not }).filter((t) => !twins.some((twin) => twin.ref === t.ref))].slice(0, SAME_TASKS_SHOWN);
      // The chosen repository first: past the most that are asked, it is the others that are left out.
      const members = (Array.isArray(project.members) ? project.members : []).filter((m) => memberRepo(m) !== null && (!goal || m === repository)).sort((a, b) => Number(b === repository) - Number(a === repository));
      const azure = members.some((m) => !SAME_FORGES.includes(memberRepo(m).kind));
      const searched = members.filter((m) => SAME_FORGES.includes(memberRepo(m).kind));
      const left = Math.max(0, searched.length - SAME_REPOS_MAX);
      if (!forge) return { rows: mine, unread: [], azure, left };
      const [got, laned] = await Promise.all([
        asks.ask({ project: project.id, members: searched.slice(0, SAME_REPOS_MAX), said, common, not, signal }),
        within(lanes(), LANES_MS),
      ]);
      const here = new Map(tasks.map((t) => [t.item, t]));
      const found = got.found.map((f) => ({ ...f, item: f.ref.toLowerCase(), ...(here.has(f.ref.toLowerCase()) && { known: true }) }))
        .map((f) => ({ ...f, both: twins.find((t) => t.item === f.item)?.both ?? f.both }));
      const seen = new Set(found.map((f) => f.item));
      const rows = [...found, ...mine.filter((t) => !seen.has(t.item))].sort((a, b) => b.both.score - a.both.score || Number(b.state === "open") - Number(a.state === "open") || (b.at ?? 0) - (a.at ?? 0));
      return { rows: standing(rows, laned), unread: got.unread, azure, left };
    },
    /** What is known here of the tasks a form names, by the names they are kept under (`item`): `[{ ref, title, state }]`, in their order, without one that is not kept. For a preview, which says so. */
    async named(project, items) {
      const wanted = items.map((item) => item.toLowerCase());
      const rows = (await own(project)).filter((t) => wanted.includes(t.item)).map(rowOf);
      return wanted.flatMap((item) => rows.find((t) => t.item === item) ?? []);
    },
    /**
     * It came back: what was tried, oldest first, once `one` is back too: `{ tried }`, what `one` came from itself before it (`came-back.mjs`). `one` is what a page or
     * a form names, and only its last: the ones before it are read here, never taken from a browser. Null for one of no repository or folder of the project,
     * and `{ error }` where Valkey did not answer.
     */
    async cameBack(project, one) {
      const last = triedOf(one, redactor());
      const at = last === null ? null : memberIssueOf(last.ref, project) ?? localTaskOf(last.ref, project);
      if (at === null) return null;
      const [earlier, other] = [await backs.of(at.item), at.ref.toLowerCase() === at.item ? null : await backs.of(at.ref.toLowerCase())];
      return earlier.error ? { error: earlier.error } : { tried: triedWith(earlier.tried.length === 0 && other?.tried?.length > 0 ? other.tried : earlier.tried, { ...last, ref: at.ref }) };
    },
    /** `item`, a task that was made just now, came back from `tried`: "ok" or `{ error }`. A worker keeps it for one it opens on a forge. */
    noteCameBack: (item, tried) => backs.note(item, tried),
  };
}

// ---- in a preview ----------------------------------------------------------------------------------------------------------------

/** The most open tasks Create task's preview names as nearly the same. */
export const SAME_NAMED_MAX = 3;
export const NEARLY_SAME = "Nearly the same and open: ";
const ISSUE_RE = /^(.{3,250})#([1-9][0-9]{0,9})$/;
/**
 * An issue a form names, as `{ member, ref, item }` in the project's own spelling, or null for one of no repository of it. `ref` is how its forge finds it: a
 * work item of Azure DevOps is its project's, where pi-dispatch keeps it (`item`) by the repository it was made for.
 */
export function memberIssueOf(ref, project) {
  const m = ISSUE_RE.exec(typeof ref === "string" ? ref : "");
  const member = m === null ? undefined : (Array.isArray(project?.members) ? project.members : []).find((x) => memberRepo(x) !== null && x.toLowerCase() === m[1].toLowerCase());
  return member === undefined ? null : { member, ref: newItemRef(member, Number(m[2])), item: `${member}#${m[2]}`.toLowerCase() };
}

/** The same of a task a folder of the project has. */
const localTaskOf = (ref, project) => (typeof ref === "string" && REF_RE.test(ref) && ref.startsWith(`local:${project?.id}#`) ? { ref, item: ref } : null);

/**
 * The line of Create task's preview that names what is nearly the same and open, `[]` for none. `refs` what the form says it showed: one of no repository or
 * folder of the project is left out, and one that is not known here, since only its forge named it, stands by its reference alone.
 */
export async function nearlySameLines(refs, project, ctx) {
  const named = (Array.isArray(refs) ? refs.slice(0, SAME_NOT_MAX) : []).map((ref) => memberIssueOf(ref, project) ?? localTaskOf(ref, project)).filter((at) => at !== null).slice(0, SAME_NAMED_MAX);
  if (named.length === 0) return [];
  const known = await Promise.resolve().then(() => ctx.a.sameTasks?.named?.(project, named.map((at) => at.item)) ?? []).catch(() => []);
  const open = named.map((at) => ({ ...at, known: known.find((t) => t.item === at.item) ?? null })).filter(({ known: k }) => k === null || k.state === "open" || k.state === null);
  return open.length === 0 ? [] : [`${NEARLY_SAME}${open.map(({ ref, known: k }) => `${shortRef(ref)}${k === null ? "" : `, ${escapeInterpreted(k.title)}`}`).join("; ")}`];
}

/**
 * The open tasks that look the same as what is being made with no form that showed them (issue #1835): what the Assistant drafts, and a task made on the board. By the
 * titles pi-dispatch keeps alone, so a preview waits for no forge, `[]` where nothing does or that could not be read. `tasks` is `[{ title, body, member }]`.
 */
export async function nearlySameRefs(tasks, project, ctx) {
  if (typeof ctx.a.sameTasks?.look !== "function") return [];
  const looks = await Promise.all(tasks.map(({ title, body, member }) => Promise.resolve().then(() => ctx.a.sameTasks.look({ project, repository: member, title, body: body ?? "" })).catch(() => null)));
  return [...new Set(looks.flatMap((got) => (got?.rows ?? []).filter((t) => t.state === "open").map((t) => t.ref)))].slice(0, SAME_NAMED_MAX);
}

/** "Came back twice since 3 Oct", the day where it is known. */
export const cameBackSaid = (tried, now) => `Came back ${timesText(tried)}${tried[0].at === null ? "" : ` since ${dayText(tried[0].at, now)}`}`;

/**
 * A task that was fixed and came back, which the new one is: `{ tried, body, said }`, `body` the new task's text with what was tried in it and `said` the preview's line,
 * null where the form says nothing of one, or a refusal, `{ refusal, status? }`. A browser names the last one alone; what it came from itself is read here. Shared by a
 * task on a forge, one on a folder, whose `member` is null, and one of a goal.
 */
export async function cameBackFor(back, { title, body, member, project }, ctx) {
  if (back === undefined) return null;
  const got = typeof ctx.a.sameTasks?.cameBack === "function" ? await ctx.a.sameTasks.cameBack(project, back) : { error: "unavailable" };
  if (got === null) return { refusal: "the task that came back is of no repository or folder of this project: make this one without it, or pick it again. Nothing was made" };
  if (got.error) return { refusal: "the deployment's Valkey did not answer, so what was tried before is not known. Nothing was made", status: 503, state: "valkey" };
  const { tried } = got;
  const held = makeFieldsOf({ title, body: withCameBack(body, tried, member), member });
  if (held.refusal) return { refusal: `${held.refusal.replace(/^body /, "your text with what was tried ")}. Nothing was made` };
  return { tried, body: held.body, said: `${cameBackSaid(tried, ctx.now?.() ?? Date.now())}: ${tried.map((t) => shortRef(t.ref)).join(", ")} ${tried.length === 1 ? "goes" : "go"} along as ${tried.length === 1 ? "a link" : "links"}, and pi ${tried.length < CAUSE_FIRST ? "reads first what was changed then" : "looks for the cause first"}` };
}

/**
 * An issue that takes the place of a task of a goal: `{ ref, title }`, `title` null where it is not known here, or a refusal, `{ refusal, status? }`. `task` is the
 * goal's own (`{ n, member, title, text, pictures? }`), whose words go on that issue as a comment, and `entries` the triggers file's.
 */
export async function usedIssue(use, { task, project, entries }, ctx) {
  const at = memberIssueOf(use, project);
  if (at === null || at.member !== task.member) return { refusal: `the issue for task ${task.n} is not one of ${memberRepo(task.member).repo}: make it new, or pick one of that repository. Nothing was made` };
  // As with Add this to it: with a person's own token as pi-dispatch's credential the forge says the comment is theirs, and the phrase would then start a run.
  const heard = commentAutomationOf(entries, task.member);
  if (heard?.phrase && `${task.title}\n${task.text}`.includes(heard.phrase)) return { refusal: `the words of task ${task.n} hold ${heard.phrase}, which starts ${automationName(heard)} wherever it is written in a comment: leave it out. Nothing was made` };
  const [found, there] = await Promise.all([
    Promise.resolve().then(() => ctx.a.sameTasks?.named?.(project, [at.item]) ?? []).catch(() => null),
    task.pictures === undefined ? { pictures: [] } : ctx.a.taskPictures?.listOf?.(at.item) ?? { error: "unavailable" },
  ]);
  if (found === null || there.error) return { refusal: "the deployment's Valkey did not answer, so nothing was made: try again", status: 503, state: "valkey" };
  if (there.newer) return { refusal: `the pictures of ${shortRef(at.ref)} were kept by a later release: add these from a console of that release. Nothing was made` };
  if (there.pictures.length + (task.pictures?.length ?? 0) > TASK_PICTURES_MAX) return { refusal: `${shortRef(at.ref)} has ${there.pictures.length === 1 ? "1 picture" : `${there.pictures.length} pictures`} already, and a task takes ${TASK_PICTURES_MAX}: take some of task ${task.n} away. Nothing was made` };
  const known = found[0] ?? null;
  if (known !== null && known.state !== "open" && known.state !== null) return { refusal: `${shortRef(at.ref)} is closed since, so it cannot take the place of task ${task.n}: make it new. Nothing was made` };
  return { ref: at.ref, title: known?.title ?? null };
}
