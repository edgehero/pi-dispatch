/**
 * The job that drafts a fix (issue #1314, `DES-FIX-DRAFT`): the questions one group of runs keeps asking in, one sentence for the
 * automation's instructions out. What may be asked for and how it is kept is fix-draft.mjs'.
 *
 * THE JOB. The console's confirm keeps the ask and queues a reference, `{ kind: "fix-draft", fixDraft: { id } }`. At pickup it is
 * resolved, from that record and the files as they stand, into a local job of its own, as a draft of a task is:
 *   - it holds NO forge token, no Valkey credential, no packages, no MCP server and no secret of a trigger. Its workspace is an
 *     empty folder, read only: everything it reads is one file this worker writes;
 *   - that file holds the group's name, the kept questions, the instructions as they are and the flow's SKILL.md, and NOTHING of
 *     what the fix will be judged by: no count, no rate, no other fix (`draftInput`, held by a test);
 *   - it counts on the repository the questions came from and on its project, and its whole cap is reserved before the first
 *     token (`CONST-BUDGET-BEFORE-TOKENS`).
 *
 * THE SKILL is the one the questions' newest run that is still kept here had: its job folder's own copy, from its base commit
 * (sandbox-store.mjs). Where none is kept on this machine the draft is made without it and says so.
 *
 * WHAT IT HANDS BACK is read only off the digest the runner signed on its exit line, then strictly (`fixDraftOf`), with this
 * worker's secrets out, and is kept on the record for a person. Nothing is written to a file, a forge or a queue.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { FIX_DRAFT_MINUTES, FIX_DRAFT_ROOM_MIN, fixDraftOf, roomLeft, triggerDigestOf } from "./fix-draft.mjs";
import { FIX_DRAFT_KIND, isFixDraft, isFixDraftId } from "./fix-draft-ref.mjs";
import { SKILL_NAME_RE } from "./flow-gate.mjs";
import { roleEntriesFor } from "./model-roles.mjs";
import { formatMicros } from "./money.mjs";
import { optedOutOf } from "./projects.mjs";
import { fixDraftTerms } from "./question-groups.mjs";
import { TRIGGER_SKILLS_SUBDIR } from "./prepare.mjs";
import { draftCostOf, draftNeverRan, draftWhyOf } from "./task-draft-runtime.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { redactAsRead } from "./unseen.mjs";
import { readWatchOutput } from "./watch-runtime.mjs";

export const FIX_DRAFT_INPUT = "fix-draft.json";
export const FIX_DRAFT_OUTPUT = "fix-draft.json";
/** The reasons this runtime ends a job with, before it costs anything (reason-catalog.mjs words them). */
export const FIX_DRAFT_REASONS = Object.freeze(["fix-draft-invalid", "fix-draft-not-needed"]);
const OUTPUT_BYTES = 8192;
/** The most of a SKILL.md that goes along: its head says what the flow does. */
export const FIX_DRAFT_SKILL_BYTES = 16_384;
const policy = (reason) => ({ outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false });

/** What the job reads, whole: the one place that says it. */
export function draftInput({ name, excerpts, instructions, flow, skill, room }) {
	return { version: 1, name, room, flow, instructions: instructions ?? null, skill, excerpts: excerpts.map(({ excerpt }, i) => ({ key: `r${i + 1}`, text: excerpt })) };
}

/**
 * A kept run's copy of its flow's SKILL.md, the head of it, or null: `dir` its kept job folder. The repository's own first, then the
 * trigger's (`run.skillsDir`, where a starter's stand), as the run itself takes them.
 */
