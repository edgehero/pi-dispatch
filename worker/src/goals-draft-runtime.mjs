/**
 * The job that looks at the goals (issue #1674, `INT-GOALS-DRAFTS`): the goals and the titles of the open tasks in, changes out. What it may read and what of its answer stands is goals-draft.mjs'.
 *
 * IT IS A TASK'S DRAFT ABOUT ANOTHER SUBJECT, as a proposal of parts is (parts-draft-runtime.mjs): `{ kind: "task-draft", taskDraft: { id, goals: true } }`. So it has no forge token, no package, no MCP
 * server, no secret and no tool, no slot, one attempt, the whole cap reserved before the first token, and a result that counts only by the digest the runner signed. Its workspace is empty. It is of no
 * project: it counts in the deployment's day.
 *
 * WHAT COMES BACK IS DONE OR ASKED HERE, in one write of the goals over a read of now, with its audit rows first and the switches as they are at that moment. Nothing it can do starts a run, spends or
 * moves a task: a change of the goals is all there is (goal-changes.mjs).
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { backOf, byDoor, changeRows, changesOver } from "./goal-changes.mjs";
import { isOver } from "./goal-steps.mjs";
import { heldChange } from "./goal-turn.mjs";
import { GOALS_DRAFT_MINUTES, aboutNow, changesFrom, cutOff, goalsAsk, goalsInput, openProposal, standingChanges, stillStanding, undoKept } from "./goals-draft.mjs";
import { formatMicros } from "./money.mjs";
import { draftCostOf, draftNeverRan, draftWhyOf } from "./task-draft-runtime.mjs";
import { TASK_DRAFT_KIND, isGoalsDraft, isTaskDraftId } from "./task-draft-ref.mjs";
import { readWatchOutput } from "./watch-runtime.mjs";

export const GOALS_DRAFT_INPUT = "goals-draft.json";
export const GOALS_DRAFT_OUTPUT = "goals-draft.json";
const OUTPUT_BYTES = 65_536;
/** How often what pi does alone is worked out again where somebody wrote in between. */
const TRIES = 4;
const policy = (reason) => ({ outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false });
const lower = (v) => String(v).toLowerCase();


/**
 * The runtime. `drafts` is `makeGoalsDrafts`'s and `pi` `makeGoalsPi`'s; `read()` `makeGoalReader`'s; `store` a goal store that can write its audit rows; `titlesOf(refs)` a Map of a task in small letters to its
 * title; `capMicros` the cap of a look (`goalsLookCap`); `redact` this worker's redactor.
 */
