import { contentText, escapeText, headAndTail, headOf, clip, lineOf, LIVE_TOOL_RE, shortLineOf, skillNoteOf, SKILLS_REPORTED_TYPE } from "./live-transcript.mjs";
import { sanitizeJobId } from "./run-history.mjs";

/**
 * A run's tool log (issue #1201, `DES-RUN-TOOL-LOG`, `INT-RUN-TOOL-LOG-KEY`): the last failed tool calls of a run, kept
 * for as long as the run's record is listed, so a run page next week still says which call failed and what it asked,
 * after its live transcript (24 hours) is gone.
 *
 * WHY BESIDE THE RECORD AND NOT IN IT. The run record holds integers and closed words only (`DES-RUN-PROGRESS`: "the
 * record and the forge comment carry integers and closed words only"; loaded.mjs: "the run record holds no string a
 * repository chose"), and viewers, agents and the forge comment read it. A failed call's short line and error are what
 * the model and its tools wrote, the live transcript's kind of text, which only an operator reads. So they live in one
 * operator-only Valkey key per run, `run:tools:<sanitized job id>`, with the record mirror's lifetime (run-mirror.mjs
 * `mirrorWindowMs`), and the record keeps its count alone (`progress.failed`).
 *
 * WHERE IT COMES FROM. The same pi session file the live transcript tails: live-transcript.mjs's opener hands every
 * parsed line to `consume`, as it does to the progress reducer, and only while the transcript is on, since this is the
 * transcript's text. A tool call is opened by pi's own id (`toolCall.id`) and closed by the result that names it
 * (`toolResult.toolCallId`); a result pi marked `isError` is a failed call.
 *
 * ADVISORY AND FORGEABLE, as progress is. `/session` is mounted read-write into the job, so the agent can write any line
 * into the file this reads. The log is display only, for an operator: it feeds no decision, and every part is bounded so
 * a forged file cannot grow it.
 *
 * THE BOUNDS. At most `TOOL_LOG_FAILED_MAX` (10) failed calls, the newest kept, each at most `TOOL_LOG_CALL_MAX_BYTES`
 * (1 KiB) as its JSON: its tool (the live stream's charset, `?` otherwise or when redaction would change it), its short
 * line (`lineOf` and `shortLineOf`, as the stream's) and the head and tail of its error (`headAndTail`), each redacted
 * WHOLE before any cut, then escaped, then cut, shrunk further until the call fits: the error to 200 code points first,
 * then the line. At most `TOOL_LOG_OPEN_MAX` calls are open at once, the oldest dropped, each keyed by an id of at most
 * `TOOL_LOG_ID_MAX` units and holding only its checked tool name and its short line already redacted and cut, so a forged
 * call of a megabyte holds no megabyte while it waits for a result.
 *
 * THE SKILLS A RUN USED (issue #1201). The runner notes each skill the agent read as a custom session entry, once, and
 * marks at its first agent start that it reports them (image/runner/src/skills-used.mjs). The log keeps each skill's
 * name and tier with how often it was noted (at most `TOOL_LOG_SKILLS_MAX`), and `skillsReported`, true once the marker
 * or a note was seen: false is an image from before this, which says nothing, never a run that used none.
 *
 * PRIOR AND REPLAY. A resumed session's earlier lines (`prior`) are an earlier run's and count nothing. After a reset
 * (the file rewritten), a `replay` line counts nothing either, except a result that closes a call still open, since that
 * call is this attempt's and its result only arrived inside the rewrite (run-progress.mjs's reset rule).
 */