export function keptSkill(dir, flow, fs = nodeFs) {
	if (!SKILL_NAME_RE.test(flow ?? "")) return null;
	return headOfSkill(dir, ["pi", "skills", flow, "SKILL.md"], fs) ?? headOfSkill(dir, [TRIGGER_SKILLS_SUBDIR, flow, "SKILL.md"], fs);
}
/** The head of a file in a kept folder, or null. Reached through no link, a folder's or the file's own: the folder beside it was an agent's. */
function headOfSkill(dir, parts, fs) {
	let fd = null;
	try {
		const path = join(fs.realpathSync(dir), ...parts);
		if (fs.realpathSync(path) !== path) return null;
		fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		if (!fs.fstatSync(fd).isFile()) return null;
		const head = Buffer.alloc(FIX_DRAFT_SKILL_BYTES);
		return new TextDecoder().decode(head.subarray(0, fs.readSync(fd, head, 0, head.length, 0)), { stream: true }).trim() || null;
	} catch {
		return null;
	} finally {
		if (fd !== null) fs.closeSync(fd);
	}
}

/**
 * The runtime. `drafts` is `makeFixDrafts`'s and `groups` the question group store's; `projects()` this host's projects.json;
 * `readTriggers()` its triggers file as `{ text, path }`; `keptDir(runId)` the folder of a run still kept here, or null; `redact`
 * this worker's redactor.
 */
