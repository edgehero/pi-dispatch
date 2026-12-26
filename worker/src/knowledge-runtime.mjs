/**
 * A job's two switches of a project's knowledge (issue #1317, `REQ-PROJECT-KNOWLEDGE`): what it is told, and what it may propose. The
 * processor calls this at its own moments and holds no rule of it.
 *
 * WHICH JOBS. A run of a trigger whose LIVE entry says so (`makeFindKnowledge`), in a project, and nothing else:
 *
 *   a chained child, a job a dispatcher or a workflow started, a managed fork, a watch investigation, a folder's task: neither.
 *       Nobody switched it on for them, and what a parent wrote must not decide what its child is told
 *   a merge review, an answer draft, a council, a drafted task: neither. Each reads what its own contract names. Drafts and
 *       councils read the standing answers their own way, with the stale ones held back the same (`fresh`)
 *   a resident: neither. It is no job, and its tools reach no file of one. What it proposes goes another way, by a switch of its own entry
 *       (resident-notes.mjs), and nothing ever gives it the file
 *   a pull request from another repository, or one whose head could not be read: neither. That run reads a stranger's text, which
 *       is not told the project's words and does not write to its operator
 *
 * NOTHING HERE FAILS A RUN. What could not be read is said in the run's record (`KNOWLEDGE_SKIPPED`, knowledge-record.mjs), and the job runs without it.
 */
import * as nodeFs from "node:fs";
import { isAbsolute, join } from "node:path";
import { freshnessOf } from "./knowledge.mjs";
import { answersFor, KNOWLEDGE_FILE, KNOWLEDGE_SENTENCE, knowledgeFor } from "./knowledge-file.mjs";
import { commitFiles } from "./commit-files.mjs";
import { collectNotes } from "./knowledge-collect.mjs";
import { folderTaskOfJob } from "./local-item.mjs";
import { memberScopeOf } from "./projects.mjs";

const NO_LOOKS = new Map();

/** A kind of run neither switch is for, whatever its trigger says. Derived jobs are left out by the finder: they are no trigger's run. */
const apart = (job) => job.answerDraft || job.council || job.taskDraft || job.fixDraft || job.questionGrouping || job.modelPoolCheck || job.dispatcherDecision || job.workflowStep || job.mergeReview || job.mergeGate || job.purpose === "merge-review" || job.command || folderTaskOfJob(job) !== null;

/** The job's own repository or folder as a source names it: `{ repo }` or `{ folder }`, or null. */
export function memberFields(job) {
	const member = memberScopeOf(job);
	return typeof member !== "string" || member === "" ? null : isAbsolute(member) ? { folder: member } : { repo: member };
}

/**
 * `find(job)` is `makeFindKnowledge`'s, `looks` and `notes` the two stores, `projects()` this host's projects as they are now. `fresh(answers)` is what drafts and councils read by.
 */
export function makeKnowledgeRuntime({ find, looks, notes, projects, now = Date.now, fs = nodeFs, filesOf = commitFiles, log = () => {} }) {
	/** The looks the answers need: none of them where no answer names a source, so a deployment without sources asks Valkey nothing. */
	const looksFor = (answers) => (answers.some((answer) => answer.sources !== undefined) ? looks.read() : Promise.resolve(NO_LOOKS));
	const runtime = {
		/** The answers nothing holds back (`freshnessOf`). Throws where the looks cannot be read: who asks then knows nothing, and waits. */
		async fresh(answers) {
			const read = await looksFor(answers);
			return answers.filter((answer) => freshnessOf(answer, read, { now: now(), projects: projects() ?? null }).stale === false);
		},
		/**
		 * The job with its switches as the live file has them, and never as the queue does: `{ job, answers, facts }`. `job.proposeNotes`
		 * is what the image and the container are asked by, and stands on the job in this process alone.
		 */
		switches(job) {
			const { knowledge: _k, proposeNotes: _p, ...own } = job;
			if (apart(own)) return { job: own, answers: null, facts: {} };
			const live = find(own);
			if (live.skipped) return { job: own, answers: null, facts: { knowledge: { skipped: live.skipped } } };
			return { job: live.proposeNotes === true ? { ...own, proposeNotes: true } : own, answers: live.knowledge === true ? live.answers : null, facts: {} };
		},
		/** Why this very run gets neither, or null: no project, or a pull request of a stranger's. `readHead` asks the forge for its head repository. */
		async apartBecause(job, { project, readHead }) {
			if (typeof project !== "string" || memberFields(job) === null) return "no-project";
			if (job.kind === "local" || job.target?.type !== "pull_request") return null;
			let head;
			// Not a retry, as a secret bundle's check is: the run is worth the same without this, so what is not known is a stranger's.
			try { head = await readHead(); } catch { return "head-unverified"; }
			if (typeof head?.headRepo !== "string" || typeof job.repo !== "string") return "head-unverified";
			return head.headRepo.toLowerCase() === job.repo.toLowerCase() ? null : "fork";
		},
		/** What the job is told: `{ text, facts }`. */
		async told(job, answers, { project, redact }) {
			const own = answersFor(answers, { project, member: memberScopeOf(job) });
			let read;
			try { read = await looksFor(own); } catch { return { text: null, facts: { skipped: "state-unread" } }; }
			const { text, given, stale, left } = knowledgeFor(own, { looks: read, projects: projects() ?? null, now: now(), redact });
			return { text, facts: { given, stale, left } };
		},
		/** The job as it is prepared: with the fixed sentence where its trigger's own words stand, for a job that is told something. */
		named(job, text) {
			if (text === null) return job;
			// A cron run on a repository, and a folder's, have their task there; every other forge job its trigger's instructions.
			const field = job.kind === "local" || job.cron === true ? "task" : "instructions";
			const words = typeof job[field] === "string" && job[field].trim() !== "" ? `${job[field]}\n\n` : "";
			return { ...job, [field]: `${words}${KNOWLEDGE_SENTENCE}` };
		},
		/** The file, beside the job's other inputs. A throw is this host's disk, before anything is spent, and the job is tried again. */
		write(prepared, text) {
			fs.writeFileSync(join(prepared.jobDir, KNOWLEDGE_FILE), text, { mode: 0o444, flag: "wx" });
		},
		/** Before the container: an outbox for a forge job, which has none, and the commit's own files, which a source is judged by. */
		async proposing(prepared) {
			const outboxDir = prepared.outboxDir ?? join(prepared.jobDir, "outbox");
			if (prepared.outboxDir === undefined) fs.mkdirSync(outboxDir, { recursive: true });
			const files = await filesOf(prepared.workspace, prepared.sha);
			return { prepared: { ...prepared, outboxDir }, files };
		},
		/** After it: what the run proposed, kept. Never throws. */
		collect: ({ job, prepared, files, project, runId }) => collectNotes({ outboxDir: prepared.outboxDir, project, member: memberFields(job), runId, files, redact: prepared.questionRedact, store: notes, fs, log }),
	};
	return runtime;
}
