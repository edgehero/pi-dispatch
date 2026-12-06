/**
 * Where a project's roadmap lives (issue #1254, `INT-ROADMAP-STATE`): pi-dispatch's own store is the roadmap's truth (the
 * owner's decision, 6 Dec); the pinned forge issue the flow writes is a mirror of it.
 *
 * Keys, per project id `<p>`:
 *   - `roadmap:<p>`          the roadmap, JSON `{ id, roadmap, at, writer }`;
 *   - `roadmap:<p>:id`       its id alone, what a write compares and sets in one script;
 *   - `roadmap:<p>:proposal` the last plan not applied whole (advise mode's update, or keep mode's requests), JSON
 *                            `{ basis, roadmap, changes, requests, at, jobId }`, until a person applies or replaces it;
 *   - `roadmap:<p>:pins`     a hash of reference to lane: what a person pinned, which no plan moves;
 *   - `roadmap:<p>:last`     the last update's outcome, JSON `{ at, outcome, reason, jobId }` (for the snapshot and the
 *                            too-soon rule);
 *   - `roadmap:<p>:log`      the newest `ROADMAP_LOG_MAX` updates, JSON rows with no reason text;
 *   - `roadmap-lock:<p>`     one write at a time (SET NX PX), released only while it is still the writer's. Outside the
 *                            `roadmap:` prefix: a project id holds no colon, so no project's keys can be another's, and
 *                            `roadmap:lock:id` would be project `lock`'s id key.
 * And the audit file, `PI_LOGS_DIR/roadmaps/YYYY-MM.jsonl`, written BEFORE the store changes: a write whose row cannot be
 * appended does not apply, as an allocation's (`makeAllocationAudit`).
 *
 * A write compares the id it read with the one stored, in one Lua script with the write itself: a roadmap that moved
 * since its writer read it is not overwritten (`stale`). Never stores issue text: a roadmap holds references, the flow's
 * one-line whys and its forecasts.
 */
import { randomUUID } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { roadmapId } from "./roadmap-plan.mjs";

/** The updates `roadmap:<p>:log` keeps. */
export const ROADMAP_LOG_MAX = 50;
/** How long one write may hold the lock. */
export const ROADMAP_LOCK_MS = 10_000;

export const roadmapKeys = (p) => ({ roadmap: `roadmap:${p}`, id: `roadmap:${p}:id`, proposal: `roadmap:${p}:proposal`, pins: `roadmap:${p}:pins`, last: `roadmap:${p}:last`, log: `roadmap:${p}:log`, lock: `roadmap-lock:${p}` });

/** KEYS: id, roadmap, log. ARGV: expected id ("" for none), new id, roadmap JSON, log row, log max. */
const CAS_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if (current or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3])
redis.call('LPUSH', KEYS[3], ARGV[4])
redis.call('LTRIM', KEYS[3], 0, tonumber(ARGV[5]) - 1)
return 1`;

const RELEASE_IF_MINE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

/** The audit file writer (`roadmaps/YYYY-MM.jsonl`): `append` throws on a failure, so an unrecorded write never applies. */
export function makeRoadmapAudit({ logsDir, fs = nodeFs }) {
	const dir = join(logsDir, "roadmaps");
	return {
		dir,
		append(row) {
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			fs.appendFileSync(join(dir, `${String(row.at).slice(0, 7)}.jsonl`), `${JSON.stringify(row)}\n`, { flag: "a", mode: 0o600 });
		},
	};
}

const parse = (text) => {
	if (typeof text !== "string" || text === "") return null;
	try {
		return JSON.parse(text);
	} catch {
		return { corrupt: true };
	}
};

/**
 * The store over one Valkey client (`get`, `set`, `eval`, `hgetall`, `hset`, `hdel`, `lrange`, `del`). `audit` is
 * `makeRoadmapAudit`'s; `host` names this worker in a lock's value. Every read answers null for nothing stored and
 * `{ corrupt: true }` for a value that does not decode; a write throws only on infrastructure.
 */
export function makeRoadmapStore({ redis, audit, host = "worker", token = randomUUID, lockMs = ROADMAP_LOCK_MS, log = () => {} }) {
	async function takeLock(p) {
		const mine = `${host}#${token()}`;
		const got = await redis.set(roadmapKeys(p).lock, mine, "PX", lockMs, "NX");
		return got === null || got === undefined ? null : mine;
	}
	async function releaseLock(p, mine) {
		try {
			await redis.eval(RELEASE_IF_MINE, 1, roadmapKeys(p).lock, mine);
		} catch (error) {
			log("roadmap_lock_release_failed", { code: typeof error?.code === "string" ? error.code : "error" });
		}
	}
	return {
		/** `{ id, roadmap, at, writer }`, null, or `{ corrupt: true }`. */
		async current(p) {
			return parse(await redis.get(roadmapKeys(p).roadmap));
		},
		async proposal(p) {
			return parse(await redis.get(roadmapKeys(p).proposal));
		},
		async last(p) {
			return parse(await redis.get(roadmapKeys(p).last));
		},
		/** `{ ref: lane }`. */
		async pins(p) {
			return (await redis.hgetall(roadmapKeys(p).pins)) ?? {};
		},
		async log(p, count = ROADMAP_LOG_MAX) {
			return ((await redis.lrange(roadmapKeys(p).log, 0, count - 1)) ?? []).map(parse).filter((row) => row && !row.corrupt);
		},
		/**
		 * Write `roadmap` for project `p` over the one whose id was `expectedId` (null for none): `{ outcome: "applied", id }`,
		 * `{ outcome: "stale" }` (the stored id moved), or `{ outcome: "busy" }` (another write holds the lock). `row` is the
		 * update's log row (its outcome, its changes counted, its writer), appended to the audit file first.
		 */
		async write(p, { roadmap, expectedId, writer, row, now }) {
			const mine = await takeLock(p);
			if (mine === null) return { outcome: "busy" };
			try {
				const id = roadmapId(roadmap);
				const at = new Date(now).toISOString();
				const full = { at, project: p, id, from: expectedId ?? null, writer, ...row };
				audit.append(full);
				const won = Number(await redis.eval(CAS_SCRIPT, 3, roadmapKeys(p).id, roadmapKeys(p).roadmap, roadmapKeys(p).log, expectedId ?? "", id, JSON.stringify({ id, roadmap, at, writer }), JSON.stringify(full), String(ROADMAP_LOG_MAX))) === 1;
				if (won) return { outcome: "applied", id };
				// The row above said what was about to apply; this one says it did not, as an allocation's `apply-failed`.
				try {
					audit.append({ at, project: p, id, from: expectedId ?? null, writer, outcome: "apply-failed", reason: "stale" });
				} catch (error) {
					log("roadmap_audit_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
				}
				return { outcome: "stale" };
			} finally {
				await releaseLock(p, mine);
			}
		},
		async setProposal(p, proposal) {
			await redis.set(roadmapKeys(p).proposal, JSON.stringify(proposal));
		},
		async clearProposal(p) {
			await redis.del(roadmapKeys(p).proposal);
		},
		async setLast(p, last) {
			await redis.set(roadmapKeys(p).last, JSON.stringify(last));
		},
		async pin(p, ref, lane) {
			await redis.hset(roadmapKeys(p).pins, ref, lane);
		},
		async unpin(p, ref) {
			await redis.hdel(roadmapKeys(p).pins, ref);
		},
	};
}
