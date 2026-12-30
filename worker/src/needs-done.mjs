/**
 * Tell me when it is done (issue #1724, decided by the owner on 28 Dec): the one way finished work sends a message, for one task, and only
 * where a person asked for it.
 *
 *   needs:done   a hash: field the task's reference, value `{ v: 1, by, at, was, open? }`, a name of the tokens file and a time in ms, the end
 *                the task already had when it was asked for, a time in ms, or null, and `open` where its issue was open beside that end
 *
 *   needs:done:look   "1", kept five minutes by each look, so a page offers it only while a machine is there that will tell
 *
 * The console writes a field and takes it away. A worker with the operator's script looks each minute at the tasks that are named: one that ended
 * since it was asked for is told and leaves the hash. ONCE, with several machines: the message has its own claim (`makeNeedsPerson`), over the
 * task and the moment it was asked, and the field goes only after it. A worker that stops in between leaves it to the next look, which finds it told.
 *
 * WHAT ENDED MEANS is the board's own Done (work-lanes.mjs `endedOf`): its pull request merged or closed, or its issue closed with none open. An
 * end the page already showed (`was`) is not the one that is waited for: somebody opened the task again. The two are compared as they are, never by a
 * clock: a look can be minutes behind the forge, so a task can have ended just before the person asked.
 */
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { NOTIFY_OFF_KEY } from "./notify-switch.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";
import { endedOf } from "./work-lanes.mjs";
import { WORK_ITEM_RE } from "./work-record.mjs";

export const NEEDS_DONE_KEY = "needs:done";
export const NEEDS_DONE_LOOK_KEY = "needs:done:look";
export const NEEDS_DONE_LOOK_MS = 60_000;
const LOOKED_MS = 5 * NEEDS_DONE_LOOK_MS;
/** The most tasks somebody waits to hear of at once. */
export const NEEDS_DONE_MAX = 500;
const COMMAND_MS = 5_000;

const ASK = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 and redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[3]) then return 'full' end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 'ok'`;
/** Takes the field away where it still holds what was read: one that was asked for again in between stays. */
const DROP = "if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then return redis.call('HDEL', KEYS[1], ARGV[1]) end return 0";

const bounded = (promise, ms = COMMAND_MS) => {
	let timer;
	return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("valkey did not answer"), { code: "ETIMEDOUT" })), ms); timer.unref?.(); })]).finally(() => clearTimeout(timer));
};
const isItem = (item) => typeof item === "string" && WORK_ITEM_RE.test(item);

/** A stored value as `{ by, at, was }`, or null for one nothing here wrote. */
export function parseDoneAsk(text) {
	let raw;
	try { raw = JSON.parse(text); } catch { return null; }
	if (raw === null || typeof raw !== "object" || raw.v !== 1 || !TOKEN_NAME_RE.test(raw.by ?? "") || !Number.isSafeInteger(raw.at) || raw.at <= 0 || !(raw.was === null || Number.isSafeInteger(raw.was))) return null;
	return { by: raw.by, at: raw.at, was: raw.was, ...(raw.open === true && { open: true }) };
}

/** Whether a task is over for whoever would ask to hear of it: it ended, and nobody opened its issue again. */
export const isOver = (facts) => endedOf(facts) !== null && facts.itemState !== "open";

/** What the console does with it. Each throws only where Valkey did not answer. */
export function makeDoneAsks({ redis, now = Date.now, commandMs = COMMAND_MS }) {
	return {
		/** Who asked to hear of `item` and when, or null. */
		async of(item) { return isItem(item) ? parseDoneAsk(await bounded(redis.hget(NEEDS_DONE_KEY, item), commandMs)) : null; },
		/** Whether a message comes: a machine looks, and nobody switched this kind off (`INT-NOTIFY-SWITCH`). */
		async ready() {
			const [looked, off] = await bounded(Promise.all([redis.get(NEEDS_DONE_LOOK_KEY), redis.hexists(NOTIFY_OFF_KEY, "done")]), commandMs);
			return looked !== null && off !== 1;
		},
		/** `ok`, or `full`. `facts` the task's own, as the lanes read them. Asked twice, the later one stands. */
		async ask(item, { by, facts = null }) {
			if (!isItem(item) || !TOKEN_NAME_RE.test(by ?? "")) throw new TypeError("a task and a name");
			const was = endedOf(facts)?.at ?? null;
			return String(await bounded(redis.eval(ASK, 1, NEEDS_DONE_KEY, item, JSON.stringify({ v: 1, by, at: now(), was, ...(was !== null && facts.itemState === "open" && { open: true }) }), String(NEEDS_DONE_MAX)), commandMs));
		},
		async forget(item) { return (await bounded(redis.hdel(NEEDS_DONE_KEY, item), commandMs)) === 1; },
	};
}

/**
 * The worker's look. `factsOf(item)` answers a task's facts as the lanes read them (`{ folder }` for one pi-dispatch keeps itself), null for one nothing is kept of;
 * `tell(asked)` is `makeNeedsPerson`'s, and answers once its claim is settled.
 */
export function makeNeedsDone({ redis, factsOf, tell, now = Date.now, log = () => {}, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	const note = (error) => { try { log("needs_person_unavailable", { what: "done", code: typeof error?.code === "string" ? error.code : "error" }); } catch { /* nothing */ } };
	let looking = false;
	async function look() {
		if (looking) return;
		looking = true;
		try {
			await bounded(redis.set(NEEDS_DONE_LOOK_KEY, "1", "PX", LOOKED_MS));
			for (const [item, text] of Object.entries((await bounded(redis.hgetall(NEEDS_DONE_KEY))) ?? {})) {
				const asked = parseDoneAsk(text);
				// Nothing this release wrote: a newer one's, and that one's to end.
				if (asked === null || !isItem(item)) continue;
				const facts = await factsOf(item);
				const ended = facts === null ? null : endedOf(facts);
				// Asked with its pull request merged and its issue open again: the issue closing is the end that is waited for, whose time the pull request's hides.
				if (ended !== null && (ended.at !== asked.was || (asked.open === true && facts.itemState === "closed"))) await tell({ event: "done", cue: ended.how, jobId: facts.last?.runId ?? facts.folder?.jobId ?? item, id: item, generation: asked.at });
				// One nobody can say anything of any more goes with the records of its task.
				else if (now() - asked.at < WORK_KEPT_MS) continue;
				await bounded(redis.eval(DROP, 1, NEEDS_DONE_KEY, item, text));
			}
		} catch (error) { note(error); }
		finally { looking = false; }
	}
	let timer = null;
	return {
		look,
		start() { if (timer === null) { timer = setIntervalFn(() => void look(), NEEDS_DONE_LOOK_MS); timer?.unref?.(); void look(); } },
		close() { if (timer !== null) clearIntervalFn(timer); timer = null; },
	};
}
