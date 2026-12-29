/**
 * The job that proposes a project's parts (issue #1668, `DES-PROJECT-PROGRESS`): the folders, the labels and the READMEs of its repositories in, up
 * to 10 parts out. What may be asked for and how it is kept is parts-draft.mjs'.
 *
 * IT IS A TASK'S DRAFT ABOUT ANOTHER SUBJECT, and no kind of job of its own: `{ kind: "task-draft", taskDraft: { id, parts: true } }`. So it has all that
 * a draft of a task has by being one (task-draft-runtime.mjs): no forge token, no package, no MCP server, no secret and no tool, no slot, one
 * attempt, the whole cap reserved before the first token, and a result that counts only by the digest the runner signed. REJECTED: a third
 * kind of draft. Some thirty places of the worker say what a draft's job may not have, and each would be one to forget.
 *
 * Its workspace is empty: all it reads is one file this worker writes, with this worker's secrets out. It counts on the project and on the
 * first of the repositories it reads.
 *
 * A repository that could not be read is left out of the proposal, and the record names those it was made from. With none of them read nothing
 * is bought.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { formatMicros } from "./money.mjs";
import { PARTS_DRAFT_MINUTES, partsDraftAsk, partsDraftDigest, proposedPartsOf } from "./parts-draft.mjs";
import { labelNamesOf, readPartsRepository } from "./parts-draft-read.mjs";
import { PARTS_MAX, partsOf } from "./project-parts.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { draftCostOf, draftNeverRan, draftWhyOf } from "./task-draft-runtime.mjs";
import { TASK_DRAFT_KIND, isGoalsDraft, isPartsDraft, isPlanDraft, isStepsDraft, isTaskDraftId } from "./task-draft-ref.mjs";
import { redactAsRead } from "./unseen.mjs";
import { readWatchOutput } from "./watch-runtime.mjs";

export const PARTS_DRAFT_INPUT = "parts-draft.json";
export const PARTS_DRAFT_OUTPUT = "parts-draft.json";
const OUTPUT_BYTES = 32_768;
const policy = (reason) => ({ outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false });

/** What the job reads, whole: the one place that says it. */
export const partsDraftInput = ({ project, room, taken, repositories }) => ({ version: 1, project, room, taken, repositories: repositories.map(({ key, name, folders, labels, readme }) => ({ key, name, folders, labels, readme })) });

/**
 * The runtime. `drafts` is `makePartsDrafts`'s; `projects()` this host's projects.json; `capMicros` the cap of a deployment's draft (`taskDraftCap`);
 * `mint(repo, kind)` a token that reads one repository, `remoteUrlFor(repo, kind)` its clone URL and `requestFor(kind, repo)` a request that may
 * read it; `redact` this worker's redactor.
 */
