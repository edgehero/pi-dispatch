/**
 * What learning automations started, would have started and proposed (issue #1268, INT-DISPATCHER-STARTS), in Valkey:
 *
 *   dispatcher:start:rec:<id>:<startId>    one start's record (JSON): what was asked, on what, and what became of it
 *   dispatcher:start:recent:<id>           a dispatcher's starts by the time they were asked (a sorted set of startIds)
 *   dispatcher:start:open                  every start not settled yet, by when it was last looked at (a sorted set of "<id>:<startId>")
 *   dispatcher:start:real:<id>             the switch of each automation a person let it start (a hash: name -> JSON { by, at, digest })
 *   dispatcher:start:issue:<sha>           the start that took an issue a moment ago (its startId), so two never start on one at once
 *   dispatcher:start:stop                  every learning automation's starts stopped (JSON { by, role, at })
 *   dispatcher:propose:<id>                its proposals (a hash: proposal id -> JSON), waiting and dismissed
 *
 * A start's record is written before anything else happens for it, and every later write is a compare-and-set on the text that was
 * read, so of two workers one moves it. No title, no body and no word of the model's is in one: names from the triggers file, ids,
 * an issue's reference, closed reasons, numbers and times. A proposal does hold the model's words, bounded and redacted, for a person
 * to read; it is no configuration and nothing reads it as one.
 */
import { createHash } from "node:crypto";
import { DISPATCHER_ID_RE } from "./dispatcher-contract.mjs";
import { shadowBar } from "./shadow-bar.mjs";

export const START_PREFIX = "dispatcher";
export const START_STOP_KEY = `${START_PREFIX}:start:stop`;
/** How many starts of one dispatcher are kept, and how long: long enough for ten of an automation that is seldom asked for. */
export const STARTS_KEPT = 200;
export const START_TTL_MS = 180 * 24 * 60 * 60 * 1000;
/** A proposal waits this long, and one a person dismissed is not made again for as long. */
export const PROPOSAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** The most proposals of one dispatcher that wait at once: past them a new one is refused, never an old one pushed out. */
export const PROPOSALS_WAITING_MAX = 5;
/** The most proposals of one dispatcher kept at all, dismissed ones included. */
export const PROPOSALS_KEPT_MAX = 50;

/**
 * Where a start stands: `asked` (written down, not looked at yet), `starting` (every check held and it is in the audit file; its job
 * may be in the queue), `started`, `would` (in shadow: every check held, and nothing was started), `not` (a check said no, `reason`),
 * `ended` (its job ended).
 */
export const START_PHASES = Object.freeze(["asked", "starting", "started", "would", "not", "ended"]);
/** How long a start holds its issue against another's: longer than its job takes to show in the queue, where `busyRefs` sees it. */
export const START_CLAIM_MS = 5 * 60 * 1000;
/** How long one start may be judged before another may: longer than its reads can take together. */
export const START_TURN_MS = 3 * 60 * 1000;
export const START_OPEN_PHASES = Object.freeze(["asked", "starting", "started"]);
/** Why a start did not happen, or a proposal was not kept: the closed words the console says in full. */
export const START_REASONS = Object.freeze([
	"not-listed", "already-asked", "stopped", "dispatcher-paused", "paused", "automation-gone", "automation-off", "no-event", "event-gone", "no-issue", "not-open", "busy", "open-pull-request",
	"day-limit", "cap-changed", "workflow-limit", "unread", "unrecorded", "not-asked", "workflow-ended", "switched-off", "refused-at-pickup", "job-lost",
]);

const START_ID_RE = /^[a-f0-9]{32}$/;
const ACTIVE_NAME_MAX = 200;
const sha = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
/** A start's id: the workflow, the step that asked and the name it asked for, so the same ask read twice is one start. */
export const startIdOf = ({ dispatcherId, wfId, step, name }) => sha("start", dispatcherId, wfId, step, name);
/** A proposal's id: what it would make, never why or by whom, so the same idea twice is one. */
export const proposalIdOf = (dispatcherId, { pattern, task, maxTurns = null }) => sha("propose", dispatcherId, pattern, task, maxTurns);

