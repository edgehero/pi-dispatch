/**
 * A task with no forge (issue #1358, `REQ-FOLDER-TASK`, `DES-FOLDER-TASK`, `INT-FOLDER-TASKS`): a project whose members are folders
 * has no issue to hold a task, so pi-dispatch holds it. This is the task itself: what a person wrote, which run of it is on its
 * way, and the change that run made, until a person applies it to the folder or drops it. The console and the worker read this
 * one module; the runs it had and what they cost are the work record's, as any task's are.
 *
 *   tasks:folder                 HASH    `local:ops#15` to the task, JSON (`folderTaskOf`), every write one compare and set
 *   tasks:folder:n               HASH    a project to the last number it gave out, which only ever grows
 *   tasks:folder:same:<digest>   STRING  the task that holds the same words on the same folder
 *
 * THE NUMBER IS GIVEN IN THE SCRIPT THAT KEEPS THE TASK, so two people who press at once get two, and a number is never given
 * twice, whatever was closed or removed since.
 *
 * EVERY STEP IS ONE COMPARE AND SET on the bytes that were read. That is what makes one Create one task, one Run again one run
 * and one Apply one change of the folder, across two tabs, two consoles and a host that comes back: the second finds the task
 * moved on. Putting back what an Apply wrote over goes the same way, on a task that is done. The clock is Valkey's.
 *
 * A QUESTION PI ASKS (issue #1474) is a question record like any other (question-record.mjs); the task names it (`question`) and holds no
 * word of it. While the task waits on one, nothing else is done with it but its Drop. The answer makes the next run, which names the
 * question too (`run.question`), so either record says what the other does not know yet (folder-task-taker.mjs).
 *
 * IT HOLDS PRIVATE TEXT: the person's words, the folder's path, what pi said of its work and the names of the files it changed.
 * An operator's page reads it whole. A viewer, an agent, a log line and `/api/state` get `folderTaskFacts`: closed words, numbers
 * and times.
 */
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { LOCAL_ITEM_RE, localItemOf, parseLocalItem } from "./local-item.mjs";
import { JOB_ID_RE, isFlowName } from "./new-task-job.mjs";
import { taskOptionsOf, taskWordsOf, valkeyClock } from "./new-task.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { isProjectId } from "./project-id.mjs";
import { makeFieldsOf, unseenIn } from "./roadmap-asks.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";
import { picturesDigestParts, taskPicturesOf } from "./task-pictures.mjs";

export { folderTaskJobId, folderTaskOfJob } from "./local-item.mjs";

export const FOLDER_TASKS_KEY = "tasks:folder";
export const folderTaskCountKey = (key = FOLDER_TASKS_KEY) => `${key}:n`;
export const folderTaskSameKey = (digest, key = FOLDER_TASKS_KEY) => `${key}:same:${digest}`;

/** How long a machine that has the folder is waited for, and how long one that took the task has to put its run in line. */
export const FOLDER_TASK_ASK_MS = 5 * 60_000;
/** How long the same words on the same folder are one task, while it is open. */
export const FOLDER_TASK_SAME_MS = 30 * 60_000;
/** The most tasks open at once, over the deployment and in one project. A closed one makes no one wait. */
export const FOLDER_TASKS_OPEN_MAX = 200;
export const FOLDER_TASKS_PROJECT_MAX = 50;
/** What pi may say of its work, and the files of a change its record names; the change itself names them all. */
export const FOLDER_SAID_BYTES = 4096;
export const FOLDER_FILES_LISTED = 100;
export const FOLDER_BLOCKED_LISTED = 20;
/** A person's words for another run. */
export const FOLDER_NOTE_BYTES = 4096;
/** The longest the sandbox of a run that asked waits for its answer, in whole hours; `run.pauseHours`' own range (triggers.mjs, whose module brings the whole trigger file with it). */
export const FOLDER_PAUSE_HOURS_MAX = 24;

/** The one machine that keeps what the task's run goes on from, or null for a run any machine with the folder may take. */
export const changeHostOf = (t) => (t.run.on === "change" ? t.change?.host ?? null : null);
/** A run of the task: `asked` until a machine that has the folder takes it, `queued` while its job waits or runs, `ended` after. */
export const FOLDER_RUN_STATES = Object.freeze(["asked", "queued", "ended"]);
/**
 * Why a run was never put in line, or is over with nobody to say how, a closed word each that the console says in its own words:
 *   no-host       no machine that has the folder took it in time
 *   run-roots     the folder is not one this host lets a run start in (PI_DISPATCH_RUN_ROOTS)
 *   allowance     the hour's starts are used (PI_DISPATCH_RUN_PER_HOUR)
 *   no-repo       the folder is no git repository, or has no commit
 *   no-skill      the folder's last commit has no such skill
 *   not-allowed   the skill does not let itself be started from here (`ai-trigger: allow`)
 *   settings      the run does not read: an option its host refuses
 *   login         no machine that has the folder keeps the login the run is held to (issue #1605)
 *   change        it goes on from a change, which one machine alone keeps, and that one did not take it in time
 *   change-login  and that one does not keep the login the run is held to
 *   gone          its job was taken out of the line, or never came in it
 */
export const FOLDER_TASK_WHY = Object.freeze(["no-host", "run-roots", "allowance", "no-repo", "no-skill", "not-allowed", "settings", "login", "change", "change-login", "gone"]);
/** The change of a run: `waiting` for a person, `asked` once one said Apply, `applying` while its host writes it, then `applied` or `dropped`. */
export const FOLDER_CHANGE_STATES = Object.freeze(["waiting", "asked", "applying", "applied", "dropped"]);
/** How long the host that has the folder is waited for once a person said Apply. After it nothing is written any more. */
export const FOLDER_APPLY_ASK_MS = 2 * 60_000;
/** How long a machine that began to write is waited for. After it a person may go on, and that machine puts the folder right once it is back. */
export const FOLDER_WRITING_MS = 15 * 60_000;
/** How long a person's own work that Apply wrote over is kept on the folder's machine (folder-kept.mjs). */
export const FOLDER_KEPT_MS = 7 * 24 * 60 * 60_000;
/**
 * What Apply kept: `kept` while a person may have it put back, `asked` once one said so, `putting` while its machine writes it, `back` once it
 * is, for good, and `gone` after its seven days, which no record says and every reader works out.
 */
