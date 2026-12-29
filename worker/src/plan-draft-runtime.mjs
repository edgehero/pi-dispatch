/**
 * The job that drafts the tasks of a goal (issue #1707, `DES-TASK-DRAFT`, `INT-PLAN-DRAFTS`): a person's goal, with the folders and the READMEs of its project's repositories in, up to 8 tasks
 * out. What may be asked for and how it is kept is plan-draft.mjs'.
 *
 * IT IS A TASK'S DRAFT ABOUT SEVERAL TASKS, as a proposal of parts is one about parts (parts-draft-runtime.mjs, which says why): `{ kind: "task-draft", taskDraft: { id, plan: true } }`. So it has
 * no forge token, no package, no MCP server, no secret and no tool, no slot, one attempt, the whole cap reserved before the first token, and a result that counts only by the digest the runner
 * signed. Its workspace is empty: all it reads is one file this worker writes, with this worker's secrets out. It counts on the project and on the first of the repositories it reads.
 *
 * A repository that could not be read is left out, and the record names those it was made from. With none of them read nothing is bought.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { formatMicros } from "./money.mjs";
import { readPartsRepository } from "./parts-draft-read.mjs";
import { PLAN_DRAFT_MINUTES, planDraftAsk, planDraftDigest, proposedTasksOf } from "./plan-draft.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { draftCostOf, draftNeverRan, draftWhyOf } from "./task-draft-runtime.mjs";
import { TASK_DRAFT_KIND, isPlanDraft, isTaskDraftId } from "./task-draft-ref.mjs";
import { redactAsRead } from "./unseen.mjs";
import { readWatchOutput } from "./watch-runtime.mjs";

export const PLAN_DRAFT_INPUT = "plan-draft.json";
export const PLAN_DRAFT_OUTPUT = "plan-draft.json";
const OUTPUT_BYTES = 65_536;
const policy = (reason) => ({ outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false });

/** What the job reads, whole: the one place that says it. */
export const planDraftInput = ({ project, goal, today, by, repositories }) => ({ version: 1, project, goal, today, by, repositories: repositories.map(({ key, name, folders, readme }) => ({ key, name, folders, readme })) });

/**
 * The runtime. `drafts` is `makePlanDrafts`'s; `projects()` this host's projects.json; `capMicros` the cap of a deployment's draft (`taskDraftCap`); `mint(repo, kind)` a token that reads one
 * repository and `remoteUrlFor(repo, kind)` its clone URL; `redact` this worker's redactor.
 */
