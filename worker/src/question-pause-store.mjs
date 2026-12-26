/**
 * What Valkey holds of the sandboxes that wait paused (issue #1567, `DES-QUESTION-PAUSE`): the limits a wait has, the word its worker
 * leaves for the page and for the run queued for its answer, and the two things a person may ask of it. Read by the console too, so
 * it holds nothing of a container or of a job's folder (question-pause.mjs is the wait itself).
 *
 * WHAT IT MAY HOLD. Closed words, times, the run's id, its host and the name of a lock: never a word of a question or an answer.
 */

import { JOB_FIELD, queueKey } from "./bullmq-internals.mjs";

const MINUTE = 60_000;
/** The longest a paused sandbox keeps something shared (`run.locks`): the owner's number. */
export const SHARED_LOCK_WAIT_MS = 15 * MINUTE;
/** What "Keep a day longer" adds. */
export const PAUSE_KEEP_MS = 24 * 60 * MINUTE;
/**
 * How long after the first moment a run waited its sandbox is closed, whatever is pressed, asleep or not, and however often it asked since: the
 * owner's number. Memory, a job directory and the keys in its container are held until then. This one number is the bound, for the wait, the button,
 * its preview and the page. The guides say it in words (questions, secrets, upgrading, console).
 */
export const PAUSE_TOTAL_MAX_MS = 48 * 60 * MINUTE;
/** How often a person may ask pi something back about one run's questions while it waits. Each is a model call on a conversation that only grows, and after them an answer starts a new run. */
export const PAUSE_ASKS_MAX = 5;
/** How long the word that a sandbox waits stands without being written again, so that a worker that died leaves none. */
export const PAUSE_LIVE_TTL_MS = 60_000;
/** How long how it ended is kept for the page, past the question's own life. */
const PAUSE_ENDED_TTL_MS = 14 * 24 * 60 * MINUTE;
const PAUSE_COMMAND_TTL_MS = 5 * MINUTE;
/** What an answer in line waits for where that is no other job's turn: the whole fleet is paused (`pi-dispatch pause`), or its worker is about to restart. */
export const PAUSE_HOLDS = Object.freeze(["fleet", "restart"]);

/** The words of `wokenKey` where a run was lost as it went on: nobody may have the answer until the question is open again. */
export const LOST = "lost";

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
/** What the job's worker leaves of a sandbox that waits. Where the job goes to another queue, machine-queue.mjs moves it in the same step. */
export const pausedRunKey = (queue, jobId) => `${PREFIX}run:${queue}:${jobId}`;
/** Which question the run `runId` waits or waited on, for a page that knows the run alone: once answered, its question is in no list. */
export const pauseOfRunKey = (runId) => `${PREFIX}of:${runId}`;
const QUESTION_ID = /^[0-9a-f]{64}$/;

/*
 * A WRITE MAY LAND LATE: its link to Valkey was away for longer than its job was believed to live, and somebody else moved the question on
 * meanwhile. So each write says in one step whose word it may replace: a view its own run's or an ended one's, the word that an answer went on
 * its own job's, a mark its own attempt's, and a person's press is taken by the ask it was meant for alone. The question's record guards its
 * own moves by the instant a wake wrote (question-record.mjs).
 */