/** The most sets of files left to a person that a task names, the newest. */
export const FOLDER_LEFT_MAX = 5;
/** How many of the kept files a record, a preview and a page name; past it they count. */
export const FOLDER_KEPT_NAMED = 12;
/** What is kept of a person's on their machine is said with its size from here on. */
export const FOLDER_SIZE_SAID_BYTES = 100 * 1024 ** 2;
export const FOLDER_KEPT_STATES = Object.freeze(["kept", "asked", "putting", "back", "gone"]);
/**
 * Why a change is never applied from here, per path (folder-change.mjs), and why an Apply left the folder as it was: a file that could
 * not be written, its host stopped in it, the folder moved on since the preview, a job works in the folder itself, the folder is not
 * there or not this project's any more, its machine lets no run start in it any more, what the person has there could not be kept first,
 * its host did not answer, or began and was not heard of again.
 */
export const FOLDER_BLOCKED_WHY = Object.freeze(["link", "git", "name", "special", "case", "too-large", "too-many"]);
export const FOLDER_UNDONE_WHY = Object.freeze(["write-failed", "host-stopped", "changed", "in-use", "folder-gone", "run-roots", "not-kept", "no-answer", "host-lost"]);
/** What a change did to a file. `mode`: only whether it may be run. */
export const FOLDER_FILE_HOW = Object.freeze(["added", "changed", "deleted", "mode"]);
export const FOLDER_CLOSED_HOW = Object.freeze(["applied", "dropped"]);

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const iso = (ms) => new Date(ms).toISOString();
const timeOf = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const hoursOk = (v) => Number.isSafeInteger(v) && v >= 1 && v <= FOLDER_PAUSE_HOURS_MAX;
/** A question a task or its run names, `{ id, generation }`, rebuilt, or null (issue #1474). On a task also `left`, the run whose change the one that asked left out (`changeSetAside`). */
const questionRefOf = (q) => (isObject(q) && DIGEST_RE.test(q.id ?? "") && Number.isSafeInteger(q.generation) && q.generation >= 1 ? { id: q.id, generation: q.generation, ...(Number.isSafeInteger(q.left) && q.left >= 1 && { left: q.left }) } : null);
const sameQuestion = (a, b) => a !== undefined && b !== undefined && a.id === b.id && a.generation === b.generation;
const bytes = (text) => Buffer.byteLength(text, "utf8");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REASON_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DIGEST_RE = /^[a-f0-9]{64}$/;
const KEPT_ID_RE = /^[a-f0-9]{16}$/;
const QUEUE_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/;
const OUTCOMES = Object.freeze(["completed", "policy", "failed"]);
/** A path as a record names one: relative, of one line, not longer than a page shows. */
const nameOf = (v) => (typeof v === "string" && v !== "" && bytes(v) <= 512 && !/\p{Cc}/u.test(v) ? v : null);

/** A folder member of projects.json, or null: an absolute path of one line. */
export const folderMember = (member) => (typeof member === "string" && isAbsolute(member) && member.length <= 4096 && !/\p{Cc}/u.test(member) ? member : null);

/**
 * What a person asks for, judged: `{ fields }` or `{ refusal }`. The words are a new task's (`taskWordsOf`), the skill is one the
 * folder has, and each option is the deployment's own unless given. `pauseHours` (issue #1474) is how long the sandbox waits for an
 * answer when pi asks something: 1 to 24, or nothing for not at all.
 */
export function folderTaskFields({ project, folder, title, body, doneWhen, flow, provider, model, maxTurns, image, uncommitted, pauseHours, by }) {
	const words = taskWordsOf({ title, body, doneWhen, member: null });
	if (words.refusal) return { refusal: words.refusal };
	if (!isFlowName(flow)) return { refusal: "pick the skill pi works with: a name of lowercase letters, digits, dash and underscore" };
	const chosen = taskOptionsOf({ provider, model, maxTurns, image }, { run: {} });
	if (chosen.refusal) return { refusal: chosen.refusal.replace("this automation names none", "there is no automation here that names one") };
	const pause = folderPauseOf(pauseHours);
	if (pause.refusal) return { refusal: pause.refusal };
	return { fields: { project, folder, by, title: words.title, ...(words.body !== null && { body: words.body }), flow, ...(Object.keys(chosen.options).length > 0 && { options: chosen.options }), ...(uncommitted === true && { uncommitted: true }), ...(pause.hours !== null && { pauseHours: pause.hours }) } };
}

/** How many hours a run's sandbox waits for an answer, as a person gave it: `{ hours }`, null for not at all, or `{ refusal }`. */
export function folderPauseOf(raw) {
	if (raw === undefined || raw === null || raw === "" || raw === 0 || raw === "0") return { hours: null };
	const hours = typeof raw === "string" && /^[0-9]{1,2}$/.test(raw) ? Number(raw) : raw;
	return hoursOk(hours) ? { hours } : { refusal: `the sandbox waits for an answer a whole number of hours, from 1 to ${FOLDER_PAUSE_HOURS_MAX}, or not at all` };
}

/** A person's words for another run, `{ note }` (null for none) or `{ refusal }`. What nobody sees in them is refused at the press, as in the task's own (issue #1242), and read as it is where it is `stored`. */
export function folderNoteOf(raw, { stored = false } = {}) {
	if (raw === undefined || raw === null) return { note: null };
	const text = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : null;
	if (text === null || bytes(text) > FOLDER_NOTE_BYTES || /\p{Cc}/u.test(text.replace(/[\n\t]/g, ""))) return { refusal: `what you tell pi must be text of at most 4 KiB (${FOLDER_NOTE_BYTES} bytes)` };
	const unseen = stored ? null : unseenIn("what you tell pi", text);
	if (unseen !== null) return { refusal: unseen };
	return { note: text === "" ? null : text };
}

