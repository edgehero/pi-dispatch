/**
 * Where the sets of a project are kept (issue #1319, `INT-WORK-SET-STATE`): one Valkey hash a project, a field a set, each change a compare
 * and set of that set's whole record. References, run ids, pull request numbers, times and closed words; no text of an issue.
 */
import { isProjectId } from "./project-id.mjs";
import { SET_V, partOf, setRecordOf } from "./work-sets.mjs";

export const WORK_SET_PREFIX = "workset:";
export const workSetKey = (project) => `${WORK_SET_PREFIX}${project}`;
/** As long as the merge gate keeps a decision; and the most sets one project keeps, the one that changed longest ago going first. */
export const WORK_SET_KEPT_MS = 35 * 24 * 3_600_000;
export const WORK_SETS_MAX = 100;
const TRIES = 8;

/** A value this release cannot read, a newer one's or a damaged one: it may say that its set stopped, so nobody takes it for no set, and nobody writes over it. */
const unreadable = (raw) => raw !== null && raw !== undefined && setRecordOf(raw) === null;
const mentions = (raw, ref) => raw.toLowerCase().includes(JSON.stringify(ref).toLowerCase());
function timeOf(raw, now) {
	try { const at = JSON.parse(raw)?.at; return Number.isSafeInteger(at) ? at : now; } catch { return now; }
}

const SWAP = `-- work-set-swap
local held = redis.call('HGET', KEYS[1], ARGV[1])
if (held or '') ~= ARGV[2] then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`;
const DROP = `-- work-set-drop
if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then return redis.call('HDEL', KEYS[1], ARGV[1]) end
return 0`;

/** Every set the project keeps, the one that changed last first. */
export async function readWorkSets(redis, project, { now = Date.now() } = {}) {
	if (!isProjectId(project)) return [];
	return Object.values((await redis.hgetall(workSetKey(project))) ?? {}).map(setRecordOf).filter((r) => r !== null && now - r.at <= WORK_SET_KEPT_MS).sort((a, b) => b.at - a.at);
}

export function makeWorkSetStore({ redis, now = Date.now }) {
	const key = (project) => { if (!isProjectId(project)) throw new TypeError("no project"); return workSetKey(project); };
	async function tidy(project, keep) {
		const rows = Object.entries((await redis.hgetall(key(project))) ?? {}).map(([id, raw]) => ({ id, raw, at: timeOf(raw, now()) })).sort((a, b) => b.at - a.at);
		for (const [i, row] of rows.entries()) if (row.id !== keep && (i >= WORK_SETS_MAX || now() - row.at > WORK_SET_KEPT_MS)) await redis.eval(DROP, 1, key(project), row.id, row.raw);
	}
	return {
		read: async (project, id) => setRecordOf(await redis.hget(key(project), id)),
		/**
		 * The set that holds `ref`, or null. One that is under way before one that is over, then the one that changed last. `{ unreadable: true, id }`
		 * where a value that names the part cannot be read.
		 */
		async ofPart(project, ref) {
			const closed = Object.entries((await redis.hgetall(key(project))) ?? {}).find(([, raw]) => unreadable(raw) && now() - timeOf(raw, now()) <= WORK_SET_KEPT_MS && mentions(raw, ref));
			if (closed !== undefined) return { unreadable: true, id: closed[0] };
			const held = (await readWorkSets(redis, project, { now: now() })).filter((r) => partOf(r, ref) !== null);
			return held.find((r) => r.state !== "merged") ?? held[0] ?? null;
		},
		/** `change(record or null)` answers the next record, or the same or null to leave it. The record as it stands after. A Valkey error throws. */
		async update(project, id, change) {
			for (let tries = 0; tries < TRIES; tries++) {
				const raw = await redis.hget(key(project), id);
				if (unreadable(raw)) throw Object.assign(new Error("the set's record cannot be read by this release"), { code: "set-unreadable" });
				const before = setRecordOf(raw);
				const after = change(before);
				if (after === null || after === undefined || after === before) return before;
				const next = { ...after, v: SET_V, id, at: now() };
				if (Number(await redis.eval(SWAP, 1, key(project), id, raw ?? "", JSON.stringify(next), String(WORK_SET_KEPT_MS))) === 1) {
					if (raw === null || raw === undefined) await tidy(project, id);
					return next;
				}
			}
			throw new Error("the set changed at every try");
		},
	};
}
