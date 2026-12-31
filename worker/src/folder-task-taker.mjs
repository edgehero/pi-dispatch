/**
 * The machine that has a folder takes its tasks (issue #1358, `DES-FOLDER-TASK`). The console keeps a task (folder-tasks.mjs) and
 * says it is asked for; a worker whose own projects.json names the folder, and that has it on its disk, puts the run in line.
 *
 * IT IS HELD TO WHAT `run-enqueue` IS HELD TO, at this host and at this moment: the folder under `PI_DISPATCH_RUN_ROOTS`, a commit to
 * work from, the skill in that commit saying `ai-trigger: allow`, and the hour's allowance, which is counted last and once, past every
 * reason to refuse. A person's uncommitted work is no reason here, since the run works on a copy.
 *
 * ONE HOST, ONE JOB. The task goes from `asked` to `queued` in one compare and set, and only who did that adds the job, under an
 * id made of the task and the run. A host that stops between the two leaves a run with no job, which is said (`gone`); it is never
 * added later, when a person may have taken it out of the line.
 *
 * THE HOST THAT HAS THE FOLDER AND THE LOGIN TAKES IT (issue #1605). The run that goes on with an answer keeps the login and the payer of the run
 * that asked, which its pickup reads off the question's record; a login lives on one machine, and a run in line here stays here. So a host
 * without that login leaves the run, and where no host has both it is over with why (`login`), and its answer goes back.
 *
 * AN ANSWER MAKES THE NEXT RUN HERE (issue #1474). The answer is on the question's record and nowhere else; the task names the question.
 * Each look compares the two and does the one step that is missing: a run for an answer that has none, the answer given back where that
 * run never started, the question off the task once it is over. Any host may, since a step is one compare and set and its run is taken
 * by a host that has the folder. So a console that stops right after the answer, or a host that stops right after the step, loses nothing.
 *
 * PI'S DRAFT OF A TASK on a folder (task-draft-runtime.mjs) is put in line here as well, by one host that has the folder: what it reads is there.
 *
 * IT ALSO DOES WHAT IS LEFT TO THE FOLDER'S HOST: the Apply a person confirmed and the putting back of what one kept, the end of a run
 * whose job is gone or ended unsaid, and taking away the files of a change whose task is closed, which are a person's and not kept
 * longer than the task is open, and what Apply kept once its seven days are over (folder-kept.mjs).
 */
import * as nodeFsp from "node:fs/promises";
import { join } from "node:path";
import { DISPATCH_RUN_COUNT_SCRIPT, DISPATCH_RUN_TTL_SECONDS, dispatchRunHourKey, folderUnderRoots } from "./dispatch-run.mjs";
import { readFlowGate } from "./flow-gate.mjs";
import { changeDirOf } from "./folder-change.mjs";
import { headOf } from "./folder-git.mjs";
import { makeServesFolder } from "./folder-look.mjs";
import { journalsOpen, sweepJournals } from "./folder-apply.mjs";
import { sweepKept } from "./folder-kept.mjs";
import { FOLDER_KEPT_MS, FOLDER_TASK_ASK_MS, answerBaseGone, answeredStep, changeHostOf, endedStep, folderMember, folderTaskJobId, folderTaskPending, questionOverStep, questionStep, queuedStep } from "./folder-tasks.mjs";
import { localRepoProblem } from "./git-dirty.mjs";
import { FOLDER_TASK_MOVED_REASON, localItemOf } from "./local-item.mjs";

export const FOLDER_TASKS_TICK_MS = 2_000;
/** How long a host that may not start a run leaves it to one that may. */
export const FOLDER_TASK_AGREE_MS = 10_000;
/** How long one whose folder is here and whose login is not leaves it to a machine that has both: as long as any machine is waited for, but for the moment to say why. */
export const FOLDER_TASK_LOGIN_MS = FOLDER_TASK_ASK_MS - 30_000;
/** How often a run in line is looked up, by its own host and by another, and how long a job may be unseen before that is said. */
export const FOLDER_TASK_LOOK_MS = 10_000;
export const FOLDER_TASK_FAR_LOOK_MS = 60_000;
export const FOLDER_TASK_UNSEEN_MS = 30_000;
/** How often the files of closed tasks are looked for, and how long a copy that was being made is left alone. */
export const FOLDER_CHANGES_SWEEP_MS = 30_000;
export const FOLDER_SCRATCH_KEPT_MS = 24 * 60 * 60_000;