export function makePlanDraftRuntime({ drafts, projects, capMicros, mint, remoteUrlFor, redact, host = "worker", read = readPartsRepository, fs = nodeFs, now = Date.now, log = () => {} }) {
	const refOf = (data) => (isPlanDraft(data) && isTaskDraftId(data.taskDraft.id) ? data.taskDraft.id : null);
	const end = async (id, next) => {
		const written = await drafts.end(id, next);
		log("plan_draft_ended", { draft: id, state: next.state, ...(next.why && { why: next.why }), written });
	};

	/** At pickup: `{ data }`, or `{ result }` for one that buys nothing. */
	async function resolve(data) {
		const id = refOf(data);
		if (id === null) return { result: policy("task-draft-invalid") };
		const draft = await drafts.read(id);
		if (draft === null || draft.state !== "pending") return { result: policy("task-draft-not-needed"), ...(draft && { project: draft.project }) };
		const entry = (projects() ?? []).find((p) => p?.id === draft.project);
		// The project the person saw: a task may name only a repository that is the project's when it is confirmed.
		if (capMicros <= 0 || entry === undefined || planDraftDigest(planDraftAsk(entry, { goal: draft.goal, by: draft.day ?? null })) !== draft.same) {
			await end(id, { state: "failed", why: "changed", reason: "task-draft-not-needed", costMicros: 0 });
			return { result: policy("task-draft-not-needed"), project: draft.project };
		}
		const taskDraft = { id, plan: true };
		// In memory alone, as a task draft's is: a deferral that persists this job writes the id.
		Object.defineProperty(taskDraft, "input", { value: { project: draft.project, member: draft.members[0], members: draft.members, name: entry.name ?? draft.project, goal: draft.goal, by: draft.day ?? null } });
		return { data: { kind: "local", purpose: TASK_DRAFT_KIND, provider: draft.provider, model: draft.model, models: [`${draft.provider}/${draft.model}`], maxCostUsd: formatMicros(Math.min(draft.capMicros, capMicros)), maxTurns: 1, maxMinutes: PLAN_DRAFT_MINUTES, packages: false, github: false, taskDraft } };
	}

	/** One repository as the model is shown it, or null where its files could not be read. */
	async function repositoryOf(id, member) {
		const { kind, repo } = memberRepo(member);
		const got = await Promise.resolve().then(async () => read({ remoteUrl: remoteUrlFor(repo, kind), token: await mint(repo, kind) })).catch(() => ({ state: "unread", why: "refused" }));
		if (got.state !== "read") {
			log("plan_draft_repository_unread", { draft: id, why: got.why ?? got.state });
			return null;
		}
		// A line that held one of this worker's secrets is left out whole: what a redactor wrote in its place names nothing.
		return { member, name: repo, folders: got.folders.filter((text) => redactAsRead(text, redact) === text), readme: got.readme === null ? null : redactAsRead(got.readme, redact) || null };
	}

	/** The job folder: an empty workspace and the one file the runner drafts from. The rules and the message are the runner's. */
	async function prepare(job, { jobDir }) {
		const input = job.taskDraft?.input;
		if (!input) return policy("task-draft-invalid");
		const [workspace, outboxDir] = [join(jobDir, "workspace"), join(jobDir, "outbox")];
		fs.mkdirSync(workspace, { recursive: true });
		fs.mkdirSync(outboxDir, { recursive: true });
		const found = (await Promise.all(input.members.map((member) => repositoryOf(job.taskDraft.id, member)))).filter((r) => r !== null);
		if (found.length === 0) return policy("task-draft-repository-unread");
		const repositories = found.map((r, i) => ({ key: `repo-${i + 1}`, ...r }));
		Object.assign(input, { repositories });
		fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
		fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: TASK_DRAFT_KIND }), { mode: 0o444 });
		// The goal is the person's words, held to no key when they were kept; this worker's own secrets are taken out here once more, as from everything a model reads.
		const said = planDraftInput({ project: input.name, goal: redactAsRead(input.goal, redact), today: new Date(now()).toISOString().slice(0, 10), by: input.by, repositories });
		fs.writeFileSync(join(jobDir, PLAN_DRAFT_INPUT), `${JSON.stringify(said)}\n`, { mode: 0o444 });
		return { workspace, jobDir, outboxDir, sha: null, materialised: [], workspaceReadOnly: true };
	}

	/** In the processor, past every gate that can defer the job and before every reserve: whether this pickup may buy it. */
	async function begin(job) {
		const id = refOf(job);
		return id !== null && (await drafts.begin(id, host)) !== null;
	}

	/** After a container that completed: the tasks, or that there are none. A run that did not complete ends in `refused`. */
	async function collect({ job, prepared, completed = false, usage = null, pastBound = false }) {
		const id = refOf(job);
		if (id === null || completed !== true) return null;
		const cost = draftCostOf(usage);
		if (pastBound === true) {
			await end(id, { state: "failed", why: "bound", ...cost });
			return { drafted: false };
		}
		const { repositories, goal, by } = job.taskDraft.input;
		let tasks = null;
		try {
			const text = readWatchOutput(join(prepared.outboxDir, PLAN_DRAFT_OUTPUT), OUTPUT_BYTES, fs);
			if (createHash("sha256").update(text).digest("hex") === prepared.answerDraftDigest) {
				const said = JSON.parse(text);
				const clean = (v) => (typeof v === "string" ? redactAsRead(v, redact) : v);
				tasks = proposedTasksOf({ ...said, tasks: said.tasks.map((t) => ({ ...t, title: clean(t.title), text: clean(t.text), done: t.done.map(clean) })) }, { repositories, goal, by });
			}
		} catch {}
		await end(id, tasks === null ? { state: "failed", why: "no-draft", ...cost } : { state: "drafted", tasks, read: repositories.map((r) => r.member), ...cost });
		return { drafted: tasks !== null };
	}

	/** The job ended some other way: refused at a gate, stopped, or thrown (`result` the error). Its one attempt is over. */
	async function refused(data, result) {
		const id = refOf(data);
		if (id === null) return;
		const reason = typeof result?.reason === "string" ? result.reason : "worker-error";
		// A pickup that found nothing to buy says nothing of the one that did.
		if (reason === "task-draft-not-needed") return;
		// The image's runner could not read what this worker wrote: one of the two is older than the other.
		const why = reason === "task-draft-invalid" ? "image" : draftWhyOf(reason);
		await end(id, { state: "failed", why: result?.tokens?.boundExceeded > 0 ? "bound" : why, reason, ...(draftNeverRan(reason, result) ? { costMicros: 0 } : draftCostOf(result?.tokens)) });
	}

	return { resolve, prepare, begin, collect, refused };
}