// ---- the task, as it is stored -------------------------------------------------------------------------------------------------

const rowsOf = (list, max, row) => (Array.isArray(list) ? list.slice(0, max).map(row).filter((r) => r !== null) : []);

/** A run rebuilt from its closed fields, or null. */
function runOf(r) {
	if (!isObject(r) || !Number.isSafeInteger(r.n) || r.n < 1 || !FOLDER_RUN_STATES.includes(r.state) || !timeOf(r.at) || !TOKEN_NAME_RE.test(r.by ?? "")) return null;
	const note = folderNoteOf(r.note, { stored: true });
	return {
		n: r.n, state: r.state, at: r.at, by: r.by, on: r.on === "change" ? "change" : "folder",
		...(note.note && { note: note.note }),
		...(JOB_ID_RE.test(r.jobId ?? "") && { jobId: r.jobId }),
		...Object.fromEntries(["queuedAt", "endedAt"].filter((k) => timeOf(r[k])).map((k) => [k, r[k]])),
		...(OUTCOMES.includes(r.outcome) && { outcome: r.outcome }),
		...(REASON_RE.test(r.reason ?? "") && { reason: r.reason }),
		...(FOLDER_TASK_WHY.includes(r.why) && { why: r.why }),
		...(r.ran === true && { ran: true }),
		...(r.changed === true && { changed: true }),
		...(r.unkept === true && { unkept: true }),
		...(QUEUE_RE.test(r.queue ?? "") && { queue: r.queue }),
		...(questionRefOf(r.question) && { question: questionRefOf(r.question) }),
	};
}

/** A change rebuilt from its closed fields, or null. */
function changeOf(c) {
	if (!isObject(c) || !FOLDER_CHANGE_STATES.includes(c.state) || !Number.isSafeInteger(c.n) || !HOST_RE.test(c.host ?? "") || !timeOf(c.at) || !DIGEST_RE.test(c.digest ?? "")) return null;
	if (![c.files, c.added, c.removed, c.bytes, c.was].every(count)) return null;
	const undone = undoneOf(c.undone);
	return {
		state: c.state, n: c.n, host: c.host, at: c.at, digest: c.digest, files: c.files, added: c.added, removed: c.removed, bytes: c.bytes, was: c.was,
		...(c.partial === true && { partial: true }),
		list: rowsOf(c.list, FOLDER_FILES_LISTED, (f) => (isObject(f) && nameOf(f.path) && FOLDER_FILE_HOW.includes(f.how) ? { path: f.path, how: f.how } : null)),
		blocked: rowsOf(c.blocked, FOLDER_BLOCKED_LISTED, (b) => (isObject(b) && nameOf(b.path) && FOLDER_BLOCKED_WHY.includes(b.why) ? { path: b.path, why: b.why } : null)),
		...(count(c.blockedMore) && c.blockedMore > 0 && { blockedMore: c.blockedMore }),
		...(TOKEN_NAME_RE.test(c.by ?? "") && { by: c.by }),
		...(timeOf(c.stateAt) && { stateAt: c.stateAt }),
		...(DIGEST_RE.test(c.expected ?? "") && { expected: c.expected }),
		...(undone && { undone }),
	};
}

/** Why a folder was left as it was, rebuilt, or null. */
const undoneOf = (u) => (isObject(u) && timeOf(u.at) && FOLDER_UNDONE_WHY.includes(u.why) ? { at: u.at, why: u.why, ...(nameOf(u.path) && { path: u.path }) } : null);
const some = (v) => Number.isSafeInteger(v) && v > 0;
/**
 * What Apply kept of the person's, rebuilt, or null: how many files, the first of their names, the bytes of all that was copied, where and since when. `stays`, once it is back: the new files of the Apply that
 * the person had gone on in, which are theirs and stay, how many and the first of their names.
 */
function keptOf(k) {
	if (!isObject(k) || !FOLDER_KEPT_STATES.includes(k.state) || !KEPT_ID_RE.test(k.id ?? "") || !some(k.files) || !timeOf(k.at)) return null;
	const undone = undoneOf(k.undone);
	return {
		id: k.id, files: k.files, at: k.at, state: k.state, ...(some(k.added) && { added: k.added }), ...(some(k.bytes) && { bytes: k.bytes }),
		...(Array.isArray(k.paths) && { paths: rowsOf(k.paths, FOLDER_KEPT_NAMED, nameOf) }),
		...(some(k.stays?.files) && { stays: { files: k.stays.files, paths: rowsOf(k.stays.paths, 20, nameOf) } }),
		...(TOKEN_NAME_RE.test(k.by ?? "") && { by: k.by }), ...(timeOf(k.stateAt) && { stateAt: k.stateAt }), ...(DIGEST_RE.test(k.expected ?? "") && { expected: k.expected }), ...(undone && { undone }),
	};
}
/** What was left to the person: how many files, when, under which set, the first of their names, and whether it is what they saved last (`late`) or what the files held before. */
const leftOf = (l) => (isObject(l) && KEPT_ID_RE.test(l.id ?? "") && some(l.files) && timeOf(l.at) && Array.isArray(l.paths) ? { id: l.id, files: l.files, at: l.at, paths: rowsOf(l.paths, 20, nameOf), ...(l.late === true && { late: true }) } : null);

/** What an Apply that did not go in had copied first, where that is much: how many files, their bytes and since when. Nothing puts it back: the folder is as it was. */
const copiesOf = (c) => (isObject(c) && KEPT_ID_RE.test(c.id ?? "") && some(c.files) && some(c.bytes) && timeOf(c.at) ? { id: c.id, files: c.files, bytes: c.bytes, at: c.at } : null);