const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");
/** What the run's job says: where, with which skill and on what; never a word of the task's, which the worker reads at the start. */
export const folderTaskJobFields = (task) => ({ kind: "local", folder: task.folder, flow: task.flow, ...(task.options ?? {}), folderTask: { item: task.item, n: task.run.n, ...(task.pictures !== undefined && { pictures: task.pictures.length }) }, ...(task.pauseHours !== undefined && { pauseHours: task.pauseHours }), ...(task.run.question && { questionContinuation: task.run.question }) });

/**
 * The taker. `tasks` is `makeFolderTasks`'s; `projects()` this host's projects.json; `roots` and `perHour` its run roots and hourly
 * allowance; `count(key, ttl)` counts one start and returns the hour's count; `queueName` the queue this host's folders go on;
 * `enqueue(queue, fields, jobId)` adds the job; `jobOf(queue, jobId)` `{ state, finishedAt, outcome, reason }`, or null where there is
 * none; `settleApply(task)` does an Apply or a putting back a person asked for, (folder-apply-operation.mjs), and `resumeApply(rows)` first ends
 * what this host was writing when it stopped;
 * `pictures` is `makeTaskPictures`'s (issue #1697); `changesDir` where this host keeps the changes; `drafts` the store of pi's drafts (task-draft.mjs) and `enqueueDraft(queue, { id, pictures })` adds the one job
 * of one; `loginHere(fields, jobId, { queuedAt })` whether this host keeps the login its run is held to (login-runs.mjs); `questions()` is the question runtime's `{ read(id), giveBack(jobData, jobId, reason) }`, or null until there is one. One look at a time, and `tick` never throws.
 */
