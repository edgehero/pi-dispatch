/**
 * A workflow dispatcher's durable state in Valkey (issue #789, INT-DISPATCHER-STATE "Workflows"): one record per workflow,
 * its checkpoint apart, the open workflows of each dispatcher, and one schedule of due wakes for the whole fleet.
 *
 *   dispatcher:wf:<id>:<wfId>        the workflow's record (JSON): phase, gen, step, attempt, times, wake, events waiting, totals
 *   dispatcher:wf:ckpt:<id>:<wfId>   the last step's checkpoint (JSON), the model's own words: never read by the console
 *   dispatcher:wf:active:<id>        the dispatcher's open workflows (a set of wfIds), for its maxActive bound
 *   dispatcher:wf:recent:<id>        its last 50 workflows by their last write (a sorted set of wfIds), for the console
 *   dispatcher:wf:due                every waiting workflow by its wake time (a sorted set of "<id>:<wfId>")
 *
 * Every write is one script and a compare-and-set on the record's `gen` (`WF_CAS`): the record, the open set, the due
 * schedule and the checkpoint move together or not at all, so two workers can never both wake, hold or settle the same
 * workflow, and an event replayed after a crash finds the workflow it already started. Nothing here calls a model, a
 * forge or a clock but the injected `now`.
 */
import { createHash } from "node:crypto";
import { DISPATCHER_ID_RE } from "./dispatcher-contract.mjs";

/** The closed phases. Open: starting, woken, running, waiting, paused. Stopped for a person: review. Terminal: the rest. */
export const WORKFLOW_PHASES = Object.freeze(["starting", "woken", "running", "waiting", "paused", "review", "finished", "expired", "cancelled", "refused"]);
export const WORKFLOW_OPEN_PHASES = Object.freeze(["starting", "woken", "running", "waiting", "paused", "review"]);
export const WORKFLOW_TERMINAL_PHASES = Object.freeze(["finished", "expired", "cancelled", "refused"]);
/**
 * How long a record and its checkpoint are kept once the workflow ends. An open one (stopped for a person included) is
 * kept until it ends: it holds one of its dispatcher's `maxActive` places, and a person must be able to see and cancel it.
 */
export const WORKFLOW_TTL_MS = 15 * 24 * 60 * 60 * 1000;
/** The events a workflow keeps waiting for its next step, and the steps its record keeps. */
export const WORKFLOW_PENDING_MAX = 8;
export const WORKFLOW_STEPS_KEPT = 24;
export const WORKFLOW_RECORD_MAX_BYTES = 32 * 1024;
const WF_ID_RE = /^[a-f0-9]{32}$/;

export const WORKFLOW_PREFIX = "dispatcher:wf";
export const workflowKey = (id, wfId, prefix = WORKFLOW_PREFIX) => `${prefix}:${id}:${wfId}`;
export const workflowCheckpointKey = (id, wfId, prefix = WORKFLOW_PREFIX) => `${prefix}:ckpt:${id}:${wfId}`;
export const workflowActiveKey = (id, prefix = WORKFLOW_PREFIX) => `${prefix}:active:${id}`;
export const workflowRecentKey = (id, prefix = WORKFLOW_PREFIX) => `${prefix}:recent:${id}`;
/** How many of a dispatcher's workflows its recent index keeps, newest write first. */
export const WORKFLOW_RECENT_KEPT = 50;
export const workflowDueKey = (prefix = WORKFLOW_PREFIX) => `${prefix}:due`;
export const WORKFLOW_DUE_KEY = workflowDueKey();

/** A workflow's id: the dispatcher and the event that started it, hashed, so a replay of that event is the same workflow. */
export const workflowIdOf = (dispatcherId, findingId) => createHash("sha256").update(`${dispatcherId}\0wf\0${findingId}`).digest("hex").slice(0, 32);
/**
 * A step job's id: one per workflow step and attempt, so a duplicate wake enqueues nothing BullMQ holds already, while
 * a person's resume (which raises the record's `attempt`) queues a step whose earlier job is still kept as finished.
 */
