/**
 * What Valkey holds of the sandboxes that wait paused (issue #1567, `DES-QUESTION-PAUSE`): the limits a wait has, the word its worker
 * leaves for the page and for the run queued for its answer, and the two things a person may ask of it. Read by the console too, so
 * it holds nothing of a container or of a job's folder (question-pause.mjs is the wait itself).
 *
 * WHAT IT MAY HOLD. Closed words, times, the run's id, its host and the name of a lock: never a word of a question or an answer.
 */

import { JOB_FIELD } from "./bullmq-internals.mjs";

const MINUTE = 60_000;
/** The longest a paused sandbox keeps something shared (`run.locks`): the owner's number. */
export const SHARED_LOCK_WAIT_MS = 15 * MINUTE;
/** What "Keep a day longer" adds. */
export const PAUSE_KEEP_MS = 24 * 60 * MINUTE;
/**
 * The longest a run may wait in all, whatever is pressed: frozen memory, a job directory and the keys in its container are held for it. This one
 * number is the bound, for the wait, the button and its preview. The guides say it in words (questions, secrets, upgrading, console).
 */
export const PAUSE_TOTAL_MAX_MS = 7 * 24 * 60 * MINUTE;
/** How often a person may ask pi something back about one run's questions while it waits. Each is a model call on a conversation that only grows, and after them an answer starts a new run. */
export const PAUSE_ASKS_MAX = 5;
/** How long the word that a sandbox waits stands without being written again, so that a worker that died leaves none. */
export const PAUSE_LIVE_TTL_MS = 60_000;
/** How long how it ended is kept for the page, past the question's own life. */
const PAUSE_ENDED_TTL_MS = 14 * 24 * 60 * MINUTE;
const PAUSE_COMMAND_TTL_MS = 5 * MINUTE;
/** What an answer in line waits for where that is no other job's turn: the whole fleet is paused (`pi-dispatch pause`), or its worker is about to restart. */
export const PAUSE_HOLDS = Object.freeze(["fleet", "restart"]);

/** A sandbox that waits: frozen; its answer in line for a slot, a lock or the room; keeping something shared; slept to disk; going on. */
export const PAUSE_LIVE_STATES = Object.freeze(["paused", "turn", "lock", "asleep", "waking"]);
/** One that does not any more: the same run went on; it was closed; or this question never paused. */
export const PAUSE_ENDED_STATES = Object.freeze(["woken", "closed", "none"]);
/** Why a sandbox was closed, or why a question never paused, each a sentence on the page (question-pause-view in the console). */
export const PAUSE_WHYS = Object.freeze(["time", "lock", "freed", "stopped", "memory", "disk", "changed", "asks", "budget", "credential", "settings", "failed", "ended", "venue", "image", "host", "copy", "other-calls", "calls-in-flight", "unmetered", "file-unwritten", "answer-unwritten", "todo", "no-folder"]);

const PREFIX = "run:question:pause:";
export const pauseKey = (id) => `${PREFIX}${id}`;
export const pauseCommandKey = (id) => `${PREFIX}ask:${id}`;
/**
 * Which way the answer to `generation` went. `goes:<queue key of the job>` from right before anything may run with it, which the question's record
 * writes in the step that says it is this run's still (`question-record.mjs` `wake`), and WOKEN from when the run said that it read it.
 * Between the two nobody else may have it: a run that did read it and one that never did look the same from outside.
 */
export const wokenKey = (id, generation) => `${PREFIX}woken:${id}:${generation}`;
export const WOKEN = "1";
export const goesOf = (jobKey) => `goes:${jobKey}`;
/** How long that word stands, past the question's own life. */
export const WOKEN_TTL_MS = PAUSE_ENDED_TTL_MS;
export const pausedRunKey = (queue, jobId) => `${PREFIX}run:${queue}:${jobId}`;
/** Which question the run `runId` waits or waited on, for a page that knows the run alone: once answered, its question is in no list. */
export const pauseOfRunKey = (runId) => `${PREFIX}of:${runId}`;
const QUESTION_ID = /^[0-9a-f]{64}$/;

/** The view of `text`, or null for anything a page could not say. */
export function pauseViewOf(text) {
	let v;
	try {
		v = JSON.parse(text);
	} catch {
		return null;
	}
	if (v === null || typeof v !== "object" || v.v !== 1 || !Number.isSafeInteger(v.generation) || ![...PAUSE_LIVE_STATES, ...PAUSE_ENDED_STATES].includes(v.state)) return null;
	const at = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
	const lock = v.lock !== null && typeof v.lock === "object" && typeof v.lock.name === "string" ? { name: v.lock.name.slice(0, 200), waiting: at(v.lock.waiting) ?? 0 } : null;
	return { generation: v.generation, state: v.state, live: PAUSE_LIVE_STATES.includes(v.state), runId: typeof v.runId === "string" ? v.runId : null, host: typeof v.host === "string" ? v.host : null, since: at(v.since), until: at(v.until), keep: v.keep === true, lock, hold: PAUSE_HOLDS.includes(v.hold) ? v.hold : null, why: PAUSE_WHYS.includes(v.why) ? v.why : null, moved: at(v.moved), at: at(v.at) };
}

