/**
 * The job that drafts a task (issue #1358 part 2, `DES-TASK-DRAFT`): a person's words and their repository's code in, a title, a
 * text, what is then true and one of the project's own automations out. What may be asked and how it is kept is
 * task-draft.mjs'.
 *
 * THE JOB. The console's confirm keeps the person's words and queues a reference, `{ kind: "task-draft", taskDraft: { id } }`. At
 * pickup it is resolved, from that record and the files as they stand, into a local job of its own, as a merge review is:
 *   - its workspace is the default branch's newest commit, fetched by the worker and mounted read only, with no `.git` in it;
 *   - it holds NO forge token, no packages, no MCP server, no secret of a trigger and no setting of the repository's: the fetch's
 *     token reads that one repository and never leaves the host, and the runner makes its few calls with no loader and no tool
 *     (image capability `taskDraft`, image/runner/src/task-draft.mjs);
 *   - it counts on the repository it reads and on its project: their windows, their money and their runs a day are a draft's too,
 *     though no slot of theirs holds it back, since a person is waiting for it;
 *   - it runs on the one model the person was told their words go to, and no other;
 *   - its cap is the one they confirmed, or the deployment's own where that is lower now; the whole of it is reserved before the
 *     first token (`CONST-BUDGET-BEFORE-TOKENS`) and given back down to what was used.
 *
 * ON A FOLDER the same job reads the folder's last commit on the machine that has it: that machine alone puts it in line
 * (folder-task-taker.mjs), checks the commit out beside the folder as a run's copy is (folder-clone.mjs) and offers the folder's own skills that
 * may be started from here in place of automations. What is not committed is not read, so none of it is in a draft.
 *
 * IT IS BOUGHT ONCE. `begin` takes the record from `pending` to `running` past every gate that can defer the job and right before
 * the reserve; only the pickup that did so goes on. One attempt, and a job picked up again after a worker died finds it
 * running: it buys nothing, and the record says that the first one's cost is not known.
 *
 * WHAT IT HANDS BACK is read only off the digest the runner signed on its exit line, as an answer draft's is, then strictly
 * (`draftOf`), with this worker's secrets out, and is kept on the record. Nothing is written on a forge, to a file or to a queue.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { basename, join } from "node:path";
import { checkOutHead } from "./folder-clone.mjs";
import { folderMember } from "./folder-tasks.mjs";
import { createAskpassHelper, defaultHostGit, hardenedCloneArgs, hostCloneEnvironment } from "./host-clone.mjs";
import { formatMicros } from "./money.mjs";
import { taskAutomationsOf } from "./new-task.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { TASK_DRAFT_MINUTES, draftOf } from "./task-draft.mjs";
import { TASK_DRAFT_KIND, isTaskDraft, isTaskDraftId } from "./task-draft-ref.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { taskPictureName } from "./task-pictures.mjs";
import { redactAsRead } from "./unseen.mjs";
import { readWatchOutput } from "./watch-runtime.mjs";

export const TASK_DRAFT_INPUT = "task-draft.json";
export const TASK_DRAFT_OUTPUT = "task-draft.json";
/** What a job image says that shows a draft's model the pictures of its task (issue #1697). Without it the draft is made from the words, and says so. */
export const TASK_DRAFT_PICTURES_CAPABILITY = "taskDraftPictures";
/** The reasons this runtime ends a job with, before it costs anything (reason-catalog.mjs words them). */
export const TASK_DRAFT_REASONS = Object.freeze(["task-draft-invalid", "task-draft-not-needed", "task-draft-repository-unread"]);
const GIT_MS = 120_000;
const OUTPUT_BYTES = 16384;
const policy = (reason) => ({ outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false });

const BUDGET = new Set(["over-budget", "soft-hold", "daily-token-cap", "dollar-cap", "allocation-cap", "scope-cap", "project-cap", "envelope-mismatch"]);
const MODEL = /^(?:auth-|subscription-|model-|provider-)/;
/** The draft's own word for how its job ended (`TASK_DRAFT_WHY`). */
export function draftWhyOf(reason) {
	if (reason === "cost-cap") return "cap";
	if (BUDGET.has(reason)) return "budget";
	if (reason === "task-draft-repository-unread") return "repository";
	if (typeof reason === "string" && reason.startsWith("job-image-")) return "image";
	return typeof reason === "string" && MODEL.test(reason) ? "model" : "stopped";
}