export const workflowStepJobId = (wfId, step, attempt = 0) => `dispatcher-step-${wfId}-${step}-${attempt}`;

const check = (id, wfId) => {
	if (typeof id !== "string" || !DISPATCHER_ID_RE.test(id)) throw new Error("invalid dispatcher id");
	if (typeof wfId !== "string" || !WF_ID_RE.test(wfId)) throw new Error("invalid workflow id");
};
const parse = (raw) => {
	if (typeof raw !== "string") return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
};

/**
 * One transition: the record at `ARGV[1]` (its gen, "0" for none) becomes `ARGV[2]`, the open set and the due schedule
 * follow, and the checkpoint is kept, set or deleted. "full" refuses a create past `ARGV[9]` open workflows.
 * KEYS: record, open set, due schedule, checkpoint, recent index. ARGV: expected gen, record JSON, member, due at ("" for
 * none), open ("1"/"0"), checkpoint ("" keep, "-" delete, else the JSON), TTL ms, maxActive ("0" for no bound), wfId,
 * the write's time (the recent index's score), the record keys' prefix for this dispatcher ("<prefix>:<id>:").
 * An open workflow's record and checkpoint carry no expiry; an ended one's expire after the TTL. Before a create counts
 * the open set, a member whose record is gone leaves it, so no lost record holds a place.
 */
export const WF_CAS = `
local cur = redis.call("GET", KEYS[1])
local gen = 0
if cur then
  local ok, rec = pcall(cjson.decode, cur)
  if ok and type(rec) == "table" and tonumber(rec.gen) then gen = tonumber(rec.gen) end
end
if tostring(gen) ~= ARGV[1] then return "stale" end
if ARGV[1] == "0" and tonumber(ARGV[8]) > 0 then
  for _, m in ipairs(redis.call("SMEMBERS", KEYS[2])) do
    if redis.call("EXISTS", ARGV[11] .. m) == 0 then redis.call("SREM", KEYS[2], m) end
  end
  if redis.call("SCARD", KEYS[2]) >= tonumber(ARGV[8]) then return "full" end
end
if ARGV[5] == "1" then redis.call("SET", KEYS[1], ARGV[2]) else redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[7]) end
if ARGV[5] == "1" then redis.call("SADD", KEYS[2], ARGV[9]) else redis.call("SREM", KEYS[2], ARGV[9]) end
if ARGV[4] == "" then redis.call("ZREM", KEYS[3], ARGV[3]) else redis.call("ZADD", KEYS[3], ARGV[4], ARGV[3]) end
if ARGV[6] == "-" then redis.call("DEL", KEYS[4])
elseif ARGV[6] ~= "" then
  if ARGV[5] == "1" then redis.call("SET", KEYS[4], ARGV[6]) else redis.call("SET", KEYS[4], ARGV[6], "PX", ARGV[7]) end
elseif ARGV[5] == "1" then redis.call("PERSIST", KEYS[4])
else redis.call("PEXPIRE", KEYS[4], ARGV[7]) end
redis.call("ZADD", KEYS[5], ARGV[10], ARGV[9])
redis.call("ZREMRANGEBYRANK", KEYS[5], 0, -51)
redis.call("PEXPIRE", KEYS[5], ARGV[7])
return "ok"
`;

/**
 * `makeWorkflowStore({ redis, now, prefix })` -> the store (`prefix` only for a test's own keys). `transition` is the one write; the rest are reads. A record passed to
 * `transition` carries the gen it was read at; the write stamps the next.
 */
