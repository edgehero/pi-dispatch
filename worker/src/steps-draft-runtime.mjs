/**
 * The job that writes a To do's steps anew (issue #1743, `DES-TASK-DRAFT`, `INT-STEPS-DRAFTS`): the request, the files its steps name and the text
 * of its issue in, a step a person can do where it stands out. What may be asked for and how it is kept is steps-draft.mjs'.
 *
 * IT IS A TASK'S DRAFT ABOUT A REQUEST, as a proposal of parts is one about parts (parts-draft-runtime.mjs, which says why): `{ kind: "task-draft",
 * taskDraft: { id, steps: true } }`. So it has no forge token, no package, no MCP server, no secret and no tool, no slot, one attempt, the whole
 * cap reserved before the first token, and a result that counts only by the digest the runner signed. Its workspace is empty: all it reads is
 * one file this worker writes, with this worker's secrets out. It counts on the repository the request stands in and on its project.
 *
 * WHAT IT HANDS BACK IS HELD AS A RUN'S OWN REQUEST IS: the same contract, the same scrub, the same refusal of a character nobody sees, and
 * where a command comes from is looked for here (`command-source.mjs`) and never taken from pi. The issue it reads may be a stranger's text.
 * That is so for the run that asked too, and the page says the same of both: pi wrote this, read it before you run it.
 *
 * It writes the steps into the request (`restep`, question-record.mjs), and only while that is the one the person asked about.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { withCommandSources } from "./command-source.mjs";
import { formatMicros } from "./money.mjs";
import { questionTodoOf } from "./question-record.mjs";
import { requestStepAsked, requestStepPoints, requestStepsWith } from "./request-contract.mjs";
import { scrubRequest } from "./request-fields.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { STEPS_DRAFT_MINUTES, stepsDraftMember, stepsWanted } from "./steps-draft.mjs";
import { readItemText, readNamedFiles } from "./steps-draft-read.mjs";
import { draftCostOf, draftNeverRan, draftWhyOf } from "./task-draft-runtime.mjs";
import { TASK_DRAFT_KIND, isStepsDraft, isTaskDraftId } from "./task-draft-ref.mjs";
import { redactAsRead } from "./unseen.mjs";
import { readWatchOutput } from "./watch-runtime.mjs";

export const STEPS_DRAFT_INPUT = "steps-draft.json";
export const STEPS_DRAFT_OUTPUT = "steps-draft.json";
const OUTPUT_BYTES = 65_536;
const policy = (reason) => ({ outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false });

/** What the job reads, whole: the one place that says it. */
export const stepsDraftInput = ({ request, steps, wanted, files, item }) => ({ version: 1, request, steps, wanted, files, item });