const PUT_VIEW = `-- pause:put
local was = redis.call('GET', KEYS[1])
if was then
 local read, v = pcall(cjson.decode, was)
 if read and type(v) == 'table' and type(v.generation) == 'number' then
  local mine, asked, live = v.runId == ARGV[3], tonumber(ARGV[4]), false
  for word in string.gmatch(ARGV[6], '%a+') do if v.state == word then live = true end end
  if live and (v.generation > asked or (v.generation == asked and not mine)) then return 0 end
  if v.generation > asked and not string.find(' ' .. ARGV[6] .. ' ', ' ' .. ARGV[5] .. ' ', 1, true) then return 0 end
  if mine and (v.generation > asked or (v.generation == asked and v.state == 'woken' and ARGV[5] ~= 'woken')) then return 0 end
 end
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
if ARGV[3] ~= '' then redis.call('SET', KEYS[2], ARGV[7], 'PX', ARGV[8]) end
return 1`;
const TAKE_COMMAND = `-- pause:take
local what = redis.call('GET', KEYS[1])
if what ~= ARGV[1] and what ~= ARGV[2] then return false end
redis.call('DEL', KEYS[1])
return what`;
const WOKE = `-- pause:woke
local word = redis.call('GET', KEYS[1])
if word ~= ARGV[1] and word ~= ARGV[2] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
redis.call('DEL', KEYS[2])
return 1`;
const UNMARK = `-- pause:unmark
local read, v = pcall(cjson.decode, redis.call('GET', KEYS[1]) or '')
if not read or type(v) ~= 'table' then return 0 end
local at = v.startedAt
if at == nil or at == cjson.null then at = '' end
if at ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])`;
const commandText = (what, generation) => `${what}:${generation}`;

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
	return { generation: v.generation, state: v.state, live: PAUSE_LIVE_STATES.includes(v.state), runId: typeof v.runId === "string" ? v.runId : null, host: typeof v.host === "string" ? v.host : null, since: at(v.since), until: at(v.until), keep: v.keep === true, most: at(v.most), lock, hold: PAUSE_HOLDS.includes(v.hold) ? v.hold : null, why: PAUSE_WHYS.includes(v.why) ? v.why : null, moved: at(v.moved), at: at(v.at) };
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
		/** Where the sandbox stands, for the page. False where another run waits on the question now, a later ask has its own word, or nobody could say. */
		put: (id, view) => quiet("put", false, async () => {
			const runId = typeof view.runId === "string" ? view.runId : "";
			const ttl = PAUSE_LIVE_STATES.includes(view.state) ? PAUSE_LIVE_TTL_MS : PAUSE_ENDED_TTL_MS;
			return Number(await redis.eval(PUT_VIEW, 2, pauseKey(id), pauseOfRunKey(runId), JSON.stringify({ v: 1, at: now(), ...view }), ttl, runId, view.generation, view.state, PAUSE_LIVE_STATES.join(" "), id, PAUSE_ENDED_TTL_MS)) === 1;
		}),
		read: (id) => quiet("read", null, async () => pauseViewOf(await redis.get(pauseKey(id)))),
		/** The same of the question the run `runId` waited on last, with that question's `id`; null where it waited on none. */
		ofRun: (runId) => quiet("of-run", null, async () => {
			const id = await redis.get(pauseOfRunKey(runId));
			const view = id === null || !QUESTION_ID.test(id) ? null : pauseViewOf(await redis.get(pauseKey(id)));
			return view?.runId === runId ? { ...view, id } : null;
		}),
		/** A person's `keep` or `free` of the wait on `generation`, for the host that holds the sandbox: pressed as pi goes on, it is not for what pi asks next. */
		command: (id, generation, what) => quiet("command", false, async () => QUESTION_ID.test(id ?? "") && Number.isSafeInteger(generation) && ["keep", "free"].includes(what) && (await redis.set(pauseCommandKey(id), commandText(what, generation), "PX", PAUSE_COMMAND_TTL_MS)) === "OK"),
		takeCommand: (id, generation) => quiet("take-command", null, async () => (await redis.eval(TAKE_COMMAND, 1, pauseCommandKey(id), commandText("keep", generation), commandText("free", generation)))?.split(":")[0] ?? null),
		/**
		 * The run that asked read the answer to `generation`: the run queued for it has nothing to do, and a crash from here is a run's own.
		 * One step, over the job's own word that it goes on alone: `"gone"` where that no longer stands, since its job was found over and the
		 * question went back to a person, whose next answer this must not stop. False where it may not have been written, and whoever knows says it again.
		 */
		woke: (id, generation, queue, jobId) => quiet("woke", false, async () => (Number(await redis.eval(WOKE, 2, wokenKey(id, generation), pausedRunKey(queue, jobId), goesOf(queueKey(queue, jobId)), WOKEN, WOKEN_TTL_MS)) === 1 ? true : "gone")),
		/**
		 * What the run queued for an answer finds, and the question sweep: `live` while the sandbox that asked may still take it or go on with
		 * it, `woken` where it did, `lost` where the job that was about to is over and nobody knows whether it read it, else null, which
		 * is one that never went on with it. A store that does not answer is `unread`, and that run waits too, since it could not claim the
		 * answer either.
		 */
		standing: (id, generation) => quiet("standing", "unread", async () => {
			const [woken, view] = await redis.mget(wokenKey(id, generation), pauseKey(id));
			if (woken === WOKEN || woken === LOST) return woken === LOST ? "lost" : "woken";
			if (woken !== null) {
				const jobKey = woken.slice(goesOf("").length);
				const [exists, over] = [await redis.exists(jobKey), await redis.hget(jobKey, JOB_FIELD.finished)];
				return exists === 1 && over === null ? "live" : "lost";
			}
			const seen = view === null ? null : pauseViewOf(view);
			return seen?.live === true && seen.generation === generation ? "live" : null;
		}),
		/** What a crash of this worker leaves of the job, for whoever finds it stalled: the closed run's result, and the answer to give back. */
		mark: (queue, jobId, value) => quiet("mark", false, async () => (await redis.set(pausedRunKey(queue, jobId), JSON.stringify(value), "PX", PAUSE_ENDED_TTL_MS)) === "OK"),
		/** Its own attempt's alone, by the `startedAt` the mark holds: a job tried again under the same id has a mark of its own. */
		unmark: (queue, jobId, startedAt) => quiet("unmark", false, async () => (await redis.eval(UNMARK, 1, pausedRunKey(queue, jobId), startedAt ?? ""), true)),
		/**
		 * The ids among `jobIds`, active jobs of `queue`, that only wait in a paused sandbox: whoever stops the worker closes those and need not wait
		 * for them. One that goes on, or whose word that it waits is gone, is not among them, and a store that does not answer names none.
		 */
		resting: (queue, jobIds) => quiet("resting", new Set(), async () => {
			const resting = new Set();
			for (const jobId of jobIds) {
				const text = await redis.get(pausedRunKey(queue, jobId));
				const id = text === null ? null : JSON.parse(text)?.question?.id;
				const view = QUESTION_ID.test(id ?? "") ? pauseViewOf(await redis.get(pauseKey(id))) : null;
				if (view?.live === true && view.state !== "waking") resting.add(jobId);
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

/** Whether the run `runId` waits paused for an answer now, so that it reads no message (issue #1622). A store that does not answer says no. */
export async function runAsks({ redis, runId }) {
	const view = await makeQuestionPauseStore({ redis }).ofRun(runId);
	return view?.live === true && view.state !== "waking";
}
/** Why it takes no message, for the console, the panel and the command line. */
export const RUN_ASKS_TEXT = "the run waits for an answer to its question, and reads no message until it has one: answer the question instead";

/**
 * Which active jobs of the BullMQ `queue`, named `name`, only wait in a paused sandbox (`resting`), as a Set of ids. For everybody who waits until
 * no job works: a drain, the canary, `pi-dispatch status`. An active job is one the queue gave to a worker, and one that waits is still that.
 */
export async function restingIn(queue, name) {
	if (typeof queue.getRanges !== "function") return new Set();
	return makeQuestionPauseStore({ redis: await queue.client }).resting(name, await queue.getRanges(["active"], 0, -1));
}
