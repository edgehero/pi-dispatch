/**
 * The claims that name a machine's own queue (issue #1361, DES-MACHINE-LEAVES-NOTHING-UNREAD). A start that may be tried again keeps
 * the queue its job goes on (job-placement.mjs), and a held dated job keeps the one it waits on. Once that queue is gone, such a
 * claim would add the job there again, where nobody reads, or call a job that was moved no longer there and start its work twice.
 * So whoever takes a queue away points each claim at the queue its job is on now.
 *
 * `CLAIM_KEYS` are the keys that hold one, as Valkey patterns: a hash's values or a string, each JSON with a `queue` in it or words
 * with a space between them. A value is written over only as it was read, and only its queue's name changes.
 */
import { placedKey } from "./merge-gate-store.mjs";
import { NEW_TASKS_KEY } from "./new-task.mjs";
import { newTaskDeliveryId } from "./new-task-job.mjs";
import { QUESTION_RECORD_PREFIX } from "./question-record.mjs";
import { hostQueueName } from "./queue.mjs";
import { roadmapKeys } from "./roadmap-store.mjs";
import { datedLeaseKey, itemIndexKey, leaseKey } from "./wait-state.mjs";
import { workRecordKey } from "./work-record.mjs";

export const CLAIM_KEYS = Object.freeze({
	"a new task's ask": NEW_TASKS_KEY, "a start of the roadmap's drive": roadmapKeys("*").claims, "a review's job": placedKey("*"),
	"a follow-up": workRecordKey("*"), "a dated job's lease": datedLeaseKey("*"), "an item's dated jobs": itemIndexKey("*"),
	// Issue #1737: a second request for the same item asks for its holder there, and would run beside it where that queue is gone.
	"a wait's lease": leaseKey("*"),
	// Its answer goes on where its run was, however much later.
	"a question to a person": `${QUESTION_RECORD_PREFIX}*`,
});

const SWAP = `-- machine-claim
local cur
if ARGV[1] == '1' then cur = redis.call('HGET', KEYS[1], ARGV[2]) else cur = redis.call('GET', KEYS[1]) end
if cur ~= ARGV[3] then return 0 end
if ARGV[1] == '1' then redis.call('HSET', KEYS[1], ARGV[2], ARGV[4]) else redis.call('SET', KEYS[1], ARGV[4], 'KEEPTTL') end
return 1`;
const TRIES = 8;
const object = (v) => v !== null && typeof v === "object";

/** A claim's text with `from` replaced by `toOf(ids)`, `ids` what its job's id ends with; the same text where it names another queue. */
export function claimOn(text, from, toOf, hint) {
	if (typeof text !== "string" || !text.includes(from)) return text;
	if (!/^[{[]/.test(text)) return text.split(" ").map((w, _i, words) => (w === from ? toOf([hint, words.at(-1)]) : w)).join(" ");
	let value;
	try { value = JSON.parse(text); } catch { return text; }
	let changed = false;
	const walk = (v) => {
		if (!object(v)) return;
		if (v.queue === from) {
			v.queue = toOf([v.jobId, v.d, typeof v.id === "string" ? newTaskDeliveryId(v.id) : undefined, hint]);
			// One whose job stays where it is keeps its text, and its generation.
			if (v.queue !== from) changed = true;
		}
		for (const inner of Object.values(v)) walk(inner);
	};
	walk(value);
	if (!changed) return text;
	// A work record's writers go by its generation (work-record.mjs): one that read it before this must read it again.
	if (Number.isSafeInteger(value.gen)) value.gen += 1;
	return JSON.stringify(value);
}

/**
 * Point every claim on `host`'s own queue at `toOf(ids)`. A question's conversation is on that machine too: under its new name `to`,
 * where it has one. How many changed; throws where Valkey does, and may run again.
 */
export async function moveClaims(redis, host, toOf, { to = null } = {}) {
	const from = hostQueueName(host);
	const named = (key, text) => {
		if (to === null || !key.startsWith(QUESTION_RECORD_PREFIX) || !text?.includes(host)) return text;
		try { const q = JSON.parse(text); return q?.host === host ? JSON.stringify({ ...q, host: to }) : text; } catch { return text; }
	};
	let changed = 0;
	const put = async (key, field, read) => {
		for (let i = 0; i < TRIES; i += 1) {
			const raw = await read();
			const next = named(key, claimOn(raw, from, toOf, field ?? key.slice(key.lastIndexOf(":") + 1)));
			if (next === raw) return;
			if (Number(await redis.eval(SWAP, 1, key, field === null ? "0" : "1", field ?? "", raw, next)) === 1) { changed += 1; return; }
		}
		throw Object.assign(new Error("a claim changed under every try"), { code: "CLAIM_BUSY" });
	};
	// One walk over the keys for all of them.
	const matches = Object.values(CLAIM_KEYS).map((match) => match.split("*"));
	const isClaim = (key) => matches.some(([start, end]) => (end === undefined ? key === start : key.length >= start.length + end.length && key.startsWith(start) && key.endsWith(end)));
	let cursor = "0";
	do {
		const [next, keys] = await redis.scan(cursor, "COUNT", 1000);
		cursor = next;
		for (const key of keys.filter(isClaim)) {
			const type = await redis.type(key);
			if (type === "string") await put(key, null, () => redis.get(key));
			if (type === "hash") for (const field of Object.keys(await redis.hgetall(key))) await put(key, field, () => redis.hget(key, field));
		}
	} while (cursor !== "0");
	return changed;
}