/**
 * The version a task is written at: the lowest its content needs (`DES-STORE-VERSION-WHEN-NEEDED`'s rule). 2 where the person
 * asked for no turn limit (issue #1456): a reader of 1 meets the word as an option it cannot read and takes the task for one with
 * NO options, so its run would take the deployment's model, image and turns, and its next write would lose all three. At 2 it
 * reads no task at all and leaves it alone. 3 where it may wait paused for an answer, waits on a question or goes on from one (issue
 * #1474): a reader of 2 rebuilds the task without either, so its next write would leave a question nobody answers. 4 where pictures came
 * with it (issue #1697): a reader of 3 would run it without them, and say nothing of it.
 */
const FOLDER_TASK_READS = Object.freeze([1, 2, 3, 4]);
const folderTaskVersion = ({ options, pauseHours, question, run, pictures } = {}) => (pictures !== undefined ? 4 : pauseHours !== undefined || question !== undefined || run?.question !== undefined ? 3 : isNoLimit(options?.maxTurns) ? 2 : 1);

/** A stored task REBUILT, or null for one this release does not read, which nothing acts on. */
export function folderTaskOf(text) {
	let t;
	try {
		t = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(t) || !FOLDER_TASK_READS.includes(t.v)) return null;
	const at = parseLocalItem(t.item);
	const words = makeFieldsOf({ title: t.title, body: t.body, member: null }, { stored: true });
	const run = runOf(t.run);
	if (at === null || at.project !== t.project || !isProjectId(t.project) || folderMember(t.folder) === null || !TOKEN_NAME_RE.test(t.by ?? "") || !timeOf(t.at) || words.refusal || !isFlowName(t.flow) || run === null) return null;
	const options = taskOptionsOf(isObject(t.options) ? t.options : {}, { run: {} }).options ?? {};
	const closed = isObject(t.closed) && FOLDER_CLOSED_HOW.includes(t.closed.how) && timeOf(t.closed.at) ? { how: t.closed.how, at: t.closed.at, ...(TOKEN_NAME_RE.test(t.closed.by ?? "") && { by: t.closed.by }) } : null;
	if (t.closed && closed === null) return null;
	const change = t.change ? changeOf(t.change) : null;
	if (t.change && change === null) return null;
	const kept = keptOf(t.kept);
	if (t.kept && kept === null) return null;
	const left = rowsOf(t.left, FOLDER_LEFT_MAX, leftOf);
	const copies = rowsOf(t.copies, FOLDER_LEFT_MAX, copiesOf);
	const question = questionRefOf(t.question);
	// A question or a wait that does not read is a record nobody here wrote: never a task that asks nothing.
	if ((t.question !== undefined && question === null) || (t.pauseHours !== undefined && !hoursOk(t.pauseHours)) || (t.run.question !== undefined && run.question === undefined)) return null;
	const pictures = t.pictures === undefined ? null : taskPicturesOf(t.pictures);
	if (t.pictures !== undefined && pictures === null) return null;
	return {
		v: folderTaskVersion({ options, pauseHours: t.pauseHours, question: t.question, run, pictures: pictures ?? undefined }), item: t.item, project: t.project, number: at.number, folder: t.folder, by: t.by, at: t.at, title: words.title, ...(words.body !== null && { body: words.body }), ...(pictures !== null && { pictures }),
		flow: t.flow, ...(Object.keys(options).length > 0 && { options }), ...(t.uncommitted === true && { uncommitted: true, ...(DIGEST_RE.test(t.work ?? "") && { work: t.work }) }),
		...(HOST_RE.test(t.host ?? "") && { host: t.host }), ...(t.pauseHours !== undefined && { pauseHours: t.pauseHours }), ...(question && { question }),
		run, change, closed, ...(kept && { kept }), ...(left.length > 0 && { left }), ...(copies.length > 0 && { copies }),
		...(typeof t.said === "string" && t.said.trim() !== "" && bytes(t.said) <= FOLDER_SAID_BYTES && !/\p{Cc}/u.test(t.said.replace(/[\n\t]/g, "")) && { said: t.said }),
	};
}

/**
 * The question the task waits on (issue #1474), `{ id, generation }`, or null: none, or one whose answer a run already goes on with. A run
 * that was to go on with it and never started leaves the task waiting on it as before.
 */
export const folderTaskAsks = (t) => (t.closed || t.question === undefined || (sameQuestion(t.run.question, t.question) && (t.run.state !== "ended" || t.run.ran === true)) ? null : t.question);

/**
 * What became of what the run that asked changed, where the task has no word of it as a change: `unkept` (it is lost), `unknown` (its run did not
 * end well and said nothing of it), or null: it is this task's change, it changed nothing, or the run that asked is not the last one. For
 * the page and an answer's preview alike.
 */
export function folderAskedEnd(t) {
	if (t.run.state !== "ended" || (t.question !== undefined && sameQuestion(t.run.question, t.question))) return null;
	return t.run.unkept ? "unkept" : t.run.outcome !== "completed" && t.change?.n !== t.run.n ? "unknown" : null;
}

/** Where a task stands, in one word: `closed`, `asked`, `queued`, `question` (pi asked, and its run is over), `change` (one waits), `unchanged` (pi ended with none) or `stopped`. */
export function folderTaskState(t) {
	if (t.closed) return "closed";
	if (t.run.state !== "ended") return t.run.state;
	if (folderTaskAsks(t) !== null) return "question";
	if (t.change !== null) return "change";
	// One that changed something its host could not keep did not end as it should have.
	return t.run.outcome === "completed" && !t.run.unkept ? "unchanged" : "stopped";
}

/** How its last run ended where it left no change that waits, for every place that says it: `unchanged`, `unkept` (it could not be kept), `unfinished` or `unstarted`; null for any other. */
export function folderRunEnd(t) {
	const state = folderTaskState(t);
	if (state !== "unchanged" && state !== "stopped") return null;
	return state === "unchanged" ? "unchanged" : t.run.unkept ? "unkept" : t.run.ran ? "unfinished" : "unstarted";
}