export function makeFolderTaskTaker({ tasks, host = "worker", projects, roots, perHour, count, queueName, enqueue, jobOf, settleApply = async () => {}, resumeApply = async () => {}, changesDir, pictures = null, drafts = null, enqueueDraft = async () => {}, questions = () => null, loginHere = async () => true, repoProblem = localRepoProblem, flowGate = readFlowGate, head = headOf, now = Date.now, fs = nodeFsp, log = () => {} }) {
	let timer = null;
	let looking = false;
	let stopped = false;
	let failing = false;
	let swept = -Infinity;
	const looked = new Map();
	const drafted = new Set();

	const has = makeServesFolder({ projects, fs });

	/** Why this host may not start the run, or null. Nothing is counted here. */
	async function refusal(task) {
		if (!folderUnderRoots(task.folder, roots)) return "run-roots";
		if (perHour === 0) return "allowance";
		if (repoProblem(task.folder) !== null) return "no-repo";
		const sha = await head(task.folder);
		if (sha === null) return "no-repo";
		const { gate } = await flowGate({ folder: task.folder, flow: task.flow, sha });
		return gate === "allow" ? null : gate === "no-skill" ? "no-skill" : "not-allowed";
	}

	const end = async (task, fields) => {
		const ended = await tasks.step(task.item, (t, at) => endedStep(t, task.run.n, { at, ...fields }));
		if (ended !== null) log("folder_task_ended", { item: task.item, n: task.run.n, ...(fields.why && { why: fields.why }) });
		return ended;
	};

	async function take(task, at) {
		const keeper = changeHostOf(task);
		if ((keeper !== null && keeper !== host) || !(await has(task))) return;
		const why = await refusal(task);
		if (why !== null) return at - Date.parse(task.run.at) < FOLDER_TASK_AGREE_MS ? undefined : void (await end(task, { why }));
		const jobId = folderTaskJobId(task.item, task.run.n);
		if (!(await loginHere(folderTaskJobFields(task), jobId, { queuedAt: at }))) return at - Date.parse(task.run.at) < FOLDER_TASK_LOGIN_MS ? undefined : void (await end(task, { why: keeper === null ? "login" : "change-login" }));
		// Issue #1697: its pictures are kept as long as its runs from here on, before one of them starts. Not said by Valkey: the next look tries again.
		if (task.pictures !== undefined) {
			const kept = pictures === null ? { error: "unwired" } : await pictures.attach(task.item, task.pictures);
			if (kept.error !== undefined) return void log("folder_task_pictures_unwritten", { item: task.item, code: kept.error });
		}
		const mine = await tasks.step(task.item, (t, when) => (t.run.n === task.run.n ? queuedStep(t, { host, jobId, queue: queueName, at: when }) : undefined));
		if (mine === null) return;
		if ((await count(dispatchRunHourKey(now()), DISPATCH_RUN_TTL_SECONDS)) > perHour) return void (await end(mine, { why: "allowance" }));
		try {
			await enqueue(queueName, folderTaskJobFields(mine), jobId);
		} catch (error) {
			// Whether it came in line or not: a job of a run that is over starts nothing (folder-task-runtime.mjs `stands`).
			log("folder_task_unqueued", { item: task.item, code: codeOf(error) });
			return void (await end(mine, { why: error?.code === "invalid" ? "settings" : "gone" }));
		}
		log("folder_task_queued", { item: task.item, jobId });
	}

	/**
	 * The drafts on this host's folders that wait for a machine, each put in line once: by the one host that claimed it, under its own id, so one that
	 * stopped in between adds the same job again. A host that may start nothing there leaves it to one that may, then takes it, so its end says why.
	 */
	async function draft() {
		if (drafts === null || !(projects() ?? []).some((p) => (p?.members ?? []).some((m) => folderMember(m) !== null))) return;
		for (const d of await drafts.waiting()) {
			try {
				if (stopped || drafted.has(d.id) || !(await has({ project: d.project, folder: d.member }))) continue;
				if ((!folderUnderRoots(d.member, roots) || perHour === 0) && d.waited < FOLDER_TASK_AGREE_MS) continue;
				if (!(await drafts.claim(d.id, host))) continue;
				await enqueueDraft(queueName, { id: d.id, pictures: d.pictures !== undefined });
				drafted.add(d.id);
				log("task_draft_queued", { draft: d.id });
			} catch (error) {
				// One that cannot be put in line now holds up no other, and the next look tries it again.
				log("task_draft_unqueued", { draft: d.id, code: codeOf(error) });
			}
		}
	}

	/** What the task's question and the task do not say of each other yet, for a task whose run is over. */
	async function reconcile(task) {
		const store = questions();
		if (store === null || task.question === undefined) return;
		const got = await store.read(task.question.id);
		if (!got.ok || got.newer === true) return;
		const [record, question] = [got.record, task.question];
		const over = () => tasks.step(task.item, (t) => (t.run.n === task.run.n && t.run.state === "ended" ? questionOverStep(t, question) : undefined));
		// One asked again by a run whose word did not reach the task is still this task's, and says so at its next look.
		if (record === null || record.generation < question.generation || !["open", "answered", "claimed"].includes(record.state)) return void (await over());
		if (record.state === "open") return;
		const { continuation, startedAt, base, by } = record.answer;
		if (record.state === "claimed" && startedAt !== undefined) return void (await over());
		const next = folderTaskJobId(task.item, task.run.n + 1);
		let why = FOLDER_TASK_MOVED_REASON;
		if (record.state === "answered" && continuation === next) {
			const asked = { id: record.id, generation: record.generation };
			// By the step that tells a task of its question, which keeps whose change the run that asked left out (`left`).
			const made = await tasks.step(task.item, (t, at) => answeredStep(questionStep(t, task.run.n, asked) ?? t, task.run.n, { question: asked, base, by, at }));
			if (made !== null) return void log("folder_task_answered", { item: task.item, n: made.run.n });
			// Somebody else's step came first, which the next look reads; else the task is not what the answer was given for any more.
			const now = await tasks.read(task.item);
			if (now === null || now.closed || now.run.n !== task.run.n || now.run.state !== "ended") return;
			if (answerBaseGone(now, task.run.n, base)) why = "folder-change-misfit";
		}
		// The run that was to go on with it is over and never started, or can never be made. Its own end says so first, where it had one: of a login by the word its pickup has for it.
		const ended = ["login", "change-login"].includes(task.run.why) ? "auth-connection-missing" : task.run.why === "change" ? "no-host" : task.run.why ?? task.run.reason ?? "container-never-started";
		const given = await store.giveBack({ questionContinuation: question }, continuation, continuation === task.run.jobId || continuation === folderTaskJobId(task.item, task.run.n) ? ended : why);
		if (given.ok) log("folder_task_question_back", { item: task.item, n: task.run.n });
	}

	/** A run in line whose job says nothing any more. Its own record ends it first, where it came to one. */
	async function follow(task, at) {
		const own = task.host === host;
		const key = `${task.item}/${task.run.n}`;
		if (now() - (looked.get(key) ?? -Infinity) < (own ? FOLDER_TASK_LOOK_MS : FOLDER_TASK_FAR_LOOK_MS)) return;
		looked.set(key, now());
		if (at - Date.parse(task.run.queuedAt ?? task.run.at) < FOLDER_TASK_UNSEEN_MS) return;
		const job = await jobOf(task.run.queue ?? queueName, task.run.jobId);
		if (job === null) return void (await end(task, { why: "gone" }));
		if (!["completed", "failed"].includes(job.state) || now() - (job.finishedAt ?? 0) < FOLDER_TASK_UNSEEN_MS) return;
		await end(task, { outcome: job.outcome ?? "failed", ...(job.reason && { reason: job.reason }), ...(job.outcome ? {} : { why: "gone" }) });
	}

	/** The files of changes whose task is over or gone, and copies a stopped worker left. Only names this host's store writes. */
	async function sweep() {
		if (now() - swept < FOLDER_CHANGES_SWEEP_MS) return;
		swept = now();
		// As the tasks are now: what this look itself did for them is in no row it began with.
		const rows = await tasks.rows();
		const names = await fs.readdir(changesDir).catch(() => []);
		const held = new Set(rows.filter(({ task }) => task !== null && !task.closed).map(({ item }) => item));
		// A record of a newer release is open for all this one knows.
		for (const { item, task } of rows) if (task === null) held.add(item);
		for (const name of names) {
			const at = /^([a-z0-9][a-z0-9-]{0,31})-([1-9][0-9]{0,9})$/.exec(name);
			const item = at === null ? null : localItemOf(at[1], at[2]);
			if (item !== null && !held.has(item)) {
				await fs.rm(changeDirOf(changesDir, item), { recursive: true, force: true });
				log("folder_change_removed", { item });
			} else if (/^\.(?:new|run)-/.test(name)) {
				const stat = await fs.stat(join(changesDir, name)).catch(() => null);
				if (stat !== null && now() - stat.mtimeMs > FOLDER_SCRATCH_KEPT_MS) await fs.rm(join(changesDir, name), { recursive: true, force: true });
			}
		}
		// What Apply kept of a person's own goes by its days and nothing else, by both clocks: one that ran ahead takes nothing early.
		const sure = Math.min(now(), await tasks.now());
		const taskOf = (item) => rows.find((row) => row.item === item)?.task ?? null;
		const open = new Set(await journalsOpen(changesDir, { fs }));
		const busy = (item, id) => { const kept = taskOf(item)?.kept; return open.has(item) || (kept?.id === id && ["asked", "putting"].includes(kept.state)); };
		const told = (item, id) => { const task = taskOf(item); return Math.max(0, ...[task?.kept, ...(task?.left ?? [])].filter((k) => k?.id === id).map((k) => Date.parse(k.at))); };
		for (const item of await sweepKept({ root: changesDir, now: sure, busy, told, fs })) log("folder_kept_removed", { item });
		await sweepJournals({ root: changesDir, now: sure, ms: FOLDER_KEPT_MS, fs });
	}

	const taker = {
		start() {
			if (timer === null) {
				timer = setInterval(() => void taker.tick(), FOLDER_TASKS_TICK_MS);
				timer.unref?.();
			}
			return taker;
		},
		close() {
			stopped = true;
			clearInterval(timer);
		},
		async tick() {
			if (looking || stopped) return;
			looking = true;
			try {
				const rows = await tasks.rows();
				failing = false;
				const at = rows.length > 0 ? await tasks.now() : 0;
				// First of all, and for a task whose record says nothing of it as well: a folder is never left half written.
				await resumeApply(rows).catch((error) => log("folder_task_failed", { code: codeOf(error) }));
				for (const { task } of rows) {
					if (stopped) break;
					if (task === null) continue;
					try {
						if (folderTaskPending(task) !== null && task.change?.host === host) await settleApply(task);
						if (task.closed) continue;
						if (task.run.state === "asked") await take(task, at);
						else if (task.run.state === "queued") await follow(task, at);
						else await reconcile(task);
					} catch (error) {
						log("folder_task_failed", { item: task.item, code: codeOf(error) });
					}
				}
				await draft().catch((error) => log("folder_task_failed", { code: codeOf(error) }));
				await sweep();
			} catch (error) {
				// Once for a fault that lasts, since this looks every two seconds.
				if (!failing && !stopped) log("folder_tasks_unread", { code: codeOf(error) });
				failing = true;
			} finally {
				looking = false;
			}
		},
	};
	return taker;
}
