/**
 * Where the state of main is kept (issue #1581, `REQ-MAIN-AFTER-MERGE`): one Valkey key an After a merge automation, by its id, and beside
 * it the merges that wait for main, oldest first. Every change is a compare and set of the whole state, so two workers never write over
 * each other; the look itself is one worker's at a time (`lock`).
 */
import { randomBytes } from "node:crypto";
import { MAIN_STATE_V, MAIN_WORDS } from "./main-check.mjs";
import { CRON_FORGE_ID_RE } from "./triggers.mjs";

export const MAIN_PREFIX = "main:";
export const mainStateKey = (id) => `${MAIN_PREFIX}check:${id}`;
export const mainHeldKey = (id) => `${MAIN_PREFIX}held:${id}`;
export const mainLockKey = (id) => `${MAIN_PREFIX}lock:${id}`;
/** How long one look may hold an automation; a worker that stopped inside one leaves it to the next after that. */
export const MAIN_LOCK_MS = 5 * 60_000;
const TRIES = 8;

const SWAP = `-- main-check-swap
local held = redis.call('GET', KEYS[1])
if (held or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
return 1`;
const UNLOCK = `-- main-check-unlock
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

/** A stored state, or null for none and for one this release does not read. */
export function mainStateOf(raw) {
	let s;
	try { s = JSON.parse(raw); } catch { return null; }
	const ok = s !== null && typeof s === "object" && s.v === MAIN_STATE_V && CRON_FORGE_ID_RE.test(s.id ?? "") && typeof s.kind === "string" && typeof s.repo === "string" && MAIN_WORDS.includes(s.word) && Array.isArray(s.merges);
	return ok ? s : null;
}

export async function readMainState(redis, id) {
	return CRON_FORGE_ID_RE.test(id ?? "") ? mainStateOf(await redis.get(mainStateKey(id))) : null;
}

export function makeMainStore({ redis }) {
	return {
		read: (id) => readMainState(redis, id),
		/** The same for a page: `{ unread: true }` for one that is there and that this release does not read, which is not none. */
		async shown(id) { const raw = await redis.get(mainStateKey(id)); return raw === null ? null : mainStateOf(raw) ?? { unread: true }; },
		/** `change(state or null)` answers the next state, or the same or null to leave it. The state as it stands after. A Valkey error throws. */
		async update(id, change) {
			for (let tries = 0; tries < TRIES; tries++) {
				const raw = await redis.get(mainStateKey(id));
				const before = mainStateOf(raw);
				const after = change(before);
				if (after === null || after === undefined || after === before) return before;
				if (Number(await redis.eval(SWAP, 1, mainStateKey(id), raw ?? "", JSON.stringify(after))) === 1) return after;
			}
			throw Object.assign(new Error("the state of main changed at every try"), { code: "contended" });
		},
		/** Run `use` while this worker alone looks at `id`; false where another does. */
		async locked(id, use) {
			const token = randomBytes(12).toString("hex");
			if ((await redis.set(mainLockKey(id), token, "PX", MAIN_LOCK_MS, "NX")) !== "OK") return false;
			try { await use(); } finally { await redis.eval(UNLOCK, 1, mainLockKey(id), token).catch(() => {}); }
			return true;
		},
		/** The merges that wait, `[{ runId, since, at, jobId, number }]`, the one that waits longest first. */
		async held(id) {
			const rows = [];
			for (const [runId, raw] of Object.entries(await redis.hgetall(mainHeldKey(id)))) {
				try { const row = JSON.parse(raw); if (Number.isFinite(row?.since) && Number.isFinite(row.at)) rows.push({ runId, ...row }); } catch {}
			}
			return rows.sort((a, b) => a.since - b.since || (a.runId < b.runId ? -1 : 1));
		},
		/** A merge waits: `at` is this look, `jobId` its next one, `number` its pull request. It keeps the place it had. */
		async hold(id, runId, { at, jobId, number = null }) {
			let since = at;
			try { since = JSON.parse(await redis.hget(mainHeldKey(id), runId))?.since ?? at; } catch {}
			await redis.hset(mainHeldKey(id), runId, JSON.stringify({ since, at, jobId, number }));
			return since;
		},
		async letGo(id, runId) {
			return (await redis.hdel(mainHeldKey(id), runId)) === 1;
		},
	};
}