/**
 * What every reader may know of a task, a viewer and an agent among them: closed words, numbers and times, and no word of the
 * person's, of pi's or of a path. `since` is when it came to stand where it does.
 */
export function folderTaskFacts(t) {
	const state = folderTaskState(t);
	const since = { closed: t.closed?.at, asked: t.run.at, queued: t.run.queuedAt ?? t.run.at, change: t.change?.at }[state] ?? t.run.endedAt ?? t.run.at;
	return {
		state, since: Date.parse(since), at: Date.parse(t.at), n: t.run.n, jobId: t.run.jobId ?? null,
		why: t.run.why ?? null, end: folderRunEnd(t),
		// Issue #1474: that pi asked something and its answer is waited for, in a paused sandbox too. Which words, its own record says.
		asks: folderTaskAsks(t) !== null,
		change: t.change === null ? null : { state: t.change.state, blocked: t.change.blocked.length > 0 || t.change.blockedMore > 0, partial: t.change.partial === true, undone: t.change.undone !== undefined },
		closed: t.closed === null ? null : { how: t.closed.how, at: Date.parse(t.closed.at) },
		// Its files went back: the task was applied, and then it was as if it had not been.
		back: t.kept?.state === "back" ? { files: t.kept.files, at: Date.parse(t.kept.stateAt ?? t.closed?.at ?? t.at) } : null,
		kept: (t.kept?.state === "back" ? 0 : t.kept?.files ?? 0) + (t.left ?? []).reduce((sum, l) => sum + (l.gone ? 0 : l.files), 0),
	};
}

// ---- the steps ------------------------------------------------------------------------------------------------------------------

/** What a person asked for and its machine did not begin, or began (`writing` the state for that) and did not end in time: `{ at, why }`, or null. */
function lateOf(asked, writing, at) {
	const ms = { asked: FOLDER_APPLY_ASK_MS, [writing]: FOLDER_WRITING_MS }[asked?.state];
	const till = Date.parse(asked?.stateAt ?? "") + ms;
	return ms === undefined || at <= till ? null : { at: Number.isFinite(till) ? till : at, why: asked.state === "asked" ? "no-answer" : "host-lost" };
}
const keptTill = ({ at }) => Date.parse(at) + FOLDER_KEPT_MS;
/** What was kept at `at`: gone after its days, and put back by nobody who did not begin in time. */
function keptStands(was, at) {
	// An undone Apply's copies that are over are nothing to anyone: the folder never lost what they held.
	const { copies, ...without } = was;
	const still = (copies ?? []).filter((c) => at <= keptTill(c));
	const t = copies === undefined || still.length === copies.length ? was : still.length === 0 ? without : { ...without, copies: still };
	const { left, ...rest } = t;
	// Past its days it is said as gone, never as if it had not been.
	const task = left === undefined || left.every((l) => at <= keptTill(l)) ? t : { ...rest, left: left.map((l) => (at <= keptTill(l) ? l : { ...l, gone: true })) };
	const { kept } = task;
	if (kept === undefined) return task;
	const late = lateOf(kept, "putting", at);
	const now = late === null ? task : keptStaysStep(task, { id: kept.id, ...late });
	return now.kept.state === "kept" && at > keptTill(kept) ? { ...now, kept: { ...now.kept, state: "gone" } } : now;
}

/** The task at `at`: a run nobody took in time is over, and an Apply nobody began in time is called off, whoever reads it first. */
export const folderTaskStands = (t, at) => {
	if (t === null) return t;
	t = keptStands(t, at);
	if (t.closed) return t;
	const askedTill = Date.parse(t.run.at) + FOLDER_TASK_ASK_MS;
	if (t.run.state === "asked" && at > askedTill) return { ...t, run: { ...t.run, state: "ended", endedAt: iso(askedTill), why: changeHostOf(t) === null ? "no-host" : "change" } };
	const late = lateOf(t.change, "applying", at);
	return late === null ? t : undoneStep(t, { digest: t.change.digest, ...late });
};
/** A run a machine took over: its job goes in line on `queue`. */
export const queuedStep = (t, { host, jobId, queue, at }) => (t.closed || t.run.state !== "asked" ? undefined : { ...t, host, run: { ...t.run, state: "queued", jobId, ...(queue && { queue }), queuedAt: iso(at) } });
/** A run that is over: refused before it started (`why`), or as its run record has it. */
export const endedStep = (t, n, { at, why, outcome, reason, ran }) => (t.run.n !== n || t.run.state === "ended" ? undefined : { ...t, run: { ...t.run, state: "ended", endedAt: iso(at), ...(why && { why }), ...(outcome && { outcome }), ...(reason && { reason }), ...(ran && { ran }) } });
/** An attempt of run `n` ran, and the queue tries it again: whatever ends the run, it did start. */
export const ranStep = (t, n) => (t.closed || t.run.n !== n || t.run.state === "ended" || t.run.ran ? undefined : { ...t, run: { ...t.run, ran: true } });
/**
 * What a run made, in place of what the one before it made: only while that one waits, so nothing that is being written is replaced.
 * `change` null for a run that left nothing: an earlier run's change still waits, its own does not, and neither does one that this run was
 * to go on from. `unkept`: it changed something, and this host could not keep it. `said` null where it said nothing.
 */