export function makeFixDraftRuntime({ drafts, groups, projects, readTriggers, keptDir = () => null, redact, host = "worker", fs = nodeFs, log = () => {} }) {
	const refOf = (data) => (isFixDraft(data) && data.fixDraft !== null && typeof data.fixDraft === "object" && isFixDraftId(data.fixDraft.id) ? data.fixDraft.id : null);
	const end = async (id, next) => {
		const written = await drafts.end(id, next);
		log("fix_draft_ended", { draft: id, state: next.state, ...(next.why && { why: next.why }), written });
	};
	const refuse = async (draft, why) => {
		await end(draft.id, { state: "failed", why, reason: "fix-draft-not-needed", costMicros: 0 });
		return { result: policy("fix-draft-not-needed"), project: draft.project };
	};

	/** At pickup: `{ data }`, `{ result }` for one that buys nothing, or `{ newer }` for a file a newer release wrote. */
	async function resolve(data) {
		const id = refOf(data);
		if (id === null) return { result: policy("fix-draft-invalid") };
		const draft = await drafts.read(id);
		if (draft === null || draft.state !== "pending") return { result: policy("fix-draft-not-needed"), ...(draft && { project: draft.project }) };
		let doc, entry;
		try {
			const file = readTriggers();
			doc = parseTriggersDocument(file.text, file.path);
			entry = JSON.parse(file.text).triggers[draft.index];
		} catch (error) {
			return error?.newer === true ? { newer: "the triggers file" } : refuse(draft, "changed");
		}
		const terms = fixDraftTerms(doc.zeroTouch);
		if (terms === null || (projects() ?? []).some((p) => p?.id === draft.project && optedOutOf(p, "fix-drafts"))) return refuse(draft, "off");
		// The words the person saw are the ones it is drafted beside: another trigger there now has no use for it.
		if (!entry || triggerDigestOf(entry) !== draft.triggerDigest || draft.model !== terms.model) return refuse(draft, "changed");
		const room = roomLeft(entry.run?.instructions);
		if (room < FIX_DRAFT_ROOM_MIN) return refuse(draft, "changed");
		const excerpts = (await groups.groupExcerpts({ groupId: draft.groupId, scopeId: draft.scopeId, runIds: draft.runs })).map((row) => ({ ...row, excerpt: redactAsRead(row.excerpt, redact) }));
		if (excerpts.length === 0) return refuse(draft, "gone");
		const flow = typeof entry.run?.flow === "string" ? entry.run.flow : null;
		let skill = null;
		for (const { runId } of flow === null ? [] : excerpts) {
			const dir = keptDir(runId);
			skill = dir === null ? null : keptSkill(dir, flow, fs);
			if (skill !== null) break;
		}
		const fixDraft = { id };
		// In memory alone, as a task draft's is: a deferral that persists this job writes the id.
		Object.defineProperty(fixDraft, "input", { value: {
			member: draft.member, project: draft.project, room, runs: excerpts.map(({ runId }) => runId), skill: skill !== null,
			file: draftInput({ name: doc.zeroTouch.names[draft.groupId] ?? null, excerpts, instructions: entry.run?.instructions, flow, skill: skill === null ? null : redactAsRead(skill, redact), room }),
		} });
		return { data: { kind: "local", purpose: FIX_DRAFT_KIND, ...modelOf(terms, doc.modelRoles, draft.project), maxCostUsd: formatMicros(Math.min(draft.capMicros, terms.capMicros)), maxTurns: 1, maxMinutes: FIX_DRAFT_MINUTES, packages: false, github: false, fixDraft } };
	}

	/** The job folder: an empty workspace and the one file the runner drafts from. The rules and the message are the runner's. */
	function prepare(job, { jobDir }) {
		const input = job.fixDraft?.input;
		if (!input) return policy("fix-draft-invalid");
		const [workspace, outboxDir] = [join(jobDir, "workspace"), join(jobDir, "outbox")];
		fs.mkdirSync(workspace, { recursive: true });
		fs.mkdirSync(outboxDir, { recursive: true });
		fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
		fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: FIX_DRAFT_KIND }), { mode: 0o444 });
		fs.writeFileSync(join(jobDir, FIX_DRAFT_INPUT), `${JSON.stringify(input.file)}\n`, { mode: 0o444 });
		return { workspace, jobDir, outboxDir, sha: null, materialised: [], workspaceReadOnly: true };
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
		const cost = draftCostOf(usage);
		if (pastBound === true) {
			await end(id, { state: "failed", why: "bound", ...cost });
			return { drafted: false };
		}
		const { room, runs, skill } = job.fixDraft.input;
		const keys = runs.map((_, i) => `r${i + 1}`);
		let draft = null;
		try {
			const text = readWatchOutput(join(prepared.outboxDir, FIX_DRAFT_OUTPUT), OUTPUT_BYTES, fs);
			const read = createHash("sha256").update(text).digest("hex") === prepared.answerDraftDigest ? fixDraftOf(JSON.parse(text), { room, keys }) : null;
			// Read again with this worker's secrets out: what a redactor wrote in place of one is text like any other.
			if (read !== null) draft = fixDraftOf({ version: 1, sentence: redactAsRead(read.sentence, redact), why: redactAsRead(read.because, redact), runs: read.runs }, { room, keys });
		} catch {}
		await end(id, draft === null ? { state: "failed", why: "no-draft", ...cost } : { state: "drafted", sentence: draft.sentence, because: draft.because, addresses: draft.runs.map((key) => runs[keys.indexOf(key)]), skill, ...cost });
		return { drafted: draft !== null };
	}

	/** The job ended some other way: refused at a gate, stopped, or thrown (`result` the error). Its one attempt is over. */
	async function refused(data, result) {
		const id = refOf(data);
		if (id === null) return;
		const reason = typeof result?.reason === "string" ? result.reason : "worker-error";
		// A pickup that found nothing to buy says nothing of the one that did.
		if (reason === "fix-draft-not-needed") return;
		// The image's runner could not read what this worker wrote: one of the two is older than the other.
		const why = reason === "fix-draft-invalid" ? "image" : draftWhyOf(reason);
		await end(id, { state: "failed", why: result?.tokens?.boundExceeded > 0 ? "bound" : why, reason, ...(draftNeverRan(reason, result) ? { costMicros: 0 } : draftCostOf(result?.tokens)) });
	}

	return { resolve, prepare, begin, collect, refused };
}

/**
 * The model it runs on, as a trigger would name it: the file's own, or the `strong` role where the project or the deployment has one
 * and the file names none. Without either the deployment's default takes it (effective-job.mjs).
 */
export function modelOf({ model, declared }, roles, project) {
	if (model.startsWith("role:")) return declared || Object.hasOwn(roleEntriesFor(roles, project), model.slice(5)) ? { model } : {};
	const slash = model.indexOf("/");
	return { provider: model.slice(0, slash), model: model.slice(slash + 1), models: [model] };
}
