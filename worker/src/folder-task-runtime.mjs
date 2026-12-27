/**
 * The run of a folder's task (issue #1358, `REQ-FOLDER-TASK`, `DES-FOLDER-TASK`): a local job that works on a copy.
 *
 *   stands    at pickup: whether this job is still the run its task waits for
 *   words     what the person wrote, read from the task at the start and from nowhere else: no job data and no log holds it
 *   copy      the job's workspace: the folder's last commit, and the person's uncommitted work where they asked for that
 *   collect   after the container, whatever it did: what the run changed is kept on this host, and the task says what that is
 *   asked     the run asked a person something, which its task waits on from here (issue #1474)
 *   ended     the run is over, as its run record has it
 *
 * THE FOLDER IS READ AND NEVER WRITTEN HERE. The container mounts the copy; the folder is no mount of it. What the run did goes to
 * the folder when a person says so, by folder-apply.mjs.
 */
import { createHash } from "node:crypto";
import * as nodeFsp from "node:fs/promises";
import { join } from "node:path";
import { gitOver, keepChange } from "./folder-change.mjs";
import { cloneFolder } from "./folder-clone.mjs";
import { FOLDER_SAID_BYTES, changeStep, endedStep, folderTaskOfJob, lostStep, questionOverStep, questionStep, ranStep } from "./folder-tasks.mjs";
import { openPlain } from "./folder-tree.mjs";
import { FOLDER_TASK_MOVED_REASON, localItemOf, runOfFolderJob } from "./local-item.mjs";
import { cutBytes } from "./follow-up.mjs";
import { redactAsRead } from "./unseen.mjs";

/** A run whose container was never handed control: its exit code is the runtime's own, so pi did nothing in it and an answer it was to take is unused. */
const NEVER_STARTED = "container-never-started";

/**
 * Whether a folder task's question may stand (issue #1474), as `checkPolicy` answers for one an automation asked: while its task is open and
 * waits on it. `(record) => { ok } | { refused } | { newer } | { unavailable }`. A task that was never told of its question, since Valkey was away
 * at that moment, is told here, so that nobody has to find the question by itself.
 */
export function makeFolderQuestionPolicy({ tasks }) {
	return async (record) => {
		const item = localItemOf(record.repo, record.target?.number);
		const { id, generation } = record;
		const gone = { refused: "question-policy-changed" };
		if (item === null) return gone;
		try {
			const { task, newer } = await tasks.look(item);
			if (newer === true) return { newer: true };
			if (task === null || task.closed) return gone;
			if (task.question?.id === id && task.question.generation === generation) return { ok: true };
			const n = runOfFolderJob(record.askedRunId);
			return n !== null && (await tasks.step(item, (t) => questionStep(t, n, { id, generation }))) !== null ? { ok: true } : gone;
		} catch {
			return { unavailable: true };
		}
	};
}

/** Where a run leaves its words for the person, in its outbox. */
export const FOLDER_SAID_FILE = "task-words.txt";
const SAID_READ_BYTES = 64 * 1024;
const policy = (reason) => ({ outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false });
const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");

/** Where a run that may not ask, or an image that cannot, leaves what it needs to know. */
const ASKS_IN_WORDS = "When you cannot go on without an answer, stop and write there what you need to know: the person reads it and can run the task again with their answer.";
/** And where it may (issue #1474). */
const ASKS = "When you cannot go on without an answer, or without something only a person can do, ask with await_human_input, and ask everything you need at once: the person answers on this task's own page, and the task goes on from what you changed so far.";
/** What every such run is told before the person's own words. */
const rulesOf = (asks) => `You work on a copy of the person's folder. When you are done, the person sees what you changed and decides whether it goes into the folder itself. A commit is not needed, and there is no remote to push to.
Change only what the task needs. A symbolic link, and anything below \`.git\`, cannot go back into the folder.
Last of all, write to /outbox/${FOLDER_SAID_FILE}, in plain text of at most 1500 characters, what you did. ${asks ? ASKS : ASKS_IN_WORDS}`;

