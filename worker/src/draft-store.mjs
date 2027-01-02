/**
 * A store of drafts a person asks for and a model writes, one paid job each: pi's draft of a task (task-draft.mjs, issue #1358) and
 * of a sentence for an automation's instructions (fix-draft.mjs, issue #1314). What a draft holds, what makes two asks the same
 * one and how long it stands are its caller's; that it is kept once, begun once and ended once is this module's, in one place.
 *
 * `isId(id)` the ids it has; `recordOf(text)` a stored record rebuilt from its closed fields, or null; `digestOf(fields)` what makes two
 * asks the same draft; `standsAt(draft, at)` the draft as it stands by the clock, or null for one past its keep; `limits` how long
 * they are kept (`keepMs`), how many (`max`), how long the same ask is one draft (`sameMs`), the most in a day (`day`) and the
 * most that wait or run at once (`inHand`).
 */
import { randomBytes } from "node:crypto";
import { valkeyClock } from "./new-task.mjs";

/** The states a draft can still go on from. */
export const DRAFT_OPEN = Object.freeze(["pending", "running"]);
const iso = (ms) => new Date(ms).toISOString();
export const draftSameKey = (same, key) => `${key}:same:${same}`;
export const draftDayKey = (at, key) => `${key}:day:${new Date(at).toISOString().slice(0, 10)}`;

/**
 * Keep a draft, unless the same ask has one. KEYS: the drafts, the same ask's key, the day's count. ARGV: the id, the record, how
 * long the drafts are kept, the most of them, how long the same ask is one draft, the most a day, the most open at once, the
 * draft the person saw end and asks another of ("" for none). "ok", "full", "day", "busy", "used", or `same:<id>`.
 */
const ADD_SCRIPT = `-- task-draft-add
local held = redis.call('GET', KEYS[2])
if held then
  if held ~= ARGV[8] then return 'same:' .. held end
  local raw = redis.call('HGET', KEYS[1], held)
  if raw then
    local ok, was = pcall(cjson.decode, raw)
    if not ok or was['state'] == 'pending' or was['state'] == 'running' then return 'same:' .. held end
  end
end
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return 'used' end
if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[4]) then return 'full' end
local open = 0
for _, raw in ipairs(redis.call('HVALS', KEYS[1])) do
  local ok, was = pcall(cjson.decode, raw)
  if ok and (was['state'] == 'pending' or was['state'] == 'running') then open = open + 1 end
end
if open >= tonumber(ARGV[7]) then return 'busy' end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[6]) then return 'day' end
redis.call('INCR', KEYS[3])
redis.call('PEXPIRE', KEYS[3], 172800000)
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[5])
return 'ok'`;

/** Change one draft, only while it is as it was read. KEYS: the drafts. ARGV: the id, as read, as changed ("" to drop it), the keep. */
const SWAP_SCRIPT = `-- task-draft-swap
if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`;

const READ_TRIES = 4;
const contended = () => Object.assign(new Error("a draft that changes at every read"), { code: "contended" });

/**
 * The drafts over one Valkey client (`hgetall`, `hget`, `get`, `eval`, `time`). Throws only where Valkey did not answer. Every
 * age is judged by Valkey's own clock, as a new task's is. `versionOf(fields)` is the version a draft of these fields is written at, for a kind whose earlier releases
 * could not read all of them: what they cannot read, their next `add` removes. `goesFirst(draft)` whether one that ended makes room before the others, where the most are kept.
 *   `read(id)`           one draft as it stands now, or null
 *   `sameAs(fields)`     the id of the draft this same ask has, or null
 *   `add(fields, { again })`  `{ outcome: "added", draft }`, `{ outcome: "same", id }`, or `{ outcome: "full" | "busy" | "day" }`
 *   `waiting()`          the drafts nobody began, each as it is stored
 *   `all()`              every draft as it stands now, the newest first; nothing is written
 *   `claim(id, host)`    the one step that lets a host put a folder's draft in line: true for the one host that has it, as often as it asks
 *   `begin(id, host)`    the one step that lets it be bought: the draft, now `running`, or null where it is not `pending` any more
 *   `end(id, next)`      write its end; true where this write is the one that ended it. A late end of one called `lost` counts, and
 *                        one that never began cost nothing, whatever ended it
 *   `stop(id)`           a person's stop: "stopped" (it never begins), "running" (its run has to be stopped), or null
 *   `running(id, step)`  the same of one that runs
 *   `note(id, step)`     write what became of one that ended: `step(draft)` the next record, or undefined to leave it. Answers the record as written, or null
 */