/** The item a request stands on: `{ number, change }`, or null. */
function itemOf(record) {
	const at = record.mode === "page" ? /([#!])([1-9][0-9]*)$/.exec(record.item ?? "") : null;
	if (at !== null) return { number: Number(at[2]), change: at[1] === "!" };
	const { type, number } = record.target ?? {};
	return Number.isSafeInteger(number) ? { number, change: typeof type === "string" && type !== "issue" } : null;
}

/**
 * The runtime. `drafts` is `makeStepsDrafts`'s; `questions` the question store, read and `restep`; `projects()` this host's projects.json; `capMicros`
 * the cap of such a draft (`stepsDraftCap`); `mint(repo, kind)` a token that reads one repository, `remoteUrlFor(repo, kind)` its clone URL and
 * `requestFor(kind, repo)` a request that may read it; `sourcesOf({ kind, repo, commit, commands })` where a command stands in a commit
 * (`readRepositoryCommands`); `redact` this worker's redactor.
 */
export function makeStepsDraftRuntime({ drafts, questions, projects, capMicros, mint, remoteUrlFor, requestFor, sourcesOf, redact, host = "worker", read = readNamedFiles, itemText = readItemText, fs = nodeFs, log = () => {} }) {
	const refOf = (data) => (isStepsDraft(data) && isTaskDraftId(data.taskDraft.id) ? data.taskDraft.id : null);
	const end = async (id, next) => {
		const written = await drafts.end(id, next);
		log("steps_draft_ended", { draft: id, state: next.state, ...(next.why && { why: next.why }), written });
	};
	/** The request as the person asked about it, or null once it was answered, asked again or has its steps. */
	async function asked(draft) {
		const got = await questions.read(draft.question);
		if (got.ok !== true) throw Object.assign(new Error("the request could not be read"), { code: got.error ?? got.refused });
		const { record } = got;
		if (record === null || record.state !== "open" || record.generation !== draft.generation) return null;
		const todo = questionTodoOf(record);
		return stepsDraftMember(todo) === draft.member && stepsWanted(todo).length > 0 ? { record, todo } : null;
	}

	/** At pickup: `{ data }`, or `{ result }` for one that buys nothing. */
	async function resolve(data) {
		const id = refOf(data);
		if (id === null) return { result: policy("task-draft-invalid") };
		const draft = await drafts.read(id);
		if (draft === null || draft.state !== "pending") return { result: policy("task-draft-not-needed") };
		const project = (projects() ?? []).find((p) => (p?.members ?? []).includes(draft.member))?.id;
		const its = capMicros <= 0 ? null : await asked(draft);
		if (its === null) {
			await end(id, { state: "failed", why: "changed", reason: "task-draft-not-needed", costMicros: 0 });
			return { result: policy("task-draft-not-needed"), ...(project !== undefined && { project }) };
		}
		const taskDraft = { id, steps: true };
		// In memory alone, as a task draft's is: a deferral that persists this job writes the id.
		Object.defineProperty(taskDraft, "input", { value: { ...(project !== undefined && { project }), member: draft.member, question: draft.question, generation: draft.generation, record: its.record, wanted: stepsWanted(its.todo) } });
		return { data: { kind: "local", purpose: TASK_DRAFT_KIND, provider: draft.provider, model: draft.model, models: [`${draft.provider}/${draft.model}`], maxCostUsd: formatMicros(Math.min(draft.capMicros, capMicros)), maxTurns: 1, maxMinutes: STEPS_DRAFT_MINUTES, packages: false, github: false, taskDraft } };
	}

	/** The job folder: an empty workspace and the one file the runner writes from. The rules and the message are the runner's. */
	async function prepare(job, { jobDir }) {
		const input = job.taskDraft?.input;
		if (!input) return policy("task-draft-invalid");
		const { id } = job.taskDraft;
		const { record, wanted, member } = input;
		const { kind, repo } = memberRepo(member);
		const steps = record.todo.steps;
		const [workspace, outboxDir] = [join(jobDir, "workspace"), join(jobDir, "outbox")];
		fs.mkdirSync(workspace, { recursive: true });
		fs.mkdirSync(outboxDir, { recursive: true });
		const points = wanted.map((n) => requestStepPoints(typeof steps[n - 1] === "string" ? steps[n - 1] : { do: steps[n - 1].do }));
		const names = points.flatMap((p) => (p?.kind === "file" ? [p.text] : []));
		// The newest commit also where no file is named: a command of the issue may stand in one, and the page says so.
		const got = await Promise.resolve().then(async () => read({ names, remoteUrl: remoteUrlFor(repo, kind), token: await mint(repo, kind) })).catch(() => ({ state: "unread", why: "refused" }));
		if (got.state !== "read") log("steps_draft_repository_unread", { draft: id, why: got.why ?? got.state });
		const files = (got.files ?? []).map(({ path, text }) => ({ path, text: redactAsRead(text, redact) }));
		// The issue where a step sends its reader there, to words nobody can place, or to a file that is not in the repository.
		const at = itemOf(record);
		const wantsItem = points.some((p) => p === null || p.kind !== "address") && (files.length < names.length || points.some((p) => p?.kind !== "file" && p?.kind !== "address"));
		const item = !wantsItem || at === null ? null : await Promise.resolve().then(async () => itemText({ kind, repo, ...at, request: await requestFor(kind, repo) })).catch(() => {
			log("steps_draft_item_unread", { draft: id });
			return null;
		});
		const request = { text: record.text ?? "", summary: record.request?.summary ?? null, details: (record.request?.details ?? []).map(({ title, body }) => ({ title, body })) };
		// Nothing of what the steps name could be read: whatever pi wrote then would be made up.
		if (files.length === 0 && item === null && request.details.length === 0 && request.summary === null && points.every((p) => p !== null && p.kind !== "address")) return policy("task-draft-repository-unread");
		const said = stepsDraftInput({ request, steps: steps.map(requestStepAsked), wanted, files, item: item === null ? null : { title: redactAsRead(item.title, redact), text: redactAsRead(item.text, redact) } });
		fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
		fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: TASK_DRAFT_KIND }), { mode: 0o444 });
		fs.writeFileSync(join(jobDir, STEPS_DRAFT_INPUT), `${JSON.stringify(said)}\n`, { mode: 0o444 });
		Object.assign(input, { commit: got.commit ?? null });
		return { workspace, jobDir, outboxDir, sha: null, materialised: [], workspaceReadOnly: true };
	}

	/** In the processor, past every gate that can defer the job and before every reserve: whether this pickup may buy it. */
	async function begin(job) {
		const id = refOf(job);
		return id !== null && (await drafts.begin(id, host)) !== null;
	}

	/** The record's steps with pi's in place of those it was asked for, as this worker stores a run's own, or null. */
	async function stepsFrom(said, { record, wanted, member, commit }) {
		const made = requestStepsWith(record.todo.steps, wanted, said?.steps);
		if (made.problems.length > 0) return null;
		const { kind, repo } = memberRepo(member);
		const fresh = scrubRequest({ todo: { steps: made.steps.filter((_, i) => made.from[i] === null) } }, { redact, forge: { kind, repo } })?.todo?.steps ?? [];
		// One that held a secret, or nothing but one, is what the person has already.
		if (fresh.length !== made.from.filter((n) => n === null).length || fresh.some((step) => step.lost !== undefined)) return null;
		const commands = [...new Set(fresh.flatMap((step) => (step.command === undefined ? [] : [step.command])))];
		const found = commands.length === 0 || commit === null ? null : await Promise.resolve().then(() => sourcesOf({ kind, repo, commit, commands })).catch(() => null);
		const marked = withCommandSources({ todo: { steps: fresh } }, found, commit).todo.steps;
		return { steps: made.steps.map((step, i) => (made.from[i] === null ? marked.shift() : record.todo.steps[made.from[i] - 1])), from: made.from };
	}

	/** After a container that completed: the steps in the request, or that there are none. A run that did not complete ends in `refused`. */
	async function collect({ job, prepared, completed = false, usage = null, pastBound = false }) {
		const id = refOf(job);
		if (id === null || completed !== true) return null;
		const cost = draftCostOf(usage);
		if (pastBound === true) {
			await end(id, { state: "failed", why: "bound", ...cost });
			return { drafted: false };
		}
		const { input } = job.taskDraft;
		let next = null;
		try {
			const text = readWatchOutput(join(prepared.outboxDir, STEPS_DRAFT_OUTPUT), OUTPUT_BYTES, fs);
			if (createHash("sha256").update(text).digest("hex") === prepared.answerDraftDigest) next = await stepsFrom(JSON.parse(text), input);
		} catch {}
		if (next === null) {
			await end(id, { state: "failed", why: "no-draft", ...cost });
			return { drafted: false };
		}
		const wrote = await questions.restep({ id: input.question, generation: input.generation, ...next });
		if (wrote.ok !== true) log("steps_draft_unwritten", { draft: id, code: wrote.error ?? wrote.refused ?? "unknown" });
		await end(id, wrote.ok === true ? { state: "drafted", ...cost } : { state: "failed", why: wrote.refused === undefined ? "stopped" : "changed", ...cost });
		return { drafted: wrote.ok === true };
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