/** The key's prefix; the key is this plus the sanitized job id, as `run:live:` and `run:progress:` are. */
export const TOOL_LOG_KEY_PREFIX = "run:tools:";
/** One run's tool log key. */
export const toolLogKeyFor = (jobId) => `${TOOL_LOG_KEY_PREFIX}${sanitizeJobId(jobId)}`;
/** The shape version of the key's value. */
export const TOOL_LOG_VERSION = 1;
/** The most failed calls kept, the newest (an owner decision on #1201). */
export const TOOL_LOG_FAILED_MAX = 10;
/** The most UTF-8 bytes one kept call takes as JSON (an owner decision on #1201). */
export const TOOL_LOG_CALL_MAX_BYTES = 1024;
/** The most code points a kept call's short line carries before the byte bound: the live stream's `LIVE_LINE_MAX`. */
export const TOOL_LOG_LINE_MAX = 200;
/** The most code points a kept call's error starts from; the byte bound may cut it further. */
export const TOOL_LOG_ERROR_MAX = 800;
/** Calls open at once: run-progress.mjs's `PROGRESS_OPEN_MAX`, for its reason. A test holds the two equal. */
export const TOOL_LOG_OPEN_MAX = 256;
/** The longest pi call id kept: run-progress.mjs's `PROGRESS_ID_MAX`. A test holds the two equal. */
export const TOOL_LOG_ID_MAX = 128;
/** The most skills kept, the first noted. */
export const TOOL_LOG_SKILLS_MAX = 32;
/** Each Valkey call's bound, as the stream's. */
const OP_TIMEOUT_MS = 1_000;

const isCallId = (id) => typeof id === "string" && id !== "" && id.length <= TOOL_LOG_ID_MAX;
/** An assistant message pi never runs the tools of: a provider error or an abort (run-progress.mjs `runsNoTools`). */
const runsNoTools = (message) => message.stopReason === "error" || message.stopReason === "aborted";
const isTime = (ts) => Number.isSafeInteger(ts) && ts >= 0;

/**
 * `makeToolLog({ redact, now })` returns `{ consume(parsed, ts, flags), reset(), summary() }`: the consumer the live
 * transcript's opener feeds, and what it writes at the attempt's end. Never throws.
 *
 *   - `summary()` is `{ v, failed, calls, skills, skillsReported }`: `failed` every failed call this attempt made (forged
 *     lines included, as progress counts them), `calls` the newest `TOOL_LOG_FAILED_MAX` of them, oldest first, each
 *     `{ tool, line, error, at }` (`line` null where the tool has none, `at` the result's time in ms); `skills` the
 *     skills the agent read, `{ name, tier, count }` in the order first noted; `skillsReported` whether the runner says
 *     which skills it used.
 */