/**
 * What Valkey holds of the waits. Every method answers rather than throws: a store that is down is a wait nobody can see, and no
 * reason to end one. The one step that decides anything, who takes the answer, is the question record's own (`store.wake`).
 */
export function makeQuestionPauseStore({ redis, now = () => Date.now(), log = () => {} }) {
	const quiet = async (step, otherwise, run) => {
		try {
			return await run();
		} catch (error) {
			log("question_pause_store", { step, code: typeof error?.code === "string" ? error.code : "error" });
			return otherwise;
		}
	};
	return {
		put: (id, view) => quiet("put", false, async () => {
			await redis.set(pauseKey(id), JSON.stringify({ v: 1, at: now(), ...view }), "PX", PAUSE_LIVE_STATES.includes(view.state) ? PAUSE_LIVE_TTL_MS : PAUSE_ENDED_TTL_MS);
			if (typeof view.runId === "string") await redis.set(pauseOfRunKey(view.runId), id, "PX", PAUSE_ENDED_TTL_MS);
			return true;
		}),
		read: (id) => quiet("read", null, async () => pauseViewOf(await redis.get(pauseKey(id)))),
		/** The same of the question the run `runId` waited on last, null where it waited on none. */
		ofRun: (runId) => quiet("of-run", null, async () => {
			const id = await redis.get(pauseOfRunKey(runId));
			const view = id === null || !QUESTION_ID.test(id) ? null : pauseViewOf(await redis.get(pauseKey(id)));
			return view?.runId === runId ? view : null;
		}),
		/** A person's `keep` or `free`, for the host that holds the sandbox. */
		command: (id, what) => quiet("command", false, async () => QUESTION_ID.test(id ?? "") && ["keep", "free"].includes(what) && (await redis.set(pauseCommandKey(id), what, "PX", PAUSE_COMMAND_TTL_MS)) === "OK"),
		takeCommand: (id) => quiet("take-command", null, async () => {
			const what = await redis.get(pauseCommandKey(id));
			if (what !== null) await redis.del(pauseCommandKey(id));
			return what;
		}),
		/**
		 * The run that asked read the answer to `generation`: the run queued for it has nothing to do, and a crash from here is a run's own.
		 * One step. False where it may not have been written, and whoever knows says it again.
		 */
		woke: (id, generation, queue, jobId) => quiet("woke", false, async () => (await redis.multi().set(wokenKey(id, generation), WOKEN, "PX", WOKEN_TTL_MS).del(pausedRunKey(queue, jobId)).exec()).every(([error]) => error === null)),
		/**
		 * What the run queued for an answer finds, and the question sweep: `live` while the sandbox that asked may still take it or go on with
		 * it, `woken` where it did, `lost` where the job that was about to is over and nobody knows whether it read it, else null, which
		 * is one that never went on with it. A store that does not answer is `unread`, and that run waits too, since it could not claim the
		 * answer either.
		 */
		standing: (id, generation) => quiet("standing", "unread", async () => {
			const [woken, view] = await redis.mget(wokenKey(id, generation), pauseKey(id));
			if (woken === WOKEN) return "woken";
			if (woken !== null) {
				const jobKey = woken.slice(goesOf("").length);
				const [exists, over] = [await redis.exists(jobKey), await redis.hget(jobKey, JOB_FIELD.finished)];
				return exists === 1 && over === null ? "live" : "lost";
			}
			const seen = view === null ? null : pauseViewOf(view);
			return seen?.live === true && seen.generation === generation ? "live" : null;
		}),
		/** The word that an answer went on is taken away, once its question is open again. */
		unwoke: (id, generation) => quiet("unwoke", false, async () => (await redis.del(wokenKey(id, generation)), true)),
		/** What a crash of this worker leaves of the job, for whoever finds it stalled: the closed run's result, and the answer to give back. */
		mark: (queue, jobId, value) => quiet("mark", false, async () => (await redis.set(pausedRunKey(queue, jobId), JSON.stringify(value), "PX", PAUSE_ENDED_TTL_MS)) === "OK"),
		unmark: (queue, jobId) => quiet("unmark", false, async () => (await redis.del(pausedRunKey(queue, jobId)), true)),
		/**
		 * How many of `jobIds`, the active jobs of `queue`, only wait in a paused sandbox: a restart closes those and need not wait for them. One that
		 * goes on, or whose word that it waits is gone, is not among them, and a store that does not answer counts none.
		 */
		resting: (queue, jobIds) => quiet("resting", 0, async () => {
			let resting = 0;
			for (const jobId of jobIds) {
				const text = await redis.get(pausedRunKey(queue, jobId));
				const id = text === null ? null : JSON.parse(text)?.question?.id;
				const view = QUESTION_ID.test(id ?? "") ? pauseViewOf(await redis.get(pauseKey(id))) : null;
				if (view?.live === true && view.state !== "waking") resting += 1;
			}
			return resting;
		}),
		marked: async (queue, jobId) => {
			const text = await redis.get(pausedRunKey(queue, jobId));
			if (text === null) return null;
			try {
				return JSON.parse(text);
			} catch {
				return null;
			}
		},
	};
}