/**
 * The runtime. `drafts` is `makeTaskDrafts`'s; `projects()` this host's projects.json; `readTriggers()` its triggers file as
 * `{ text, path }`; `capMicros` the deployment's cap (`taskDraftCap`), `picturesCapMicros` that of one with pictures (`taskDraftPicturesCap`) and `pictures`
 * `makeTaskPictures`'s (issue #1697); `mint(repo, kind)` a token that reads that one repository
 * (a throw is a forge that could not be reached) and `remoteUrlFor(repo, kind)` its clone URL; `folderOf({ project, folder })` a folder as this host
 * has it (folder-look.mjs `makeDraftFolder`) and `scratchRoot` where its commit is fetched to; `redact` this worker's redactor.
 */
export function makeTaskDraftRuntime({ drafts, projects, readTriggers, capMicros, picturesCapMicros = capMicros, pictures = null, mint, remoteUrlFor, folderOf = async () => null, scratchRoot, redact, host = "worker", git = defaultHostGit, askpass = createAskpassHelper, env = process.env, fs = nodeFs, log = () => {} }) {
	const refOf = (data) => {
		const ref = data?.taskDraft;
		return isTaskDraft(data) && ref !== null && typeof ref === "object" && isTaskDraftId(ref.id) ? ref.id : null;
	};
	const end = async (id, next) => {
		const written = await drafts.end(id, next);
		log("task_draft_ended", { draft: id, state: next.state, ...(next.why && { why: next.why }), written });
	};
	const refuse = async (draft, why, reason) => {
		await end(draft.id, { state: "failed", why, reason, costMicros: 0 });
		return { result: policy(reason), project: draft.project };
	};

	/** At pickup: `{ data }`, `{ result }` for one that buys nothing, or `{ newer }` for a file a newer release wrote. */
	async function resolve(data) {
		const id = refOf(data);
		if (id === null) return { result: policy("task-draft-invalid") };
		const draft = await drafts.read(id);
		// Running: a pickup that died, or that is still at it. Its end is the only one there is, or the clock's (`draftStands`).
		if (draft === null || draft.state !== "pending") return { result: policy("task-draft-not-needed"), ...(draft && { project: draft.project }) };
		if (capMicros <= 0) return refuse(draft, "changed", "task-draft-not-needed");
		const folder = folderMember(draft.member);
		const entry = (projects() ?? []).find((p) => p?.id === draft.project);
		const named = (entry?.members ?? []).includes(draft.member);
		// A host without the folder leaves its draft alone: the one that claimed it may still take it, or it ends with nothing bought.
		const leave = { result: policy("task-draft-not-needed"), project: draft.project };
		if (!named && folder !== null && draft.host !== host) return leave;
		if (!named) return refuse(draft, "changed", "task-draft-not-needed");
		if (redactAsRead(draft.words, redact) !== draft.words) return refuse(draft, "secret", "task-draft-not-needed");
		const there = folder === null ? null : await folderOf({ project: draft.project, folder });
		if (folder !== null && there === null) return leave;
		if (there?.may === false) return refuse(draft, "repository", "task-draft-repository-unread");
		let entries = [];
		if (folder === null) try {
			const file = readTriggers();
			entries = parseTriggersDocument(file.text, file.path).triggers;
		} catch (error) {
			if (error?.newer === true) return { newer: "the triggers file" };
			// Without the file there is no automation to propose; the rest of a draft needs none.
		}
		const automations = folder !== null ? there.skills.slice(0, 20).map((flow, i) => ({ key: `automation-${i + 1}`, flow })) : taskAutomationsOf(entries, draft.member).filter((a) => a.not === null).slice(0, 20).map((a) => ({ key: `automation-${a.index + 1}`, flow: a.flow, index: a.index, digest: a.digest }));
		const taskDraft = { id, ...(draft.pictures !== undefined && { pictures: true }) };
		// The person's words and what they are judged by live in memory alone: a deferral that persists this job writes the id.
		Object.defineProperty(taskDraft, "input", { value: { project: draft.project, member: draft.member, words: draft.words, automations, ...(draft.pictures !== undefined && { pictures: draft.pictures }), ...(folder !== null && { folder, sha: there.sha }) } });
		return {
			data: {
				kind: "local", purpose: TASK_DRAFT_KIND, provider: draft.provider, model: draft.model, models: [`${draft.provider}/${draft.model}`],
				maxCostUsd: formatMicros(Math.min(draft.capMicros, draft.pictures === undefined ? capMicros : picturesCapMicros)), maxTurns: 1, maxMinutes: TASK_DRAFT_MINUTES,
				packages: false, github: false, taskDraft,
			},
		};
	}

	/** The folder's last commit, with no history. Where it was fetched to is this host's alone, and goes. */
	async function folderCommit({ folder, sha }, workspace) {
		fs.mkdirSync(scratchRoot, { recursive: true, mode: 0o700 });
		const scratch = fs.mkdtempSync(join(scratchRoot, ".run-"));
		try {
			const made = await checkOutHead({ folder, sha, workspace, scratch, branch: "draft" });
			if (made.refused) throw Object.assign(new Error("the folder got another commit"), { code: "moved" });
			fs.rmSync(join(workspace, ".git"), { recursive: true, force: true });
			return sha;
		} finally {
			fs.rmSync(scratch, { recursive: true, force: true });
		}
	}

	/** The repository's, fetched with a token that reads it and never leaves this host. */
	async function repositoryCommit({ kind, repo }, workspace) {
		const helper = askpass();
		try {
			const token = await mint(repo, kind);
			// env-internal PATH: the worker's own search path, so this fetch finds git's helpers (`git-upload-pack`).
			const clean = hostCloneEnvironment({ home: join(helper.dir, "home"), path: env.PATH });
			const run = (args, net = false) => git(workspace, hardenedCloneArgs(args), { timeout: GIT_MS, env: net ? { ...clean, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: helper.path, GIT_ASKPASS_TOKEN: token } : clean });
			await run(["init", "-q"]);
			await run(["remote", "add", "origin", remoteUrlFor(repo, kind)]);
			await run(["fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", "origin", "HEAD"], true);
			await run(["checkout", "-q", "--detach", "FETCH_HEAD"]);
			const said = await run(["rev-parse", "HEAD"]);
			fs.rmSync(join(workspace, ".git"), { recursive: true, force: true });
			return /^[0-9a-f]{40,64}/.exec(String(said?.stdout ?? said ?? "").trim())?.[0] ?? null;
		} finally {
			fs.rmSync(helper.dir, { recursive: true, force: true });
		}
	}

	/**
	 * Issue #1697: the pictures beside the draft's input, as that names them: `[{ file, type, says? }]`, none for a draft with none. A runner from before
	 * them refuses an input that names any, after its container started, so it drafts from the words alone. Why there are fewer than came stands on `input`.
	 */
	async function picturesInto(input, jobDir, capabilities) {
		if (input.pictures === undefined) return [];
		input.unseen = "image";
		if (!capabilities.includes(TASK_DRAFT_PICTURES_CAPABILITY)) return [];
		const got = pictures === null ? { error: "unwired" } : await pictures.bring(input.pictures);
		const kept = (got.pictures ?? []).filter((p) => !p.gone);
		input.unseen = got.error === undefined ? "gone" : "unread";
		if (got.error !== undefined) log("task_draft_pictures_unread", { code: got.error });
		for (const p of kept) fs.writeFileSync(join(jobDir, taskPictureName(p.n, p.type)), p.bytes, { mode: 0o444, flag: "wx" });
		return kept.map((p) => ({ file: taskPictureName(p.n, p.type), type: p.type, ...(p.says !== null && { says: p.says }) }));
	}

	/** The job folder: the default branch's newest commit with no history and no remote, and what the runner drafts from. The rules and the message are the runner's. */
	async function prepare(job, { jobDir, capabilities = [] }) {
		const input = job.taskDraft?.input;
		if (!input) return policy("task-draft-invalid");
		const workspace = join(jobDir, "workspace");
		const outboxDir = join(jobDir, "outbox");
		fs.mkdirSync(workspace, { recursive: true });
		fs.mkdirSync(outboxDir, { recursive: true });
		const place = input.folder === undefined ? memberRepo(input.member) : null;
		// What the model is told it is: a folder by its own name, never by where it is on this machine.
		const repo = place?.repo ?? (basename(input.folder).replace(/[`\p{Cc}]/gu, "") || "the folder");
		let sha;
		try {
			sha = place === null ? await folderCommit(input, workspace) : await repositoryCommit(place, workspace);
		} catch (error) {
			log("task_draft_repository_unread", { draft: job.taskDraft.id, code: typeof error?.code === "string" ? error.code : "error" });
			return policy("task-draft-repository-unread");
		}
		const shown = await picturesInto(input, jobDir, capabilities);
		fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
		fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: TASK_DRAFT_KIND }), { mode: 0o444 });
		fs.writeFileSync(join(jobDir, TASK_DRAFT_INPUT), `${JSON.stringify({ version: shown.length > 0 ? 2 : 1, repo, words: input.words, automations: input.automations.map(({ key, flow }) => ({ key, flow })), ...(shown.length > 0 && { pictures: shown }) })}\n`, { mode: 0o444 });
		return { workspace, jobDir, outboxDir, sha, materialised: [], workspaceReadOnly: true };
	}

	/** In the processor, past every gate that can defer the job and before every reserve: whether this pickup may buy it. */
	async function begin(job) {
		const id = refOf(job);
		return id !== null && (await drafts.begin(id, host)) !== null;
	}

	/** After a container that completed: the draft, or that there is none. A run that did not complete ends in `refused`. */
	async function collect({ job, prepared, completed = false, usage = null, pastBound = false }) {
		const id = refOf(job);
		if (id === null || completed !== true) return null;
		const costMicros = draftCostOf(usage);
		let draft = null;
		// A call that was billed more than it was weighed at: the sum a person was told does not hold, so neither does its draft.
		if (pastBound === true) {
			await end(id, { state: "failed", why: "bound", ...costMicros });
			return { drafted: false };
		}
		try {
			const text = readWatchOutput(join(prepared.outboxDir, TASK_DRAFT_OUTPUT), OUTPUT_BYTES, fs);
			if (createHash("sha256").update(text).digest("hex") === prepared.answerDraftDigest) draft = cleanDraft(JSON.parse(text), job.taskDraft.input);
		} catch {}
		await end(id, draft === null ? { state: "failed", why: "no-draft", ...costMicros } : { state: "drafted", ...draft, ...costMicros });
		return { drafted: draft !== null };
	}

	function cleanDraft(said, { member, automations, folder, pictures: asked, unseen }) {
		const keys = automations.map((a) => a.key);
		// Issue #1697: beside the draft, how many of the pictures it was given the runner showed the model, and why no more.
		const { pictures: shown, ...value } = said !== null && typeof said === "object" ? said : {};
		const read = draftOf(value, { member, keys });
		if (read === null) return null;
		const clean = (text) => redactAsRead(text, redact);
		// Read again: what a redactor wrote in place of a key is text like any other, and has to fit too.
		const safe = draftOf({ version: 1, title: clean(read.title), body: clean(read.body), doneWhen: read.doneWhen.map(clean), automation: read.automation, ...(read.heldBack && { heldBack: true }) }, { member, keys });
		if (safe === null) return null;
		const { automation, ...words } = safe;
		const found = automations.find((a) => a.key === automation);
		const seen = Number.isSafeInteger(shown?.seen) && shown.seen >= 0 ? Math.min(shown.seen, asked?.length ?? 0) : 0;
		return { ...words, ...(asked !== undefined && { saw: seen, ...(seen < asked.length && { sawWhy: ["model", "cost"].includes(shown?.why) ? shown.why : unseen ?? "gone" }) }), ...(found && (folder === undefined ? { automation: { index: found.index, digest: found.digest } } : { skill: found.flow })) };
	}

	/** The job ended some other way: refused at a gate, stopped, or thrown (`result` the error). Its one attempt is over. */
	async function refused(data, result) {
		const id = refOf(data);
		if (id === null) return;
		const reason = typeof result?.reason === "string" ? result.reason : "worker-error";
		// A pickup that found nothing to buy says nothing of the one that did.
		if (reason === "task-draft-not-needed" || reason === "task-draft-invalid") return;
		await end(id, { state: "failed", why: result?.tokens?.boundExceeded > 0 ? "bound" : draftWhyOf(reason), reason, ...(draftNeverRan(reason, result) ? { costMicros: 0 } : draftCostOf(result?.tokens)) });
	}

	return { resolve, prepare, begin, collect, refused };
}

/**
 * Whether no container of a draft's ran: refused before the reserve, or by a limit (`budgetReserved` there is the job counted against
 * it, not money), or never started, whose whole reserve is given back (processor.mjs).
 */
export const draftNeverRan = (reason, result) => BUDGET.has(reason) || reason === "container-never-started" || (result?.budgetReserved === false && result?.exitCode == null);

/** What a run says it cost, as a field of the record: nothing where it did not say. */
export function draftCostOf(tokens) {
	const usd = tokens?.costUsd ?? tokens?.cost;
	return Number.isFinite(usd) && usd >= 0 ? { costMicros: Math.ceil(usd * 1e6) } : {};
}