export function makePartsDraftRuntime({ drafts, projects, capMicros, mint, remoteUrlFor, requestFor, redact, host = "worker", read = readPartsRepository, labelsFor = labelNamesOf, fs = nodeFs, log = () => {} }) {
	const refOf = (data) => (isPartsDraft(data) && isTaskDraftId(data.taskDraft.id) ? data.taskDraft.id : null);
	const end = async (id, next) => {
		const written = await drafts.end(id, next);
		log("parts_draft_ended", { draft: id, state: next.state, ...(next.why && { why: next.why }), written });
	};

	/** At pickup: `{ data }`, or `{ result }` for one that buys nothing. */
	async function resolve(data) {
		const id = refOf(data);
		if (id === null) return { result: policy("task-draft-invalid") };
		const draft = await drafts.read(id);
		if (draft === null || draft.state !== "pending") return { result: policy("task-draft-not-needed"), ...(draft && { project: draft.project }) };
		const entry = (projects() ?? []).find((p) => p?.id === draft.project);
		// The project the person saw: with another repository or another part there now it would be proposed what it has.
		if (capMicros <= 0 || entry === undefined || partsDraftDigest(partsDraftAsk(entry)) !== draft.same) {
			await end(id, { state: "failed", why: "changed", reason: "task-draft-not-needed", costMicros: 0 });
			return { result: policy("task-draft-not-needed"), project: draft.project };
		}
		const taskDraft = { id, parts: true };
		// In memory alone, as a task draft's is: a deferral that persists this job writes the id.
		Object.defineProperty(taskDraft, "input", { value: { project: draft.project, member: draft.members[0], members: draft.members, name: entry.name ?? draft.project, taken: partsOf(entry).map((p) => p.name) } });
		return { data: { kind: "local", purpose: TASK_DRAFT_KIND, provider: draft.provider, model: draft.model, models: [`${draft.provider}/${draft.model}`], maxCostUsd: formatMicros(Math.min(draft.capMicros, capMicros)), maxTurns: 1, maxMinutes: PARTS_DRAFT_MINUTES, packages: false, github: false, taskDraft } };
	}

	/** One repository as the model is shown it, or null where its files could not be read. Labels nobody could read are none: a part then goes by its folders. */
	async function repositoryOf(id, member) {
		const { kind, repo } = memberRepo(member);
		const got = await Promise.resolve().then(async () => read({ remoteUrl: remoteUrlFor(repo, kind), token: await mint(repo, kind) })).catch(() => ({ state: "unread", why: "refused" }));
		if (got.state !== "read") {
			log("parts_draft_repository_unread", { draft: id, why: got.why ?? got.state });
			return null;
		}
		const labels = await Promise.resolve().then(async () => labelsFor({ kind, repo, request: await requestFor(kind, repo) })).catch(() => {
			log("parts_draft_labels_unread", { draft: id });
			return [];
		});
		// A line or a label that held one of this worker's secrets is left out whole: what a redactor wrote in its place names nothing.
		const clean = (list) => list.filter((text) => redactAsRead(text, redact) === text);
		return { member, name: repo, folders: clean(got.folders), labels: clean(labels), readme: got.readme === null ? null : redactAsRead(got.readme, redact) || null, paths: got.paths };
	}

	/** The job folder: an empty workspace and the one file the runner proposes from. The rules and the message are the runner's. */
	async function prepare(job, { jobDir }) {
		const input = job.taskDraft?.input;
		if (!input) return policy("task-draft-invalid");
		const [workspace, outboxDir] = [join(jobDir, "workspace"), join(jobDir, "outbox")];
		fs.mkdirSync(workspace, { recursive: true });
		fs.mkdirSync(outboxDir, { recursive: true });
		const found = (await Promise.all(input.members.map((member) => repositoryOf(job.taskDraft.id, member)))).filter((r) => r !== null && (r.folders.length > 0 || r.labels.length > 0));
		if (found.length === 0) return policy("task-draft-repository-unread");
		const repositories = found.map((r, i) => ({ key: `repo-${i + 1}`, ...r }));
		Object.assign(input, { repositories, room: PARTS_MAX - input.taken.length });
		fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
		fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: TASK_DRAFT_KIND }), { mode: 0o444 });
		fs.writeFileSync(join(jobDir, PARTS_DRAFT_INPUT), `${JSON.stringify(partsDraftInput({ project: input.name, room: input.room, taken: input.taken, repositories }))}\n`, { mode: 0o444 });
		return { workspace, jobDir, outboxDir, sha: null, materialised: [], workspaceReadOnly: true };
	}

	/** In the processor, past every gate that can defer the job and before every reserve: whether this pickup may buy it. */
	async function begin(job) {
		const id = refOf(job);
		return id !== null && (await drafts.begin(id, host)) !== null;
	}

	/** After a container that completed: the proposal, or that there is none. A run that did not complete ends in `refused`. */
	async function collect({ job, prepared, completed = false, usage = null, pastBound = false }) {
		const id = refOf(job);
		if (id === null || completed !== true) return null;
		const cost = draftCostOf(usage);
		if (pastBound === true) {
			await end(id, { state: "failed", why: "bound", ...cost });
			return { drafted: false };
		}
		const { repositories, room, taken } = job.taskDraft.input;
		let proposed = null;
		try {
			const text = readWatchOutput(join(prepared.outboxDir, PARTS_DRAFT_OUTPUT), OUTPUT_BYTES, fs);
			if (createHash("sha256").update(text).digest("hex") === prepared.answerDraftDigest) {
				const said = JSON.parse(text);
				const clean = (v) => (typeof v === "string" ? redactAsRead(v, redact) : v);
				proposed = proposedPartsOf({ ...said, parts: said.parts.map((part) => ({ ...part, name: clean(part.name), test: clean(part.test) })) }, { repositories, room, taken, several: job.taskDraft.input.members.length > 1 });
			}
		} catch {}
		await end(id, proposed === null ? { state: "failed", why: "no-draft", ...cost } : { state: "drafted", proposed, read: repositories.map((r) => r.member), ...cost });
		return { drafted: proposed !== null };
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

/** The subjects of a draft's job behind the one runtime that the worker asks: `tasks` for a task, `parts` for a project's parts, `goals` for the goals, `plans` for the tasks of a goal and `steps` for a To do's steps. */
export function draftsBySubject({ tasks, parts, goals, plans, steps }) {
	const of = (data) => (isStepsDraft(data) ? steps : isPlanDraft(data) ? plans : isGoalsDraft(data) ? goals : isPartsDraft(data) ? parts : tasks);
	return {
		resolve: (data) => of(data).resolve(data), prepare: (job, at) => of(job).prepare(job, at), begin: (job) => of(job).begin(job),
		collect: (ended) => of(ended.job).collect(ended), refused: (data, result) => of(data).refused(data, result),
	};
}