export function makeWorkflowStore({ redis, now = Date.now, prefix = WORKFLOW_PREFIX } = {}) {
	async function read(id, wfId) {
		check(id, wfId);
		return parse(await redis.get(workflowKey(id, wfId, prefix)));
	}
	/**
	 * Write `next` over the record read at gen `from` (0 for a new one): `"ok"`, `"stale"` (another write won; read again),
	 * `"full"` (a create past `maxActive`), or `"too-large"`. `checkpoint`: undefined keeps it, null deletes it, else sets it.
	 */
	async function transition(id, wfId, from, next, { checkpoint, maxActive = 0 } = {}) {
		check(id, wfId);
		const record = { ...next, v: 1, id, wfId, gen: from + 1, updatedAt: now() };
		const text = JSON.stringify(record);
		if (Buffer.byteLength(text) > WORKFLOW_RECORD_MAX_BYTES) return "too-large";
		const open = WORKFLOW_OPEN_PHASES.includes(record.phase) ? "1" : "0";
		const due = record.phase === "waiting" && Number.isSafeInteger(record.wakeAt) ? String(record.wakeAt) : "";
		const ckpt = checkpoint === undefined ? "" : checkpoint === null ? "-" : JSON.stringify(checkpoint);
		return redis.eval(WF_CAS, 5, workflowKey(id, wfId, prefix), workflowActiveKey(id, prefix), workflowDueKey(prefix), workflowCheckpointKey(id, wfId, prefix), workflowRecentKey(id, prefix), String(from), text, `${id}:${wfId}`, due, open, ckpt, String(WORKFLOW_TTL_MS), String(maxActive), wfId, String(record.updatedAt), `${prefix}:${id}:`);
	}
	return {
		read,
		transition,
		async readCheckpoint(id, wfId) {
			check(id, wfId);
			return parse(await redis.get(workflowCheckpointKey(id, wfId, prefix)));
		},
		/** The dispatcher's open workflows, newest record first, at most `limit`; a member whose record is gone leaves the set. */
		async open(id, { limit = 64 } = {}) {
			if (!DISPATCHER_ID_RE.test(id)) throw new Error("invalid dispatcher id");
			const ids = (await redis.smembers(workflowActiveKey(id, prefix))).filter((w) => WF_ID_RE.test(w)).slice(0, limit);
			const records = await Promise.all(ids.map((w) => read(id, w).catch(() => undefined)));
			const gone = ids.filter((w, i) => records[i] === null);
			if (gone.length > 0) await redis.srem(workflowActiveKey(id, prefix), ...gone).catch(() => {});
			return records.filter(Boolean).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
		},
		/** The dispatcher's last workflows, open or not, newest write first, at most `limit` (the index keeps 50). */
		async recent(id, { limit = WORKFLOW_RECENT_KEPT } = {}) {
			if (!DISPATCHER_ID_RE.test(id)) throw new Error("invalid dispatcher id");
			const ids = (await redis.zrevrange(workflowRecentKey(id, prefix), 0, Math.min(limit, WORKFLOW_RECENT_KEPT) - 1)).filter((w) => WF_ID_RE.test(w));
			const records = await Promise.all(ids.map((w) => read(id, w).catch(() => null)));
			return records.filter(Boolean);
		},
		/** The checkpoint's size in bytes, or 0: its length alone, never its words (the console reads this, not the text). */
		async checkpointBytes(id, wfId) {
			check(id, wfId);
			return Number(await redis.strlen(workflowCheckpointKey(id, wfId, prefix))) || 0;
		},
		/** The waiting workflows due by `at`: `[{ id, wfId }]`, at most `limit`. */
		async due(at = now(), { limit = 50 } = {}) {
			const members = await redis.zrangebyscore(workflowDueKey(prefix), 0, at, "LIMIT", 0, limit);
			return members.map((m) => {
				const at = m.indexOf(":");
				return { id: m.slice(0, at), wfId: m.slice(at + 1) };
			}).filter((m) => DISPATCHER_ID_RE.test(m.id) && WF_ID_RE.test(m.wfId));
		},
	};
}