export const changeStep = (t, n, { change, said, unkept }) => {
	if (t.closed || t.run.n !== n || t.run.state === "ended" || (t.change !== null && t.change.state !== "waiting")) return undefined;
	const { said: _before, ...rest } = t;
	const { changed, unkept: _unkept, ...run } = t.run;
	const kept = change ?? (unkept || (t.change?.n !== n && run.on !== "change") ? t.change : null);
	return { ...rest, run: { ...run, ...(change && { changed: true }), ...(unkept && { unkept: true }) }, change: kept, ...(said && { said }) };
};
/** Whether the task waits on a question that `over` (`{ id, generation }`, one its reader knows to be over) is not. */
const waitsBeside = (t, over) => { const asks = folderTaskAsks(t); return asks !== null && !(over !== null && sameQuestion(asks, over)); };
/** What run `n` changed is lost, and nobody may take an older change for it: its worker died while its sandbox waited (issue #1474). */
export const lostStep = (t, n) => (t.closed || t.run.n !== n || t.run.state === "ended" || t.run.unkept ? undefined : { ...t, run: { ...t.run, unkept: true } });
/**
 * Run `n` asked a question, which the task waits on from here (issue #1474). One that asks again names its newest. `left` where it began from the
 * folder as it is while an earlier run's change still waited: said here, since a later run that never starts takes this one's place on the task.
 */
export const questionStep = (t, n, { id, generation }) => (t.closed || t.run.n !== n || (t.question?.id === id && t.question.generation >= generation) ? undefined : { ...t, question: { id, generation, ...(t.run.on === "folder" && t.change !== null && t.change.n !== n && { left: t.change.n }) } });
/** A question that is over and started no run: the task waits on nothing. */
export const questionOverStep = (t, question) => {
	if (!sameQuestion(t.question, question)) return undefined;
	const { question: _over, ...rest } = t;
	return rest;
};
/**
 * The run that goes on with the answer to the task's question (issue #1474), after run `n`, which asked it or could not go on with it:
 * started as the person who answered said (`base`, normalizedAnswerBase in question-record.mjs). Its job claims the answer by `question`.
 * `base.of` is the run whose change they were shown: that one or none. An answer given while the run still waited names none, since nobody
 * knew yet whether it changed anything: then it is that run's own, or, where it ended well and changed nothing, the folder. A change that
 * was lost is nothing to go on from, and an older one on the task is not what was meant, so then no run starts and the answer goes back.
 */
export const answeredStep = (t, n, { question, base, by, at }) => {
	const asks = folderTaskAsks(t);
	if (asks === null || !sameQuestion(asks, question) || t.run.n !== n || t.run.state !== "ended" || (t.change !== null && t.change.state !== "waiting")) return undefined;
	const nothing = base.on === "change" && base.of === undefined && t.change?.n !== n;
	if (nothing && (t.run.outcome !== "completed" || t.run.unkept)) return undefined;
	if (base.of !== undefined && t.change?.n !== base.of) return undefined;
	const { uncommitted: _before, work: _shown, ...rest } = t;
	return { ...rest, ...(base.uncommitted && { uncommitted: true, work: base.work }), run: { n: n + 1, state: "asked", at: iso(at), by, on: nothing ? "folder" : base.on, question } };
};
/**
 * Whether the change a task still has is one a person left out: the run that asked began from the folder as it is and made none of its own, so an
 * answer goes on from the folder too, unless they pick that change (issue #1474). It stays the task's until a run has something in its place.
 */
export const changeSetAside = (t) => t.change !== null && t.question?.left === t.change.n;
/** Whether an answer goes back since what it was to go on from (`base`, as `answeredStep`'s) is not kept: its worker died, or a later change took its place. */
export const answerBaseGone = (t, n, base) => t.run.n === n && t.run.state === "ended" && base.on === "change" && t.change?.n !== (base.of ?? n);
/** Another run of the task, for a person who saw run `n` end, with the folder's uncommitted work as they were shown it now (`work`, its digest), or without it. */
export const againStep = (t, n, { by, note, on, uncommitted = false, work, pauseHours, over = null, at }) => {
	if (t.closed || waitsBeside(t, over) || t.run.n !== n || t.run.state !== "ended" || (t.change !== null && t.change.state !== "waiting") || (on === "change" && t.change === null)) return undefined;
	const { uncommitted: _before, work: _shown, question: _over, pauseHours: hours, ...rest } = t;
	const pause = pauseHours === undefined ? hours : pauseHours ?? undefined;
	return { ...rest, ...(pause !== undefined && { pauseHours: pause }), ...(uncommitted && { uncommitted: true, ...(work && { work }) }), run: { n: n + 1, state: "asked", at: iso(at), by, on, ...(note && { note }) } };
};
/**
 * A person says Apply: for exactly the change and the folder they were shown (`expected`, folder-apply.mjs `lookAtChange`'s digest),
 * from `waiting`, with no run on its way, and no question open that a run goes on from with this change (`over`, as `againStep`'s).
 */
export const askApplyStep = (t, { digest, expected, by, over = null, at }) => {
	if (t.closed || waitsBeside(t, over) || t.run.state !== "ended" || t.change === null || t.change.state !== "waiting" || t.change.digest !== digest || t.change.blocked.length > 0 || t.change.blockedMore > 0) return undefined;
	const { undone, ...change } = t.change;
	return { ...t, change: { ...change, state: "asked", expected, by, stateAt: iso(at) } };
};
/** What a person asked of the folder's machine that is not done yet: `"apply"`, `"back"`, or null. */
export const folderTaskPending = (t) => (t === null ? null : !t.closed && ["asked", "applying"].includes(t.change?.state) ? "apply" : ["asked", "putting"].includes(t.kept?.state) ? "back" : null);
/** The one step that lets it be written: its host takes it, once. */
export const applyingStep = (t, { digest, at }) => (t.closed || t.change?.state !== "asked" || t.change.digest !== digest ? undefined : { ...t, change: { ...t.change, state: "applying", stateAt: iso(at) } });
const settled = (t, { state, at, ...more }) => {
	const { expected, ...change } = t.change;
	return { ...change, state, stateAt: iso(at), ...more };
};
/** Files left to the person by a writing that ended, beside the ones the task has (`{ id, files, paths }`), each set once. */
const withLeft = (t, left, at) => (left === undefined || (t.left ?? []).some((l) => l.id === left.id) ? {} : { left: [{ ...left, at: iso(at) }, ...(t.left ?? [])].slice(0, FOLDER_LEFT_MAX) });
/** What an Apply that did not go in had copied first (`{ id, files, bytes }`), beside the ones the task has, each set once. */
const withCopies = (t, copies, at) => (copies === undefined || (t.copies ?? []).some((c) => c.id === copies.id) ? {} : { copies: [{ ...copies, at: iso(at) }, ...(t.copies ?? [])].slice(0, FOLDER_LEFT_MAX) });
/** Who said Apply: the record has it, unless it has who dropped the task since. */
const whoOf = (t, by) => { const who = t.closed ? by ?? t.change.by : t.change.by ?? by; return who ? { by: who } : {}; };
/**
 * It is in the folder: the task is done. The folder's machine says so from its own disk, which is the truth: a record that has gone back
 * in time, was given up on or was dropped meanwhile is put right by it. `kept` `{ id, files, added, bytes, paths }` what was kept before it was written
 * over, where any was, `left` what is the person's beside it, `since` the time their seven days begin, as the sets have it, `by` who said Apply.
 */