/** The prompt's own part for one run of a task: the rules, the task, and what the person added since. `asks`: whether this run may ask a question. */
export function folderTaskWords(task, { asks = false } = {}) {
	// What was too large to keep of the last change is not in the copy, and nobody should go on as if it were.
	const gone = task.run.on !== "change" ? [] : (task.change?.blocked ?? []).filter((b) => ["too-large", "too-many"].includes(b.why));
	const missing = gone.filter((b) => b.path !== ".").map((b) => JSON.stringify(b.path));
	return [
		rulesOf(asks),
		...(task.run.on === "change" ? ["The copy already holds what the last run of this task changed. Go on from there."] : []),
		// Issue #1474: a run that goes on from an answer reads what the last one asked, and must not look for what it installed.
		...(task.run.question && task.run.on === "change" ? ["What git ignores, such as installed packages, is not in it: install it again where you need it."] : []),
		...(task.run.question && task.run.on !== "change" ? ["The copy is the folder as it is now, without anything an earlier run of this task changed."] : []),
		...(gone.length === 0 ? [] : [`Part of that change was too much to keep, and is not in the copy: ${missing.length === 0 ? "look at what is there before you go on" : `${missing.join(", ")}${missing.length < gone.length || task.change.blockedMore > 0 ? " and more" : ""}`}. Make it again only where the task needs it, and smaller.`]),
		...(task.uncommitted ? ["The copy holds work of the person's own that is not committed yet. Leave it as it is, unless the task is about it. What git ignores and files that hold secrets were left out of it."] : []),
		"",
		`# ${task.title}`,
		...(task.body ? ["", task.body] : []),
		...(task.run.note ? ["", "# What the person says for this run", "", task.run.note] : []),
	].join("\n");
}

/**
 * The runtime. `tasks` is `makeFolderTasks`'s, `changesDir` where this host keeps changes, `host` its name, `redact` this worker's
 * redactor. `clone` and `keep` are seams.
 */
