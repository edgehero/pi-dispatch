/**
 * The container's half of a sandbox that waits paused while its question is open (issue #1567, `DES-QUESTION-PAUSE`,
 * `INT-QUESTION-WAIT-CONTRACT`).
 *
 * Without it, `await_human_input` ends the run and the answer starts a new one (`DES-AWAIT-INPUT-ENDS-THE-JOB`). With it, the
 * tool hands its question over and then stays inside its own call until the answer arrives as a file. The worker freezes the
 * container while it waits, so nothing in it runs, and thaws it once the answer is there.
 *
 * THE QUESTION GOES OUT AS IT DOES AT AN EXIT. The same `question.json` beside the session file, and one signed line on
 * stdout, `{"event":"waiting",...}`, which carries what the exit line would have said had the run ended here: code 0,
 * `awaiting-input`, the question's digest, and what the run has used so far. That makes one line do two jobs. The worker
 * settles the money by it when it gives the unspent reserve back, and when the wait ends without an answer it closes the
 * container and reads this line as the run's exit line, so a closed sandbox IS the parked run of today and nothing about
 * it is made up on the host. It is signed as the exit line is, and its `event` is inside the signed bytes, so neither can
 * be passed off as the other.
 *
 * THE ANSWER COMES IN AS A FILE, on a folder of its own that is mounted read-only (`ANSWER_DIR`), as a steer does (issue #646):
 * written by the worker under a temporary name and renamed, so a half-written one is never read. It names the wait it answers
 * by an id this runner made at random for that one wait, so an answer left from an earlier question is never taken for this
 * one's, even when a run asks the very same question twice.
 * REJECTED: a counter for that id. A sandbox that slept goes on in a new container, whose first question would then carry the
 * number of the old container's first question, and its old answer would answer it.
 *
 * THAT IT READ IT IS SAID TOO, on a second signed line, `{"event":"answered","wait":...}`, written once the answer is in hand and
 * before anything is done with it, so before the next model call. From outside, a container that went on and one that died in the same moment look
 * alike. The worker gives an answer to another run only where this line never came, so it is neither lost nor used twice.
 *
 * WHEN IT DOES NOT WAIT. Freezing is only right while this call is the one thing the run is doing: a tool of the same message
 * would be frozen half way, and a model call in flight is neither settled nor refundable. Then the run ends as it always did,
 * and the exit line says why (`pauseSkipped`).
 */
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { AWAIT_INPUT_TOOL } from "./await-input.mjs";
import { configError } from "./outcome.mjs";

/** Where the worker's answer is mounted, read-only. The worker's `CONTAINER_ANSWER_DIR` is held to it by a test. */
export const ANSWER_DIR = "/run/pi-dispatch/answer";
export const ANSWER_FILE = "answer.json";
export const ANSWER_FILE_VERSION = 1;
/** The most of the answer file that is read. A set of five answers with its frame is far under it. */
export const ANSWER_FILE_MAX_BYTES = 256 * 1024;
/** How often a waiting call looks for its answer. Costs nothing while frozen, and is what a person waits for after a thaw. */
export const ANSWER_POLL_MS = 250;
/** Why a question ended the run on a job that may wait: said on the exit line, so the page can say it. */
export const PAUSE_SKIPPED = Object.freeze(["other-calls", "calls-in-flight", "unmetered", "file-unwritten"]);
/** The event of the signed line a wait begins with. */
export const WAITING_EVENT = "waiting";
/** The event of the signed line that says its answer was read. */
export const ANSWERED_EVENT = "answered";

const WAIT_ID_RE = /^[0-9a-f]{32}$/;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A job that may wait needs a key to sign the wait with and the folder its answer comes in, or it refuses before it spends. */
export function assertPauseReady({ pause, exitKey, dir = ANSWER_DIR, fs = nodeFs }) {
	if (!pause) return;
	if (!exitKey) throw configError("PI_QUESTION_PAUSE is set but no exit key was delivered: the run could not sign what the worker settles by", "pause-no-exit-key");
	let isDir = false;
	try {
		isDir = fs.statSync(dir).isDirectory();
		if (isDir) fs.accessSync(dir, nodeFs.constants.R_OK | nodeFs.constants.X_OK);
	} catch {
		isDir = false;
	}
	if (!isDir) throw configError(`PI_QUESTION_PAUSE is set but ${dir} is not a readable directory: the answer mount did not land`, "pause-answer-missing");
}

/**
 * The answer's file, `{ wait, waitedMs, text, settled }`, or null for anything else. `text` is the tool's result, framed by
 * the worker as data. `settled` is the job's settled answers as they stand now (settled.mjs), or null to keep what it has.
 */
export function parseAnswerFile(text) {
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isRecord(value) || value.v !== ANSWER_FILE_VERSION) return null;
	if (typeof value.wait !== "string" || !WAIT_ID_RE.test(value.wait)) return null;
	if (!Number.isSafeInteger(value.waitedMs) || value.waitedMs < 0) return null;
	if (typeof value.text !== "string" || value.text.trim() === "") return null;
	if (value.settled !== undefined && !Array.isArray(value.settled)) return null;
	return { wait: value.wait, waitedMs: value.waitedMs, text: value.text, settled: value.settled ?? null };
}