export const appliedStep = (t, { digest, at, by, kept, left, since = at }) => (t.change?.digest !== digest || t.change.state === "applied" ? undefined : {
	...t, change: settled(t, { state: "applied", at, undone: undefined }), closed: { how: "applied", at: iso(at), ...whoOf(t, by) },
	...(kept && { kept: { id: kept.id, files: kept.files, ...(kept.added > 0 && { added: kept.added }), ...(kept.bytes > 0 && { bytes: kept.bytes }), ...(kept.paths && { paths: kept.paths }), at: iso(since), state: "kept" } }), ...withLeft(t, left, since),
});
/**
 * It is not, and the folder is as it was: it waits again, and says why. `left`: files a person saved in while it was written, which stay
 * theirs. They are named whatever became of the task meanwhile: dropped, or with another change by now. And so is what it had `copies` of.
 */
export function undoneStep(t, { digest, at, why, path, left, copies, since = at }) {
	const beside = { ...withLeft(t, left, since), ...withCopies(t, copies, since) };
	if (t.closed || !["waiting", "asked", "applying"].includes(t.change?.state) || t.change.digest !== digest) return Object.keys(beside).length === 0 ? undefined : { ...t, ...beside };
	return { ...t, change: settled(t, { state: "waiting", at, undone: { at: iso(at), why, ...(path && { path }) } }), ...beside };
}
/** A person says Put them back: for exactly the files and the folder they were shown, once, while they are kept. */
export const askPutBackStep = (t, { expected, by, at }) => {
	if (t.closed?.how !== "applied" || t.kept?.state !== "kept" || at > keptTill(t.kept)) return undefined;
	const { undone, ...kept } = t.kept;
	return { ...t, kept: { ...kept, state: "asked", expected, by, stateAt: iso(at) } };
};
/** The one step that lets them be written: their host takes it, once. */
export const puttingBackStep = (t, { id, at }) => (t.kept?.state !== "asked" || t.kept.id !== id ? undefined : { ...t, kept: { ...t.kept, state: "putting", stateAt: iso(at) } });
const keptSettled = ({ expected, ...kept }, { state, at, ...more }) => ({ ...kept, state, stateAt: iso(at), ...more });
/** They are as they were, for good: said by the folder's machine from its own disk, as an Apply's end is. */
export const putBackStep = (t, { id, at, by, left, stays, since = at }) => (t.kept?.id !== id || t.kept.state === "back" ? undefined : { ...t, kept: { ...keptSettled(t.kept, { state: "back", at, undone: undefined, ...(stays && { stays }) }), ...((t.kept.by ?? by) && { by: t.kept.by ?? by }) }, ...withLeft(t, left, since) });
/** They are not, and the folder is as it was: they stay kept, and it says why. */
export function keptStaysStep(t, { id, at, why, path, left, since = at }) {
	return !["kept", "asked", "putting"].includes(t.kept?.state) || t.kept.id !== id ? undefined : { ...t, kept: keptSettled(t.kept, { state: "kept", at, undone: { at: iso(at), why, ...(path && { path }) } }), ...withLeft(t, left, since) };
}
/**
 * A person ends the task: its change, where there is one, is dropped. Not while a run is on its way, or an Apply is; one that waits for an
 * answer in its paused sandbox (issue #1474) is no such run, and ends with the question.
 */
export const dropStep = (t, { n = t.run.n, question, by, at }) => (t.closed || t.run.n !== n || (question !== undefined && waitsBeside(t, question)) || (t.run.state !== "ended" && folderTaskAsks(t) === null) || (t.change !== null && t.change.state !== "waiting") ? undefined : { ...t, change: t.change === null ? null : { ...t.change, state: "dropped", by, stateAt: iso(at) }, closed: { how: "dropped", at: iso(at), by } });

// ---- the store ------------------------------------------------------------------------------------------------------------------

/**
 * Keep a task under the next number of its project. KEYS: the tasks, the counters, the same words' key. ARGV: the project, the
 * record before its reference and after it, how long the same words are one task, the most open over all, the most open of one
 * project. `ok:<item>`, `same:<item>`, `full` or `project-full`. A number whose task is there already (an older copy of the
 * counters was put back) is passed over.
 */