export function makeFolderTaskRuntime({ tasks, changesDir, host = "worker", redact = (text) => text, clone = cloneFolder, keep = keepChange, now = Date.now, fs = nodeFsp, log = () => {} }) {
	const taskOf = async (job) => {
		const own = folderTaskOfJob(job);
		const task = own === null ? null : await tasks.read(own.item);
		return task !== null && !task.closed && task.run.n === own.n && task.run.state === "queued" ? task : null;
	};

	/** Throws where Valkey did not answer: the job is tried again, and never started on a guess. */
	const stands = async (job) => (await taskOf(job)) !== null;

	async function words(job) {
		const task = await taskOf(job);
		return task === null ? null : folderTaskWords(task, { asks: job.awaitInput === true });
	}

	/** The copy, in place of the folder `prepared` names, or a refusal that costs nothing. Its scratch is this host's alone, never the job's. */
	async function copy(prepared, job) {
		const task = await taskOf(job);
		if (task === null) return policy(FOLDER_TASK_MOVED_REASON);
		// Without the digest of what the person was shown, nobody can say that this is it.
		if (task.uncommitted && task.work === undefined) return policy("folder-work-changed");
		await fs.mkdir(changesDir, { recursive: true, mode: 0o700 });
		const scratch = await fs.mkdtemp(join(changesDir, ".run-"));
		try {
			const workspace = join(prepared.jobDir, "workspace");
			const made = await clone({ folder: prepared.workspace, sha: prepared.sha, workspace, scratch, item: task.item, work: task.uncommitted ? task.work : null, onto: task.run.on === "change" ? changesDir : null });
			if (made.refused) {
				await fs.rm(scratch, { recursive: true, force: true });
				return policy(made.refused);
			}
			log("folder_task_copied", { item: task.item, n: task.run.n, files: made.start.size, uncommitted: made.copied, ...(made.without > 0 && { without: made.without }) });
			return { ...prepared, workspace, folder: prepared.workspace, folderTask: { item: task.item, n: task.run.n, scratch, start: made.start, gitlinks: made.gitlinks } };
		} catch (error) {
			await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
			throw error;
		}
	}

	/** The bytes a file had when the run began: from the commit, or from the folder while it still holds them. */
	const oldOf = ({ scratch }, folder) => {
		const own = gitOver(join(scratch, "own", "git"), join(scratch, "own", "home"));
		const same = (bytes, sha256) => bytes !== null && createHash("sha256").update(bytes).digest("hex") === sha256;
		return async (path, sha256) => {
			const blob = await own(["cat-file", "blob", `refs/pi-dispatch/head:${path}`]).catch(() => null);
			if (blob?.code === 0 && same(blob.stdout, sha256)) return blob.stdout;
			const open = await openPlain(join(folder, ...path.split("/")), fs).catch(() => null);
			if (open === null) return null;
			try {
				const bytes = open.stat.size > 8 * 1024 * 1024 ? null : await open.handle.readFile();
				return same(bytes, sha256) ? bytes : null;
			} finally {
				await open.handle.close();
			}
		};
	};

	/** What the run wrote for the person: plain text of its own outbox, this worker's secrets out of it, or null. */
	async function saidOf(prepared) {
		const open = prepared.outboxDir ? await openPlain(join(prepared.outboxDir, FOLDER_SAID_FILE), fs).catch(() => null) : null;
		if (open === null) return null;
		try {
			const bytes = Buffer.alloc(Math.min(Number(open.stat.size), SAID_READ_BYTES));
			const { bytesRead } = await open.handle.read(bytes, 0, bytes.length, 0);
			const text = bytes.subarray(0, bytesRead).toString("utf8").replace(/\r\n?/g, "\n").replace(/(?![\n\t])\p{Cc}/gu, "");
			return cutBytes(redactAsRead(text, redact).trim(), FOLDER_SAID_BYTES);
		} finally {
			await open.handle.close();
		}
	}

	/** After the container, before anything of the job is removed. Never throws: the run is over either way. */
	async function collect({ job, prepared, containerRan = false, completed = false }) {
		const run = prepared?.folderTask;
		if (!run) return null;
		try {
			if (!containerRan) return null;
			const said = await saidOf(prepared).catch(() => null);
			let kept;
			try {
				kept = await keep({ root: changesDir, item: run.item, n: run.n, host, workspace: prepared.workspace, start: run.start, gitlinks: run.gitlinks, oldOf: oldOf(run, prepared.folder), partial: !completed, at: now() });
			} catch (error) {
				log("folder_change_unkept", { item: run.item, n: run.n, code: codeOf(error) });
				kept = { unkept: true };
			}
			const written = await tasks.step(run.item, (t) => changeStep(t, run.n, { change: kept.change ?? null, said, unkept: kept.unkept === true }));
			log("folder_change_kept", { item: run.item, n: run.n, files: kept.change?.files ?? 0, blocked: kept.change?.blocked.length ?? 0, written: written !== null });
			return written;
		} catch (error) {
			log("folder_task_uncollected", { item: run.item, code: codeOf(error) });
			return null;
		} finally {
			await fs.rm(run.scratch, { recursive: true, force: true }).catch(() => {});
		}
	}

	/** Pi asked: the task waits on it. Throws where Valkey did not answer; `ended` and the question's own check say it again. */
	async function asked({ job, record }) {
		const own = folderTaskOfJob(job);
		if (own !== null) await tasks.step(own.item, (t) => questionStep(t, own.n, { id: record.id, generation: record.generation }));
	}

	/** Its paused run read the answer and goes on: the task waits on nothing, and is not to be dropped under it. Throws as `asked`. */
	async function read({ item, record }) {
		await tasks.step(item, (t) => questionOverStep(t, { id: record.id, generation: record.generation }));
	}

	/** Its worker died while its sandbox waited, so what it changed was never looked at. Throws where Valkey did not answer. */
	async function lost({ job }) {
		const own = folderTaskOfJob(job);
		if (own !== null) await tasks.step(own.item, (t) => lostStep(t, own.n));
	}

	/** The run's record is written. Only the last one ends it: an attempt the queue tries again is not the end, and says only that it ran. Never throws. */
	async function ended({ job, record, final }) {
		const own = folderTaskOfJob(job?.data);
		if (own === null) return;
		const ran = Number.isSafeInteger(record.exitCode) && record.reason !== NEVER_STARTED;
		const question = record.question?.role === "ask" ? record.question : null;
		try {
			if (final !== true) return void (ran && (await tasks.step(own.item, (t) => ranStep(t, own.n))));
			await tasks.step(own.item, (t, at) => {
				const over = endedStep(t, own.n, { at, outcome: record.outcome, reason: record.reason, ran });
				return question === null ? over : questionStep(over ?? t, own.n, question) ?? over;
			});
		} catch (error) {
			// Its host ends it by the job itself (folder-task-taker.mjs `follow`).
			log("folder_task_unended", { item: own.item, code: codeOf(error) });
		}
	}

	return { stands, words, copy, collect, asked, read, lost, ended };
}
