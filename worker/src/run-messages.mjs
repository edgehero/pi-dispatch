import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { sanitizeJobId } from "./run-history.mjs";
import { ASSOCIATION_RE, FORGE_USER_RE } from "./steer-framing.mjs";
import { STEER_ID_RE, STEER_MAX_MESSAGES, STEER_MODES, STEER_SOURCES, STEER_STATES, STEER_TEXT_MAX_BYTES } from "./steer-inbox.mjs";

/**
 * The messages a run got (issue #1603, `INT-RUN-MESSAGES-KEY`): who sent each, when, when pi read it and how it ended, kept
 * for as long as the run's record is listed. The inbox itself is gone an hour after the run (steer-inbox.mjs), so without
 * this a run page next week says how many messages were delivered and never whose.
 *
 * NEVER THE TEXT. A message's words are its sender's for one run, and no list holds them (`INT-STEER-INBOX-CONTRACT`); this
 * keeps its size, as every list does.
 *
 * WHY BESIDE THE RECORD AND NOT IN IT. The record holds no person's name, and viewers, agents and a console of an earlier
 * release read it: that console hands a field it does not know straight to a model. So the senders live in one
 * operator-only key per run, `run:messages:<sanitized run id>`, as a run's failed calls do (run-tool-log.mjs), and the
 * record keeps its three counts (`steered`).
 *
 * WRITTEN ONCE, at the run's final outcome, by the step that closes its inbox (inbox-settle.mjs). A second close of the same
 * run writes the same rows again. Never awaited by more than its own bound, and never throws: a run's outcome waits on nothing here.
 */

export const RUN_MESSAGES_KEY_PREFIX = "run:messages:";
/** One run's messages key, by the RUN's id, as its inbox is. */
export const runMessagesKeyFor = (runId) => `${RUN_MESSAGES_KEY_PREFIX}${sanitizeJobId(runId)}`;
export const RUN_MESSAGES_VERSION = 1;
/** The most UTF-8 bytes a value takes: sixteen rows at every bound are far under it. */
export const RUN_MESSAGES_MAX_BYTES = 16 * 1024;
const OP_TIMEOUT_MS = 1_000;

const isMs = (v) => Number.isSafeInteger(v) && v > 0;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Who sent a message, rebuilt: `{ kind: "operator", by }`, `{ kind: "forge", id, association }`, or null for anything else. */
export function messageAuthorOf(a) {
	if (!isObject(a)) return null;
	if (a.kind === "operator") return typeof a.by === "string" && TOKEN_NAME_RE.test(a.by) ? { kind: "operator", by: a.by } : null;
	if (a.kind !== "forge") return null;
	const id = typeof a.id === "number" ? String(a.id) : a.id;
	return typeof id === "string" && FORGE_USER_RE.test(id) && typeof a.association === "string" && ASSOCIATION_RE.test(a.association) ? { kind: "forge", id: a.id, association: a.association } : null;
}

/** One row rebuilt by name, or null for one that is not a message's: whatever else a value holds never rides along. */
function rowOf(m) {
	if (!isObject(m) || typeof m.id !== "string" || !STEER_ID_RE.test(m.id) || !STEER_STATES.includes(m.state)) return null;
	return {
		id: m.id,
		author: messageAuthorOf(m.author),
		mode: STEER_MODES.includes(m.mode) ? m.mode : null,
		source: STEER_SOURCES.includes(m.source) ? m.source : null,
		state: m.state,
		at: isMs(m.at) ? m.at : null,
		bytes: Number.isSafeInteger(m.bytes) && m.bytes >= 0 && m.bytes <= STEER_TEXT_MAX_BYTES ? m.bytes : null,
		...(m.state === "delivered" && isMs(m.readAt) ? { readAt: m.readAt } : {}),
	};
}

/** The rows of a closed inbox (`closeInbox`'s answer), in the order they were taken, at most the inbox's own cap. */
export function messagesOfInbox({ entries = [], state = {}, readAt = {} } = {}) {
	return entries
		.map((e) => rowOf({ id: e?.id, author: e?.author, mode: e?.mode, source: e?.source, state: state[e?.id], at: e?.at, bytes: typeof e?.text === "string" ? Buffer.byteLength(e.text, "utf8") : null, readAt: readAt[e?.id] }))
		.filter((row) => row !== null)
		.slice(0, STEER_MAX_MESSAGES);
}

/** A stored value as a reader takes it: `{ messages }`, or `{ invalid }` for one that is not the contract's. Pure. */
export function parseRunMessages(raw) {
	if (typeof raw !== "string" || Buffer.byteLength(raw) > RUN_MESSAGES_MAX_BYTES) return { invalid: "the kept messages are not a value this release reads" };
	let value;
	try {
		value = JSON.parse(raw);
	} catch {
		value = null;
	}
	if (!isObject(value) || value.v !== RUN_MESSAGES_VERSION || !Array.isArray(value.messages)) return { invalid: "the kept messages are not a value this release reads" };
	return { messages: value.messages.slice(0, STEER_MAX_MESSAGES).map(rowOf).filter((row) => row !== null) };
}

function bounded(promise, ms) {
	let timer;
	return Promise.race([
		Promise.resolve(promise),
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error("run messages timeout")), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/**
 * Keeps a run's rows for `ttlMs`: `{ written: "set" | "deleted" | "skipped" | "failed" }`. A run that got none deletes the
 * key, so a job run again under its old id never shows the messages of the run before.
 */
export async function writeRunMessages(redis, runId, messages, { ttlMs, timeoutMs = OP_TIMEOUT_MS, log = () => {} } = {}) {
	if (!redis || !Number.isSafeInteger(ttlMs) || ttlMs <= 0 || !Array.isArray(messages)) return { written: "skipped" };
	try {
		if (messages.length === 0) {
			await bounded(redis.del(runMessagesKeyFor(runId)), timeoutMs);
			return { written: "deleted" };
		}
		const reply = await bounded(redis.set(runMessagesKeyFor(runId), JSON.stringify({ v: RUN_MESSAGES_VERSION, messages }), "PX", ttlMs), timeoutMs);
		if (reply !== "OK") throw new Error("run messages refused");
		return { written: "set" };
	} catch {
		log("run_messages_write_failed", { runId: sanitizeJobId(runId) });
		return { written: "failed" };
	}
}