/** The answer in `dir`, or null. The folder is read-only to the job, and the file is still read as untrusted bytes. */
export function readAnswerFile(dir = ANSWER_DIR, { fs = nodeFs } = {}) {
	let fd = null;
	try {
		const path = join(dir, ANSWER_FILE);
		const info = fs.lstatSync(path);
		if (!info.isFile() || info.size > ANSWER_FILE_MAX_BYTES) return null;
		fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		const buf = Buffer.alloc(ANSWER_FILE_MAX_BYTES + 1);
		let size = 0;
		for (;;) {
			const n = fs.readSync(fd, buf, size, buf.length - size, null);
			if (n === 0) break;
			size += n;
			if (size > ANSWER_FILE_MAX_BYTES) return null;
		}
		return parseAnswerFile(buf.subarray(0, size).toString("utf8"));
	} catch {
		return null;
	} finally {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch {}
		}
	}
}

/**
 * Whether this call is the only one of its message: `messages` is the session's transcript, whose last assistant message
 * issued it. A batch runs side by side, and a freeze would stop the other calls half way.
 */
export function onlyCallOfItsMessage(messages, toolCallId) {
	const last = [...(Array.isArray(messages) ? messages : [])].reverse().find((message) => message?.role === "assistant");
	const calls = Array.isArray(last?.content) ? last.content.filter((part) => part?.type === "toolCall") : [];
	return calls.length === 1 && calls[0].id === toolCallId;
}

/**
 * `createQuestionWait({ announce, blockedBy, read, onWait, onAnswer, ... })` -> `{ wait({ toolCallId, signal }), state }`.
 *
 *   - `blockedBy(toolCallId)` is why this call cannot wait now (a member of PAUSE_SKIPPED), or null;
 *   - `announce(waitId)` hands the question over: the question file and the signed line. A throw means nothing was handed over,
 *     and the run ends as it always did;
 *   - `said(waitId)` writes the line that says this wait's answer was read. A throw fails the call: nobody would know that the answer was used;
 *   - `onWait()` and `onAnswer({ waitedMs, settled })` hold and release what counts time or hands messages over.
 *
 * `wait` answers `{ text }`, or `{ skipped }` for a call that must end the run instead. An abort (a SIGTERM's own exit does not
 * pass here) rejects, as any tool's does. The timer is a real one on purpose: a run that waits has nothing else to keep the
 * process alive with.
 */
export function createQuestionWait({ announce, blockedBy = () => null, read = () => readAnswerFile(), said = () => {}, onWait = () => {}, onAnswer = () => {}, newId = () => randomBytes(16).toString("hex"), log = () => {}, pollMs = ANSWER_POLL_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
	const state = { waits: 0, skipped: null, waiting: false };
	const skip = (why) => {
		state.skipped = why;
		log("question_pause_skipped", { reason: why });
		return { skipped: why };
	};
	async function wait({ toolCallId, signal } = {}) {
		const blocked = blockedBy(toolCallId);
		if (blocked !== null) return skip(blocked);
		const id = newId();
		try {
			announce(id);
		} catch (error) {
			log("question_file_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
			return skip("file-unwritten");
		}
		state.waits += 1;
		state.waiting = true;
		onWait();
		try {
			const answer = await new Promise((resolve, reject) => {
				let timer = null;
				const onAbort = () => {
					clearTimer(timer);
					reject(new Error("the run was stopped while it waited for an answer"));
				};
				const look = () => {
					const found = read();
					if (found !== null && found.wait === id) {
						signal?.removeEventListener?.("abort", onAbort);
						resolve(found);
						return;
					}
					timer = setTimer(look, pollMs);
				};
				if (signal?.aborted) return onAbort();
				signal?.addEventListener?.("abort", onAbort, { once: true });
				look();
			});
			said(id);
			onAnswer({ waitedMs: answer.waitedMs, settled: answer.settled });
			log("question_answered", { waitedMs: answer.waitedMs });
			return { text: answer.text };
		} finally {
			state.waiting = false;
		}
	}
	return { wait, state };
}

/**
 * The user message a run goes on with in a new container, after its own was put to sleep. Fixed text, like RECOVERY_PROMPT: the
 * answer itself is the tool's result above it. It says what a sleep loses, since the transcript reads as if nothing happened.
 */
export const WAKE_PROMPT = [
	"This job slept while it waited for that answer and goes on in a new container.",
	"The workspace and this conversation are as you left them.",
	"Gone are the processes you had started, everything outside the workspace and /outbox (such as /tmp and installed packages), and any login a tool kept.",
	"Go on from the answer.",
].join(" ");

/** The details key that says a result was put into the transcript here and not returned by a live call. */
export const WAKE_KEY = "piDispatchWake";

/**
 * Answer the one call a slept run was waiting in, with the worker's answer, and persist it. The transcript must end in exactly
 * that call: anything else is not a sleep, and guessing which call an answer belongs to would put a person's words where they
 * were never given. `findOrphans` is recover.mjs's reading of an unanswered call.
 */
export function answerSleptCall({ session, sessionManager, findOrphans, answer, now = () => Date.now() }) {
	const { orphans } = findOrphans(session.agent.state.messages);
	if (orphans.length !== 1 || orphans[0].name !== AWAIT_INPUT_TOOL) throw configError(`PI_WAKE is set but the transcript does not end in one unanswered ${AWAIT_INPUT_TOOL} call (${orphans.length} unanswered)`, "wake-unresumable");
	if (answer === null) throw configError("PI_WAKE is set but no answer was delivered", "wake-unresumable");
	const message = { role: "toolResult", toolCallId: orphans[0].id, toolName: AWAIT_INPUT_TOOL, content: [{ type: "text", text: answer.text }], details: { [WAKE_KEY]: "answered" }, isError: false, timestamp: now() };
	sessionManager.appendMessage(message);
	session.agent.state.messages = [...session.agent.state.messages, message];
}