const ADD_SCRIPT = `-- folder-task-add
local open = function(raw)
  local ok, t = pcall(cjson.decode, raw)
  return not ok or t['closed'] == nil or t['closed'] == cjson.null
end
local held = redis.call('GET', KEYS[3])
if held then
  local raw = redis.call('HGET', KEYS[1], held)
  if raw and open(raw) then return 'same:' .. held end
end
local all, mine = 0, 0
local rows = redis.call('HGETALL', KEYS[1])
for i = 1, #rows, 2 do
  if open(rows[i + 1]) then
    all = all + 1
    if string.sub(rows[i], 1, #ARGV[1] + 7) == 'local:' .. ARGV[1] .. '#' then mine = mine + 1 end
  end
end
if all >= tonumber(ARGV[5]) then return 'full' end
if mine >= tonumber(ARGV[6]) then return 'project-full' end
local item
repeat item = 'local:' .. ARGV[1] .. '#' .. redis.call('HINCRBY', KEYS[2], ARGV[1], 1) until redis.call('HEXISTS', KEYS[1], item) == 0
redis.call('HSET', KEYS[1], item, ARGV[2] .. item .. ARGV[3])
redis.call('SET', KEYS[3], item, 'PX', ARGV[4])
return 'ok:' .. item`;

/** Change one task, only while it is as it was read. KEYS: the tasks. ARGV: the item, as read, as changed ("" to drop it). */
const SWAP_SCRIPT = `-- folder-task-swap
if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end
return 1`;

const TRIES = 6;
const contended = () => Object.assign(new Error("a task that changes at every read"), { code: "contended" });

/**
 * The tasks over one Valkey client (`hgetall`, `hget`, `get`, `eval`, `time`). Throws only where Valkey did not answer.
 *   `rows()`                every task as it stands now, `{ item, raw, task }` with `task` null for one this release does not read
 *   `read(item)`            one, or null
 *   `add(fields)`           `{ outcome: "added", item }`, `{ outcome: "same", item }`, `{ outcome: "full" | "project-full" }`
 *   `step(item, fn)`        `fn(task, at)` the next record, or undefined to leave it: the record as written, or null
 *   `sameAs(fields)`        the open task these words have, or null
 *   `tidy()`                drops the ones closed `WORK_KEPT_MS` ago, as long as a work record is kept
 */
export function makeFolderTasks({ redis, now = valkeyClock(redis), key = FOLDER_TASKS_KEY }) {
	const sameKey = ({ folder, title, body, pictures = [] }) => folderTaskSameKey(sha256(JSON.stringify([folder, title, body ?? "", ...(pictures.length > 0 ? [picturesDigestParts(pictures)] : [])])), key);
	const swap = async (item, raw, next) => Number(await redis.eval(SWAP_SCRIPT, 1, key, item, raw, next === null ? "" : JSON.stringify(next))) === 1;
	const standing = async (rows) => {
		if (!rows.some((row) => row.task?.run.state === "asked" || ["asked", "applying"].includes(row.task?.change?.state) || ["kept", "asked", "putting"].includes(row.task?.kept?.state) || row.task?.left || row.task?.copies)) return rows;
		const at = await now();
		return rows.map((row) => ({ ...row, task: folderTaskStands(row.task, at) }));
	};
	const rowOf = async (item) => {
		const raw = LOCAL_ITEM_RE.test(String(item)) ? await redis.hget(key, item) : null;
		return typeof raw === "string" ? (await standing([{ item, raw, task: folderTaskOf(raw) }]))[0] : null;
	};
	const rows = async () => standing(Object.entries((await redis.hgetall(key)) ?? {}).map(([item, raw]) => ({ item, raw, task: folderTaskOf(raw) })));
	return {
		key,
		now: async () => now(),
		rows,
		read: async (item) => (await rowOf(item))?.task ?? null,
		/** The same with what `read` calls null told apart: `{ task }`, `{ newer: true }` for one this release does not read, `{ task: null }` for none. */
		look: async (item) => { const row = await rowOf(item); return row !== null && row.task === null ? { newer: true } : { task: row?.task ?? null }; },
		async sameAs(fields) {
			const item = await redis.get(sameKey(fields));
			const task = item === null || item === undefined ? null : (await rowOf(item))?.task ?? null;
			return task === null || task.closed ? null : item;
		},
		async add(fields) {
			await this.tidy();
			const at = iso(await now());
			const v = folderTaskVersion(fields);
			const record = { v, item: "", ...fields, at, run: { n: 1, state: "asked", at, by: fields.by, on: "folder" }, change: null, closed: null };
			// The reference is written by the script, between these two: the record's own words are never searched for a mark.
			const head = `{"v":${v},"item":"`;
			const tail = JSON.stringify(record).slice(head.length);
			if (folderTaskOf(`${head}${localItemOf(fields.project, 1)}${tail}`) === null) throw Object.assign(new Error("a task that does not read back"), { code: "invalid" });
			const said = String(await redis.eval(ADD_SCRIPT, 3, key, folderTaskCountKey(key), sameKey(fields), fields.project, head, tail, String(FOLDER_TASK_SAME_MS), String(FOLDER_TASKS_OPEN_MAX), String(FOLDER_TASKS_PROJECT_MAX)));
			const [outcome, item] = [said.slice(0, said.indexOf(":")), said.slice(said.indexOf(":") + 1)];
			return outcome === "ok" ? { outcome: "added", item } : outcome === "same" ? { outcome: "same", item } : { outcome: said };
		},
		async step(item, fn) {
			for (let tries = 0; tries < TRIES; tries += 1) {
				const row = await rowOf(item);
				if (row === null || row.task === null) return null;
				const stepped = fn(row.task, await now());
				if (stepped === undefined) return null;
				// By what it holds now, never by what it held when it was read: a question a step puts on it is one an older release would drop.
				const next = { ...stepped, v: folderTaskVersion(stepped) };
				// Never a record this release could not read again: the step is wrong, not the task.
				const text = JSON.stringify(next);
				const back = folderTaskOf(text);
				if (back === null) throw Object.assign(new Error("a task's step that does not read back"), { code: "invalid" });
				if (await swap(item, row.raw, next)) return back;
			}
			throw contended();
		},
		async tidy() {
			const at = await now();
			for (const { item, raw, task } of await rows()) if (task?.closed && at - Date.parse(task.closed.at) > WORK_KEPT_MS) await swap(item, raw, null);
		},
	};
}