export function makeDraftStore({ redis, now = valkeyClock(redis), newId = () => randomBytes(8).toString("hex"), key, isId, recordOf, digestOf, versionOf = () => 1, standsAt, limits, goesFirst = () => false }) {
	const swap = async ({ id, raw }, next) => Number(await redis.eval(SWAP_SCRIPT, 1, key, id, raw, next === null ? "" : JSON.stringify(next), String(limits.keepMs))) === 1;
	const rowOf = async (id) => {
		const raw = isId(id) ? await redis.hget(key, id) : null;
		const draft = typeof raw === "string" ? recordOf(raw) : null;
		return draft === null ? null : { id, raw, draft };
	};
	/** Change a draft by `step(draft, at)`: the next record, or undefined to leave it. Answers the record as written, or null. */
	async function change(id, step) {
		for (let tries = 0; tries < READ_TRIES; tries += 1) {
			const row = await rowOf(id);
			if (row === null) return null;
			const at = await now();
			const next = step(row.draft, at);
			if (next === undefined) return null;
			if (await swap(row, next)) return next;
		}
		throw contended();
	}
	/** Every one past its time is written as it stands, and room is made: the oldest that ended go first. */
	async function tidy() {
		const at = await now();
		const rows = Object.entries((await redis.hgetall(key)) ?? {}).map(([id, raw]) => ({ id, raw, draft: recordOf(raw) }));
		const kept = [];
		for (const row of rows) {
			const next = row.draft === null ? null : standsAt(row.draft, at);
			if (next !== row.draft || row.draft === null) await swap(row, next);
			else kept.push(row);
		}
		const ended = kept.filter((row) => !DRAFT_OPEN.includes(row.draft.state)).sort((a, b) => Number(goesFirst(b.draft)) - Number(goesFirst(a.draft)) || Date.parse(a.draft.at) - Date.parse(b.draft.at));
		for (const row of ended.slice(0, Math.max(0, kept.length - limits.max + 1))) await swap(row, null);
	}
	return {
		key,
		now: async () => now(),
		tidy,
		async read(id) {
			for (let tries = 0; tries < READ_TRIES; tries += 1) {
				const row = await rowOf(id);
				if (row === null) return null;
				const stands = standsAt(row.draft, await now());
				// An end that only the clock gives it is written before it is said, as a new task's is.
				if (stands === row.draft || (await swap(row, stands))) return stands;
			}
			throw contended();
		},
		async sameAs(fields) {
			return (await redis.get(draftSameKey(digestOf(fields), key))) ?? null;
		},
		async add(fields, { again = null } = {}) {
			await tidy();
			const at = await now();
			const draft = { v: versionOf(fields), id: newId(), ...fields, same: digestOf(fields), at: iso(at), state: "pending" };
			const text = JSON.stringify(draft);
			if (recordOf(text) === null) throw Object.assign(new Error("a draft that does not read back"), { code: "invalid" });
			const said = String(await redis.eval(ADD_SCRIPT, 3, key, draftSameKey(draft.same, key), draftDayKey(at, key), draft.id, text, String(limits.keepMs), String(limits.max), String(limits.sameMs), String(limits.day), String(limits.inHand), isId(again) ? again : ""));
			if (said === "ok") return { outcome: "added", draft };
			if (said.startsWith("same:")) return { outcome: "same", id: said.slice(5) };
			if (["full", "busy", "day"].includes(said)) return { outcome: said };
			throw Object.assign(new Error("a draft that could not be kept"), { code: "used" });
		},
		async all() {
			const rows = Object.values((await redis.hgetall(key)) ?? {}).map(recordOf).filter((d) => d !== null);
			if (rows.length === 0) return [];
			const at = await now();
			return rows.map((d) => standsAt(d, at)).filter((d) => d !== null).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
		},
		async waiting() {
			const rows = Object.values((await redis.hgetall(key)) ?? {}).map(recordOf).filter((d) => d !== null && d.state === "pending");
			if (rows.length === 0) return [];
			const at = await now();
			return rows.filter((d) => standsAt(d, at) === d).map((d) => ({ ...d, waited: at - Date.parse(d.at) }));
		},
		async claim(id, host) {
			const row = await rowOf(id);
			if (row?.draft.host === host && row.draft.state === "pending") return true;
			return (await change(id, (d, at) => (d.state === "pending" && d.host === undefined && standsAt(d, at) === d ? { ...d, host } : undefined))) !== null;
		},
		async begin(id, host) {
			return change(id, (d, at) => (d.state === "pending" && standsAt(d, at) === d ? { ...d, state: "running", startedAt: iso(at), host } : undefined));
		},
		async end(id, next) {
			const open = next.state === "drafted" ? [...DRAFT_OPEN, "lost"] : DRAFT_OPEN;
			return (await change(id, (d, at) => (open.includes(d.state) ? { ...d, ...(d.state === "pending" && { costMicros: 0 }), ...next, endedAt: iso(at) } : undefined))) !== null;
		},
		async note(id, step) {
			return change(id, (d) => (DRAFT_OPEN.includes(d.state) ? undefined : step(d)));
		},
		async running(id, step) {
			return change(id, (d) => (d.state === "running" ? step(d) : undefined));
		},
		async stop(id) {
			const ended = await change(id, (d, at) => (d.state === "pending" ? { ...d, state: "stopped", endedAt: iso(at) } : undefined));
			if (ended !== null) return "stopped";
			return (await rowOf(id))?.draft.state === "running" ? "running" : null;
		},
	};
}