export function makeToolLog({ redact = (t) => String(t ?? ""), now = () => Date.now() } = {}) {
	const open = new Map(); // pi call id -> { tool, line }
	const calls = [];
	let failed = 0;
	const skills = new Map(); // `${tier}\0${name}` -> { name, tier, count }
	let skillsReported = false;

	/** The tool's name as the stream shows it: its charset, and `?` when redaction would change it or throws. */
	const toolOf = (name) => {
		if (typeof name !== "string" || !LIVE_TOOL_RE.test(name)) return "?";
		try {
			return redact(name) === name ? name : "?";
		} catch {
			return "?";
		}
	};

	/** A text redacted whole, or null when it is none or the redactor threw (never the raw text). */
	const redacted = (text) => {
		if (typeof text !== "string" || text === "") return null;
		try {
			return String(redact(text));
		} catch {
			return null;
		}
	};

	/** A call's short line as kept: its field redacted whole, then its first line, escaped and cut to `TOOL_LOG_LINE_MAX`. */
	const keptLine = (raw) => {
		const whole = redacted(raw);
		const first = whole === null ? null : shortLineOf(whole);
		return first === null ? null : clip(escapeText(headOf(first, 2 * TOOL_LOG_LINE_MAX + 2)), TOOL_LOG_LINE_MAX).text || null;
	};

	/**
	 * One kept call within `TOOL_LOG_CALL_MAX_BYTES`. The error is redacted ONCE; each step only cuts: the error down to
	 * 200 code points first (enough for its head, the marker and its tail), then the line, then both.
	 */
	const fitted = (tool, line, rawError, at) => {
		const error = redacted(rawError);
		for (const [lineMax, errorMax] of [[TOOL_LOG_LINE_MAX, TOOL_LOG_ERROR_MAX], [TOOL_LOG_LINE_MAX, 400], [TOOL_LOG_LINE_MAX, 200], [120, 200], [60, 200], [0, 200], [0, 120], [0, 60], [0, 0]]) {
			const call = { tool, line: lineMax > 0 && line !== null ? clip(line, lineMax).text || null : null, error: errorMax > 0 && error !== null ? headAndTail(error, errorMax).text : null, at };
			if (Buffer.byteLength(JSON.stringify(call)) <= TOOL_LOG_CALL_MAX_BYTES) return call;
		}
		return { tool, line: null, error: null, at };
	};

	const keep = (call) => {
		calls.push(call);
		while (calls.length > TOOL_LOG_FAILED_MAX) calls.shift();
	};

	return {
		consume(parsed, ts, flags = {}) {
			try {
				if (flags?.prior === true) return;
				if (parsed?.type === "custom") {
					if (parsed.customType === SKILLS_REPORTED_TYPE) skillsReported = true;
					const note = skillNoteOf(parsed);
					if (note === null || flags?.replay === true) return;
					skillsReported = true;
					const key = `${note.tier}\u0000${note.name}`;
					const kept = skills.get(key);
					if (kept) kept.count += 1;
					else if (skills.size < TOOL_LOG_SKILLS_MAX) skills.set(key, { ...note, count: 1 });
					return;
				}
				if (parsed?.type !== "message") return;
				const message = parsed.message ?? {};
				if (message.role === "assistant") {
					// A replayed call was seen before the rewrite; an errored or aborted turn's calls never run.
					if (flags?.replay === true || runsNoTools(message) || !Array.isArray(message.content)) return;
					for (const part of message.content) {
						if (part?.type !== "toolCall" || !isCallId(part.id)) continue;
						open.delete(part.id);
						open.set(part.id, { tool: toolOf(part.name), line: keptLine(lineOf(part.name, part.arguments)) });
						while (open.size > TOOL_LOG_OPEN_MAX) open.delete(open.keys().next().value);
					}
					return;
				}
				if (message.role !== "toolResult") return;
				const id = isCallId(message.toolCallId) ? message.toolCallId : null;
				const call = id === null ? undefined : open.get(id);
				if (call === undefined && flags?.replay === true) return;
				if (id !== null) open.delete(id);
				if (message.isError !== true) return;
				failed += 1;
				keep(fitted(call?.tool ?? toolOf(message.toolName), call?.line ?? null, contentText(message.content), isTime(ts) ? ts : now()));
			} catch {}
		},
		reset() {},
		summary() {
			return { v: TOOL_LOG_VERSION, failed, calls: calls.map((c) => ({ ...c })), skills: [...skills.values()].map((k) => ({ ...k })), skillsReported };
		},
	};
}

function bounded(promise, ms) {
	let timer;
	return Promise.race([
		Promise.resolve(promise),
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error("tool log timeout")), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/**
 * Writes an attempt's tool log at its end: `SET <key> <json> PX <ttlMs>` when it kept a failed call, a skill, or the
 * runner's word that it reports skills (so "used none" is said), else `DEL <key>`,
 * so the key always holds the latest attempt's, as the live stream does (a retry's clean end clears an earlier
 * attempt's failures). Bounded by `timeoutMs`; never throws. Returns `{ written: "set" | "deleted" | "skipped" | "failed" }`.
 */
export async function writeToolLog(redis, jobId, summary, { ttlMs, timeoutMs = OP_TIMEOUT_MS, log = () => {} } = {}) {
	if (!redis || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) return { written: "skipped" };
	const key = toolLogKeyFor(jobId);
	try {
		const says = summary && ((Array.isArray(summary.calls) && summary.calls.length > 0) || (Array.isArray(summary.skills) && summary.skills.length > 0) || summary.skillsReported === true);
		if (says) {
			await bounded(redis.set(key, JSON.stringify(summary), "PX", ttlMs), timeoutMs);
			return { written: "set" };
		}
		await bounded(redis.del(key), timeoutMs);
		return { written: "deleted" };
	} catch {
		log("run_tool_log_write_failed", { jobId: sanitizeJobId(jobId) });
		return { written: "failed" };
	}
}