export function makeGoalsDraftRuntime({ drafts, pi, read, store, titlesOf, capMicros, redact, host = "worker", now = Date.now, fs = nodeFs, log = () => {} }) {
	const refOf = (data) => (isGoalsDraft(data) && isTaskDraftId(data.taskDraft.id) ? data.taskDraft.id : null);
	const end = async (id, next) => {
		const written = await drafts.end(id, next);
		log("goals_draft_ended", { draft: id, state: next.state, ...(next.why && { why: next.why }), ...(next.did && { did: next.did.length, proposed: next.proposed.length }), written });
		return written;
	};

	/** At pickup: `{ data }`, or `{ result }` for one that buys nothing. */
	async function resolve(data) {
		const id = refOf(data);
		if (id === null) return { result: policy("task-draft-invalid") };
		const draft = await drafts.read(id);
		if (draft === null || draft.state !== "pending") return { result: policy("task-draft-not-needed") };
		// Turned off since: by its cost for everybody, by its switch for the ones pi begins itself.
		if (capMicros <= 0 || (draft.auto && !(await pi.switches()).look)) {
			await end(id, { state: "failed", why: "changed", reason: "task-draft-not-needed", costMicros: 0 });
			return { result: policy("task-draft-not-needed") };
		}
		const taskDraft = { id, goals: true };
		// In memory alone, as a task draft's is: a deferral that persists this job writes the id.
		Object.defineProperty(taskDraft, "input", { value: { words: draft.words ?? null, before: draft.before ?? null } });
		return { data: { kind: "local", purpose: TASK_DRAFT_KIND, provider: draft.provider, model: draft.model, models: [`${draft.provider}/${draft.model}`], maxCostUsd: formatMicros(Math.min(draft.capMicros, capMicros)), maxTurns: 1, maxMinutes: GOALS_DRAFT_MINUTES, packages: false, github: false, taskDraft } };
	}

	/** The job folder: an empty workspace and the one file the runner looks at. The rules and the message are the runner's. */
	async function prepare(job, { jobDir }) {
		const given = job.taskDraft?.input;
		if (!given) return policy("task-draft-invalid");
		const { id } = job.taskDraft;
		const [workspace, outboxDir] = [join(jobDir, "workspace"), join(jobDir, "outbox")];
		fs.mkdirSync(workspace, { recursive: true });
		fs.mkdirSync(outboxDir, { recursive: true });
		const goals = await read();
		const titles = await titlesOf(goalsRefs(goals));
		const before = given.before === null ? null : await drafts.read(given.before);
		const { input, keys, free } = goalsInput(goals, { titles, seen: (await pi.last())?.free ?? [], words: given.words, before: before?.state === "drafted" ? before.proposed : [], redact });
		if (input === null) {
			await end(id, { state: "failed", why: "nothing", reason: "task-draft-not-needed", costMicros: 0 });
			return policy("task-draft-not-needed");
		}
		Object.assign(given, { keys, free });
		fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
		fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: TASK_DRAFT_KIND }), { mode: 0o444 });
		fs.writeFileSync(join(jobDir, GOALS_DRAFT_INPUT), `${JSON.stringify(input)}\n`, { mode: 0o444 });
		return { workspace, jobDir, outboxDir, sha: null, materialised: [], workspaceReadOnly: true };
	}

	/** In the processor, past every gate that can defer the job and before every reserve: whether this pickup may buy it. */
	async function begin(job) {
		const id = refOf(job);
		return id !== null && (await drafts.begin(id, host)) !== null;
	}

	/**
	 * What of `changes` pi does alone, `{ did, held, back }`, `back` its Undo: what its switches let it, as far as that stands without the changes that are asked. A set that would complete a goal, or that no Undo
	 * could be kept of, goes without its goals made, split and joined, and is asked whole where that is not enough: that a goal is completed is never pi's doing.
	 */
	const aloneOver = (goals, changes, switches, who) => {
		for (const may of [switches, { ...switches, shape: false }]) {
			const did = standingChanges(byDoor(changes, goals, may).alone, { read: goals, who });
			if (did.length === 0) return { did, held: null };
			const held = heldChange(goals, changesOver(goals, did, who), who);
			if (held.problem !== undefined || [...held.got.after.goals].some(([goal, row]) => isOver(row.state) && !isOver(held.got.before.goals.get(goal)?.state))) continue;
			const back = backOf(goals, held.change);
			if (undoKept(back)) return { did, held, back };
		}
		return { did: [], held: null };
	};
	/** What the answer makes of the goals now: what pi may do alone is written, the rest is kept as a proposal. Null for an answer that does not read. */
	async function settle(said, { id, keys, words }) {
		const who = { at: now(), by: "pi", role: "pi" };
		for (let tries = 0; tries < TRIES; tries++) {
			const [goals, switches, no, all] = [await read(), await pi.switches(), await pi.no(), await drafts.all()];
			// What an older look proposed and nobody answered goes along, unless a person asked for another proposal in words.
			const old = words === null ? openProposal(all.filter((d) => d.id !== id)) : null;
			const more = old === null ? [] : stillStanding(old, goals);
			const got = changesFrom(said, { read: goals, keys, no, more, who, redact });
			if (got === null) return null;
			const { did, held, back } = aloneOver(goals, got.changes, switches, who);
			const out = { did, proposed: got.changes.filter((c) => !did.includes(c)), back: null, shown: got.shown };
			if (did.length === 0) { await drafts.doing(id, null); return out; }
			out.back = back;
			// On the look before it is so: a worker that stops after the write leaves what it did, with its Undo.
			if (!(await drafts.doing(id, { did, back: out.back }))) return null;
			if (await store.write({ ...held.got.write, rows: changeRows(did, { outcome: "goals-pi-did", draft: id, writer: { kind: "pi", by: "pi" } }) })) return out;
		}
		throw Object.assign(new Error("the goals were being changed"), { code: "goals-busy" });
	}

	/** After a container that completed. A run that did not complete ends in `refused`. */
	async function collect({ job, prepared, completed = false, usage = null, pastBound = false }) {
		const id = refOf(job);
		if (id === null || completed !== true) return null;
		const cost = draftCostOf(usage);
		if (pastBound === true) {
			await end(id, { state: "failed", why: "bound", ...cost });
			return { drafted: false };
		}
		const { keys, free, words } = job.taskDraft.input;
		let said = null;
		try {
			const text = readWatchOutput(join(prepared.outboxDir, GOALS_DRAFT_OUTPUT), OUTPUT_BYTES, fs);
			if (createHash("sha256").update(text).digest("hex") === prepared.answerDraftDigest) said = JSON.parse(text);
		} catch {}
		let [out, failed] = [null, "no-draft"];
		try { out = said === null ? null : await settle(said, { id, keys, words }); }
		catch (error) {
			log("goals_draft_unsettled", { draft: id, code: typeof error?.code === "string" ? error.code : "error" });
			failed = "stopped";
			// Whether the goals were written is not known: the look stands with what it began, and Goals shows it where it is so.
			const doing = error?.unanswered === true ? (await drafts.read(id))?.doing : undefined;
			if (doing !== undefined) {
				await end(id, { ...cutOff(doing), ...cost });
				return { drafted: true };
			}
		}
		if (out === null) {
			await end(id, { state: "failed", why: failed, ...cost });
			return { drafted: false };
		}
		const after = await read();
		const proposed = standingChanges(out.proposed, { read: after, who: { at: now(), by: "pi", role: "pi" } });
		await end(id, { state: "drafted", proposed, did: out.did, about: aboutNow(proposed, after), ...(out.back !== null && { back: out.back }), ...cost });
		const ask = goalsAsk(after);
		// One that had room for none is not asked again for the same. What an earlier look saw stays seen, whether or not it fitted now.
		const shown = new Set([...(out.shown === 0 ? free : free.slice(0, out.shown)), ...((await pi.last())?.free ?? [])]);
		await pi.saw({ goals: ask.goals, free: ask.free.filter((ref) => shown.has(ref)) });
		return { drafted: true };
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
/** The tasks a look could read of, in small letters: every open one. */
export const goalsRefs = (read) => [...new Set(read.reads.flatMap((p) => (p.facts?.items ?? []).map((i) => i.ref)).filter((ref) => typeof ref === "string").map(lower))];
