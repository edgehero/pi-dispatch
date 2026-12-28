/**
 * One proposal bought from one model (issues #1668, #1674): the call both proposals make, of a project's parts (parts-draft.mjs) and of changes to the goals (goals-draft.mjs). One
 * call, and one more where the first answer did not have the form, with no pi session, no loader, no tool, no skill and no system prompt but the caller's rules.
 *
 * ITS CAP IS CENTS, SO EVERY CALL IS WEIGHED BEFORE IT IS MADE, by the cost guard's own bound for such a job (`taskDraftCostBound`). Where the cap has no room for all
 * of the message it is asked with as much as there is room for. Where it has no room for even the least of it, nothing is asked.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { clampThinkingLevel } from "@earendil-works/pi-ai/compat";
import { knownAnswerSecretMatcher } from "./answer-secrets.mjs";
import { LAYOUT } from "./layout.mjs";
import { COST_CAP, SUBSCRIPTION_ALLOWANCE, TASK_DRAFT_INVALID } from "./outcome.mjs";
import { TASK_DRAFT_SHAPE_BYTES } from "./task-draft.mjs";
import { taskDraftCostBound } from "./usage-meter.mjs";

const CALL_MS = 120_000;
/** The least of a message's own room worth asking with. */
const LEAST = 0.05;
const bytes = (text) => Buffer.byteLength(text, "utf8");
const textOf = (terminal) => (Array.isArray(terminal?.content) ? terminal.content.filter((block) => block?.type === "text").map((block) => block.text).join("") : "");

/**
 * `kind` says what is asked: `rules` the system prompt, `messageOf(share, problem)` the one message with `share` (0 to 1) of the room it may take, `read(text, share)` an answer as `{ draft }` or
 * `{ problem }`, `file` its name in the outbox, `maxTokens` the most one call may write, its thinking included, and `event` what its log lines start with. The other options are
 * `executeTaskDraft`'s, and so is the answer: `{ refused }` before any call, or `{ stop, terminal }`, `stop` null for one that is written, else `cost`, `unanswered` or `no-draft`.
 */
export async function executeProposal(kind, { runtime, provider, model, capMicros, billed = true, spent = () => 0, stopped = () => null, exceeded = () => false, note = () => {}, log = () => {}, outbox = LAYOUT.outbox, env = process.env, fs = nodeFs, now = Date.now, bound = taskDraftCostBound }) {
	const chat = runtime.getModel(provider, model);
	if (!chat || (chat.type !== undefined && chat.type !== "chat")) return { refused: TASK_DRAFT_INVALID };
	const { maxTokens } = kind;
	const containsSecret = knownAnswerSecretMatcher(env);
	// env-internal OPENAI_API_KEY: the provider key the worker wrote for this job, handed back to the provider it is for (council.mjs `callOptions`).
	const key = env.OPENAI_API_KEY;
	const level = clampThinkingLevel(chat, "off");
	const base = { ...(level === "off" ? {} : { reasoning: level }), ...(chat.provider === "openai" && chat.baseUrl === "https://api.openai.com/v1" && typeof key === "string" && key.startsWith("sk-") ? { apiKey: key } : {}) };
	const contextAt = (share, problem) => ({ systemPrompt: kind.rules, messages: [{ role: "user", content: kind.messageOf(share, problem), timestamp: now() }] });
	const most = (context) => (billed ? bound("streamSimple", chat, { ...context, shape: "x".repeat(TASK_DRAFT_SHAPE_BYTES) }, { ...base, maxTokens }, env) : 0);
	// Room in the model's window, two bytes to a token, whatever a call costs.
	const window = Number.isFinite(chat.contextWindow) && chat.contextWindow > 0 ? Math.max(0, 2 * (chat.contextWindow - maxTokens)) : Infinity;
	const fits = (context) => bytes(JSON.stringify(context)) <= window && most(context) <= capMicros - spent();
	/** The largest message there is room for, by a hundredth, `{ context, share }`, or null where not even the least of it fits. */
	const largest = (problem) => {
		let [low, high] = [Math.round(LEAST * 100), 100];
		if (!fits(contextAt(low / 100, problem))) return null;
		while (low < high) {
			const mid = Math.ceil((low + high) / 2);
			if (fits(contextAt(mid / 100, problem))) low = mid;
			else high = mid - 1;
		}
		return { context: contextAt(low / 100, problem), share: low / 100 };
	};
	const ended = (stop, terminal = null) => ({ stop: exceeded() || [COST_CAP, SUBSCRIPTION_ALLOWANCE].includes(stopped()) ? "cost" : stop, terminal });

	let problem = null;
	for (let tries = 0; tries < 2; tries += 1) {
		const asked = largest(problem);
		if (asked === null) {
			if (tries > 0) return ended("no-draft");
			const needs = most(contextAt(LEAST, null));
			log(`${kind.event}_over_cap`, { capMicros, needsMicros: Number.isFinite(needs) ? needs : null });
			return { refused: COST_CAP };
		}
		const { context, share } = asked;
		let terminal = null;
		try { terminal = await runtime.completeSimple(chat, context, { ...base, maxTokens, signal: AbortSignal.timeout(CALL_MS) }); } catch {}
		log(`${kind.event}_call`, { bytes: bytes(JSON.stringify(context)), stop: terminal?.stopReason ?? null });
		if (stopped() !== null || exceeded() || terminal === null || ["error", "aborted"].includes(terminal.stopReason)) return ended("unanswered", terminal);
		const said = terminal.stopReason === "length" ? { problem: "it was cut off because it was too long" } : kind.read(textOf(terminal), share);
		const text = said.draft ? JSON.stringify(said.draft) : "";
		if (said.draft && !containsSecret(text)) {
			fs.writeFileSync(join(outbox, kind.file), text, { mode: 0o600, flag: "wx" });
			note(createHash("sha256").update(text).digest("hex"));
			return { stop: null, terminal };
		}
		problem = said.problem ?? "it held a value that may not be written down; leave it out";
	}
	return ended("no-draft");
}