const parse = (raw) => {
	if (typeof raw !== "string") return null;
	try {
		const value = JSON.parse(raw);
		return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
};
const checkId = (id) => {
	if (typeof id !== "string" || !DISPATCHER_ID_RE.test(id)) throw new Error("invalid dispatcher id");
};
const checkStart = (id, startId) => {
	checkId(id);
	if (typeof startId !== "string" || !START_ID_RE.test(startId)) throw new Error("invalid start id");
};

/**
 * One write of a start's record: KEYS record, recent, open. ARGV: the text it was read at ("" for none), the next text, the TTL ms,
 * the time it was asked, the member of the open set, whether it is open ("1"/"0"), the time of this write, the start id, how many are
 * kept, the prefix of the dispatcher's records. The oldest past the bound go with their records, never one that is still open.
 */
export const START_CAS = `-- dispatcher-start-write
local cur = redis.call("GET", KEYS[1]) or ""
if cur ~= ARGV[1] then return "stale" end
redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[3])
redis.call("ZADD", KEYS[2], ARGV[4], ARGV[8]); redis.call("PEXPIRE", KEYS[2], ARGV[3])
if ARGV[6] == "1" then redis.call("ZADD", KEYS[3], ARGV[7], ARGV[5]) else redis.call("ZREM", KEYS[3], ARGV[5]) end
local over = redis.call("ZCARD", KEYS[2]) - tonumber(ARGV[9])
if over > 0 then
  local d = string.sub(ARGV[5], 1, string.len(ARGV[5]) - string.len(ARGV[8]))
  for _, old in ipairs(redis.call("ZRANGE", KEYS[2], 0, over - 1)) do
    if not redis.call("ZSCORE", KEYS[3], d .. old) then redis.call("ZREM", KEYS[2], old); redis.call("DEL", ARGV[10] .. old) end
  end
end
return "ok"`;

/**
 * Keep one proposal: KEYS the hash. ARGV: its id, its JSON, now, the TTL ms, how many may wait, how many are kept. What is older than
 * the TTL goes first. "kept", "known" (it waits already), "dismissed" (a person said no to it), or "full".
 */
export const PROPOSE_SCRIPT = `-- dispatcher-propose
local now, ttl = tonumber(ARGV[3]), tonumber(ARGV[4])
local waiting, kept = 0, 0
local all = redis.call("HGETALL", KEYS[1])
for i = 1, #all, 2 do
  local ok, p = pcall(cjson.decode, all[i + 1])
  if not ok or type(p) ~= "table" or not tonumber(p.at) or now - tonumber(p.at) >= ttl then redis.call("HDEL", KEYS[1], all[i])
  else
    if all[i] == ARGV[1] then if p.state == "waiting" then return "known" end return "dismissed" end
    kept = kept + 1
    if p.state == "waiting" then waiting = waiting + 1 end
  end
end
if waiting >= tonumber(ARGV[5]) or kept >= tonumber(ARGV[6]) then return "full" end
redis.call("HSET", KEYS[1], ARGV[1], ARGV[2]); redis.call("PEXPIRE", KEYS[1], ttl)
return "kept"`;

/** Delete a key only while it holds what was read of it. */
const DEL_IF_SAME = `if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call("DEL", KEYS[1])`;

/** `makeStartStore({ redis, now, prefix })` -> the store (`prefix` only for a test's own keys). */
export function makeStartStore({ redis, now = Date.now, prefix = START_PREFIX } = {}) {
	const recKey = (id, startId) => `${prefix}:start:rec:${id}:${startId}`;
	const recentKey = (id) => `${prefix}:start:recent:${id}`;
	const openKey = `${prefix}:start:open`;
	const realKey = (id) => `${prefix}:start:real:${id}`;
	const turnKey = (id, name) => `${prefix}:start:turn:${id}:${sha("name", name)}`;
	const stopKey = `${prefix}:start:stop`;
	const proposeKey = (id) => `${prefix}:propose:${id}`;
	const readText = (id, startId) => redis.get(recKey(id, startId));
	async function write(id, startId, from, next) {
		const at = now();
		const text = JSON.stringify({ ...next, v: 1, dispatcher: id, id: startId, updatedAt: at });
		if (Buffer.byteLength(text) > 4096) throw new Error("a start's record is too large");
		return redis.eval(START_CAS, 3, recKey(id, startId), recentKey(id), openKey, from, text, String(START_TTL_MS), String(next.at), `${id}:${startId}`, START_OPEN_PHASES.includes(next.phase) ? "1" : "0", String(at), startId, String(STARTS_KEPT), `${prefix}:start:rec:${id}:`);
	}
	return {
		/** Write a new start down. True for this one and for the same ask written before; false never: a write that fails throws. */
		async ask(id, startId, record) {
			checkStart(id, startId);
			await write(id, startId, "", { ...record, phase: "asked", at: record.at ?? now() });
			return true;
		},
		async read(id, startId) {
			checkStart(id, startId);
			return parse(await readText(id, startId));
		},
		/** One change: `fn(record)` answers the next record, or null to leave it. The record as it then is, or null where nothing was written. */
		async update(id, startId, fn) {
			checkStart(id, startId);
			for (let attempt = 0; attempt < 5; attempt += 1) {
				const text = await readText(id, startId);
				const record = parse(text);
				if (record === null) return null;
				const next = await fn(record);
				if (next === null || next === undefined) return null;
				if ((await write(id, startId, text, next)) === "ok") return next;
			}
			return null;
		},
		/** A dispatcher's starts, the newest first. */
		async recent(id, { limit = STARTS_KEPT } = {}) {
			checkId(id);
			const ids = (await redis.zrevrange(recentKey(id), 0, Math.min(limit, STARTS_KEPT) - 1)).filter((s) => START_ID_RE.test(s));
			if (ids.length === 0) return [];
			return (await redis.mget(...ids.map((s) => recKey(id, s)))).map(parse).filter((r) => r !== null && START_PHASES.includes(r.phase));
		},
		/** The starts not settled yet that nobody wrote since `before`, the oldest first. */
		async open(before = now(), { limit = 100 } = {}) {
			return (await redis.zrangebyscore(openKey, "-inf", before, "LIMIT", 0, limit)).map((m) => ({ id: m.slice(0, m.lastIndexOf(":")), startId: m.slice(m.lastIndexOf(":") + 1) })).filter((m) => DISPATCHER_ID_RE.test(m.id) && START_ID_RE.test(m.startId));
		},
		/** Whether this start has its issue to itself: the first to ask does, for a few minutes. */
		async claim(ref, startId) {
			const key = `${prefix}:start:issue:${sha("issue", ref)}`;
			return (await redis.set(key, startId, "PX", START_CLAIM_MS, "NX")) !== null || (await redis.get(key)) === startId;
		},
		/** One start of an automation is judged and written at a time, for `START_TURN_MS` at most: false while another one is. */
		async turn(id, name, startId) {
			checkStart(id, startId);
			return (await redis.set(turnKey(id, name), startId, "PX", START_TURN_MS, "NX")) !== null;
		},
		async turnOver(id, name, startId) {
			checkStart(id, startId);
			await redis.eval(DEL_IF_SAME, 1, turnKey(id, name), startId);
		},
		/** A record that is gone, or a member nobody can read, leaves the open set. */
		async forget(id, startId) {
			await redis.zrem(openKey, `${id}:${startId}`);
		},
		/** The switch a person set for one automation, `{ by, at, digest }`, or null. */
		async switchOf(id, name) {
			checkId(id);
			const v = parse(await redis.hget(realKey(id), name));
			return typeof v?.digest === "string" ? v : null;
		},
		async switches(id) {
			checkId(id);
			return Object.fromEntries(Object.entries((await redis.hgetall(realKey(id))) ?? {}).map(([name, raw]) => [name, parse(raw)]).filter(([, v]) => typeof v?.digest === "string"));
		},
		async turnOn(id, name, { by, digest }) {
			checkId(id);
			if (typeof name !== "string" || name === "" || name.length > ACTIVE_NAME_MAX || !/^[a-f0-9]{64}$/.test(digest ?? "")) throw new Error("invalid start switch");
			await redis.hset(realKey(id), name, JSON.stringify({ by, at: now(), digest }));
		},
		async turnOff(id, name) {
			checkId(id);
			return Number(await redis.hdel(realKey(id), name)) === 1;
		},
		/** `{ by, role, at }` while every start is stopped, or null. Any value at all is a stop, one that does not parse too. */
		async stopped() {
			const raw = await redis.get(stopKey);
			return raw === null || raw === undefined ? null : { ...(parse(raw) ?? { malformed: true }), seen: sha("stop", String(raw)) };
		},
		/** The first stop stays, with who set it. */
		stop: (by, role) => redis.set(stopKey, JSON.stringify({ by, role, at: now() }), "NX"),
		/** Take back the stop a person saw (`seen`), and no other: false where it is another one now, or none. */
		async resume(seen) {
			const raw = await redis.get(stopKey);
			if (raw === null || sha("stop", String(raw)) !== seen) return false;
			return Number(await redis.eval(DEL_IF_SAME, 1, stopKey, raw)) === 1;
		},
		/** Keep a proposal: `kept`, `known`, `dismissed` or `full`. */
		async propose(id, proposal) {
			checkId(id);
			const at = now();
			const pid = proposalIdOf(id, proposal);
			const verdict = await redis.eval(PROPOSE_SCRIPT, 1, proposeKey(id), pid, JSON.stringify({ ...proposal, v: 1, id: pid, at, state: "waiting" }), String(at), String(PROPOSAL_TTL_MS), String(PROPOSALS_WAITING_MAX), String(PROPOSALS_KEPT_MAX));
			return { verdict, id: pid };
		},
		/** The proposals that wait, the newest first. */
		async proposals(id) {
			checkId(id);
			return Object.values((await redis.hgetall(proposeKey(id))) ?? {}).map(parse).filter((p) => p?.state === "waiting" && Number.isFinite(p.at) && now() - p.at < PROPOSAL_TTL_MS).sort((a, b) => b.at - a.at);
		},
		/** A person's "Not now", kept as long as the proposal would have waited, so the same one does not come back. */
		async dismiss(id, pid, by) {
			checkId(id);
			const raw = await redis.hget(proposeKey(id), pid);
			const p = parse(raw);
			if (p?.state !== "waiting") return false;
			await redis.hset(proposeKey(id), pid, JSON.stringify({ v: 1, id: pid, at: now(), state: "dismissed", by }));
			return true;
		},
	};
}

/**
 * The shadow record of one automation, read from a dispatcher's starts (`recent`, newest first): those that would have started it
 * under what is set now (`digest`), each with a person's word on it. The newest ten count, nine of them right, the one bar of every
 * power that starts in shadow (shadow-bar.mjs).
 */
export function startBar(starts, name, digest) {
	return shadowBar(starts.filter((s) => s.kind === "automation" && s.name === name && s.phase === "would" && s.digest === digest && typeof s.mark?.right === "boolean").map((s) => ({ same: s.mark.right })));
}
