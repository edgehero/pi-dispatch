/**
 * Named locks (issue #1394, `REQ-NAMED-LOCKS`, `INT-NAMED-LOCK-KEYS`): a trigger names a lock in `run.locks`, and every job
 * of every trigger that names the same lock runs one at a time, whichever repository, item or host it is for.
 *
 * A LEAF beside `fleet-lease.mjs` (it imports only that leaf), so the console reads the same names and keys the worker
 * writes (`@edgehero/pi-dispatch/named-locks`) without pulling the worker's dependencies into its bundle.
 *
 * This part is the names: what a lock may be called, how many a trigger may name, the list a job carries, and the keys a
 * lock lives under. The store (who holds a lock, who waits, and in which order) follows below.
 */
import { randomBytes } from "node:crypto";
import { RELEASE_IF_MINE, hash16, scopeSlotKey } from "./fleet-lease.mjs";

/** A lock's name: 1 to 32 of a to z, 0 to 9 and hyphen (the owner's answer to Q1). */
export const LOCK_NAME_RE = /^[a-z0-9-]{1,32}$/;

/** The most locks one trigger may name, and one job carry. */
export const LOCKS_MAX = 4;

/**
 * The scope prefix a lock's claim is hashed under, `lock:<name>`. Reserved in `scoped-limits.json` (a `lock:` row is
 * refused there), so no limits row can hash onto a lock's claim key.
 */
export const LOCK_SCOPE_PREFIX = "lock:";

/** Whether `value` is a lock list a job may carry: a non-empty array of at most `LOCKS_MAX` distinct valid names. */
export function isLockList(value) {
	return Array.isArray(value) && value.length > 0 && value.length <= LOCKS_MAX && value.every((name) => typeof name === "string" && LOCK_NAME_RE.test(name)) && new Set(value).size === value.length;
}

/** The union of lock lists, deduplicated and sorted: the order every job takes its locks in, so two jobs never each hold one the other waits for. */
export function lockUnion(...lists) {
	return [...new Set(lists.flatMap((list) => (Array.isArray(list) ? list : [])))].sort();
}

/** The hash a lock's keys are built from: `hash16("lock:<name>")`, the scope hash rule every slot key follows. */
export const lockHash = (name) => hash16(`${LOCK_SCOPE_PREFIX}${name}`);

// ── The keys (`INT-NAMED-LOCK-KEYS`) ────────────────────────────────────────────────────────────────────────────────

/**
 * The claim: `slot:s:<lockHash>:0`, the scope slot key of `lock:<name>` with ONE slot. Its value is the holder,
 * `<workerName>#<jobId>/<pickup>`: the fleet lease's `<workerName>#<jobId>` (a worker name holds no `#`), so the boot
 * sweep finds this host's claims by their prefix as it finds every other slot's, and then a token of ONE PICKUP (a job id
 * holds no `/`). Never the job's alone: a second pickup of the same job on the same host (a retry while a container whose
 * stop did not take still runs, a stalled job picked up again) would then read the first pickup's claim as its own, and
 * its deferral or its end would delete a claim a running container still holds.
 */
export const lockClaimKey = (name) => scopeSlotKey(lockHash(name), 0);
/** The waiters: a sorted set of job ids, each scored by when its job was made (Q3; a recovery by its run's, Q4). */
export const lockQueueKey = (name) => `lock:q:${lockHash(name)}`;
/** What each waiter's wait is: `jobId -> "<since>:<seen>"`, when it first met the lock and when it last asked, in epoch ms. */
export const lockFactsKey = (name) => `lock:w:${lockHash(name)}`;

/** A waiter not seen for this long is taken out of the line: its job is gone, cancelled, or held by another gate. */
export const LOCK_PRUNE_MS = 60_000;
/** How long the line and its facts outlive the last waiter that asked; and the bound past which facts are swept. */
export const LOCK_FACTS_KEEP_MS = 7 * 24 * 3600 * 1000;
/** Past this many facts, those of jobs no longer in line are swept (a cancelled waiter's never comes back). */
export const LOCK_FACTS_MAX = 512;
/** `PI_LOCK_WAIT_MAX_MS`'s default (the owner's answer, 10 Dec): two hours, counted from when the job first met the lock. */
export const LOCK_WAIT_MAX_DEFAULT_MS = 2 * 3600 * 1000;
/** The line is read at most this deep per step, so one step stays bounded however many jobs wait. */
export const LOCK_LINE_SCAN_MAX = 256;

/** A job id as a claim names it: `DEFER_ID_RE`'s shape, copied because this leaf imports only its sibling leaf. */
export const LOCK_HOLDER_JOB_RE = /^[A-Za-z0-9._:-]{1,200}$/;
/** A worker's name as a claim names it: `WORKER_NAME_RE`'s shape, copied for the same reason. */
export const LOCK_HOLDER_HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** A pickup's token in a claim's value: lower-case hex, made fresh for every pickup (`makeLockStore`'s `take`). */
export const LOCK_PICKUP_RE = /^[0-9a-f]{1,32}$/;

/**
 * A claim's value read back: `{ host, jobId }`, or null for a value no worker writes (anything can write the store).
 * `<host>#<jobId>/<pickup>` is what a worker writes; the pickup token is nobody's business but the holder's.
 */
export function holderOf(value) {
	if (typeof value !== "string") return null;
	const at = value.indexOf("#");
	if (at <= 0) return null;
	const host = value.slice(0, at);
	const rest = value.slice(at + 1);
	const slash = rest.indexOf("/");
	if (slash < 0 || !LOCK_PICKUP_RE.test(rest.slice(slash + 1))) return null;
	const jobId = rest.slice(0, slash);
	return LOCK_HOLDER_HOST_RE.test(host) && LOCK_HOLDER_JOB_RE.test(jobId) ? { host, jobId } : null;
}

// ── The store ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * ONE STEP for a job that asks for its locks, ALL OF THEM AT ONCE: KEYS = line, facts and claim of each lock, in the
 * job's name order (3 per lock); ARGV = job id, score, now ("" for the server's own clock), holder, claim TTL, prune
 * age, keep age, facts bound, scan bound. For each lock, in order:
 *   1. waiters other than this one not seen for the prune age leave the line (their facts stay, so a waiter a slow host
 *      took late keeps when it first met the lock); past the facts bound, facts of jobs not in line are swept;
 *   2. this waiter is in line at its score, `since` kept or set now, `seen` now, and both keys live the keep age on.
 * Then: when EVERY claim is free and the job heads EVERY line, it takes every claim (`SET ... PX`) and leaves every line;
 * otherwise it takes none, and stays in every line.
 *
 * All or nothing, in one step, because a job that took its locks one by one and gave the first back at a busy second
 * left that first line, and a younger job took the lock in the gap, again and again: a job naming two locks starved
 * behind younger jobs naming one (the review's finding). Staying in every line keeps its place in each, and the globally
 * oldest waiter heads every line it is in, so it always gets its turn once the holders end.
 *
 * `now` is the SERVER's clock (`TIME`), never a worker's: the prune compares one host's `seen` with another's, and a host
 * whose clock ran a minute ahead would prune every waiter from the others and let its younger jobs jump the line. A test
 * passes its own instant instead.
 *
 * Answers `[1, since, holder, 0, "", 0, now]` granted, or `[0, since, held, place, head, blocking, now]`: `since` the
 * earliest the job met any of its locks, and for the first lock in name order that holds it back (`blocking`, from 1),
 * the claim's value (or "") and the job's place in that line (1 is the head) and the head's id.
 */
export const LOCK_TAKE = `
local id = ARGV[1]
local now
if ARGV[3] == "" then
  local t = redis.call("TIME")
  now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
else
  now = tonumber(ARGV[3])
end
local nowS = string.format("%.0f", now)
local prune = tonumber(ARGV[6])
local keep = ARGV[7]
local factsMax = tonumber(ARGV[8])
local scan = tonumber(ARGV[9])
local n = #KEYS / 3
local since = nil
local block, blockHeld, blockPlace, blockHead = 0, "", 0, ""
for i = 1, n do
  local line, facts, claim = KEYS[3 * i - 2], KEYS[3 * i - 1], KEYS[3 * i]
  for _, m in ipairs(redis.call("zrange", line, 0, scan - 1)) do
    if m ~= id then
      local f = redis.call("hget", facts, m)
      local seen = f and tonumber(string.match(f, ":(%d+)$")) or nil
      if (not seen) or seen < now - prune then redis.call("zrem", line, m) end
    end
  end
  if redis.call("hlen", facts) > factsMax then
    for _, k in ipairs(redis.call("hkeys", facts)) do
      if k ~= id and not redis.call("zscore", line, k) then redis.call("hdel", facts, k) end
    end
  end
  local f = redis.call("hget", facts, id)
  local s = f and string.match(f, "^(%d+):") or nowS
  redis.call("hset", facts, id, s .. ":" .. nowS)
  redis.call("zadd", line, ARGV[2], id)
  redis.call("pexpire", line, keep)
  redis.call("pexpire", facts, keep)
  local sn = tonumber(s)
  if since == nil or sn < since then since = sn end
  if block == 0 then
    local held = redis.call("get", claim)
    local head = redis.call("zrange", line, 0, 0)[1] or ""
    if held or head ~= id then
      block, blockHeld, blockPlace, blockHead = i, held or "", redis.call("zrank", line, id) + 1, head
    end
  end
end
local sinceS = string.format("%.0f", since)
if block > 0 then return {0, sinceS, blockHeld, blockPlace, blockHead, block, nowS} end
for i = 1, n do
  redis.call("set", KEYS[3 * i], ARGV[4], "PX", ARGV[5])
  redis.call("zrem", KEYS[3 * i - 2], id)
  redis.call("hdel", KEYS[3 * i - 1], id)
end
return {1, sinceS, ARGV[4], 0, "", 0, nowS}
`;

/** A waiter that ends without its locks leaves every line and its facts: KEYS = line and facts of each lock; ARGV = job id. */
export const LOCK_LEAVE = 'for i = 1, #KEYS, 2 do redis.call("zrem", KEYS[i], ARGV[1]) redis.call("hdel", KEYS[i + 1], ARGV[1]) end return 1';

/** Renew a claim only while it is still this holder's: 1 renewed, -1 another's or gone. KEYS = claim; ARGV = holder, TTL. */
export const LOCK_REFRESH = 'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return -1 end';

/**
 * The lock store a worker takes, renews and gives back named locks through (issue #1394, `INT-NAMED-LOCK-KEYS`).
 *
 * FAILS CLOSED, the owner's answer to Q5 and the one place it differs from the fleet lease (`fleet-lease.mjs`), which
 * grants on a fault because the in-process bound stays underneath it. A lock has no such bound across hosts, and a
 * deploy that starts on a guess is the very overlap the lock exists to stop: a fault or a timeout answers
 * `{ fault: true }`, and the job waits (`lock-busy`, holder not known). A TIMED-OUT step is not a failed one (PR #518's
 * gate): the shared client queues commands, so the step can still land later and grant the claim to a job that already
 * deferred, holding it a whole TTL in every other job's way. So a faulted take queues a compare-and-delete of every claim
 * behind it, on the same connection, which runs after the step whenever that lands. That is safe only because the holder
 * is this pickup's alone (`lockClaimKey`): it can delete no claim another pickup of the same job holds.
 *
 * `now` is null in a worker: the step reads the server's clock (`LOCK_TAKE`). A test passes its own.
 *
 * `ttlMs` is the claim's life, `SCOPE_CLAIM_TTL_MS`: renewed every `CLAIM_REFRESH_MS` while the job runs (index.mjs), so
 * it bounds only how long a claim outlives a worker that died, until that host's boot sweep clears it sooner.
 */
export function makeLockStore({ redis, holderPrefix, ttlMs, now = null, log = () => {}, timeoutMs = 2_000, pruneMs = LOCK_PRUNE_MS, keepMs = LOCK_FACTS_KEEP_MS, pickupToken = () => randomBytes(6).toString("hex") }) {
	const bounded = (p) =>
		new Promise((resolve, reject) => {
			const t = setTimeout(() => reject(new Error("lock store timeout")), timeoutMs);
			Promise.resolve(p).then(
				(v) => (clearTimeout(t), resolve(v)),
				(e) => (clearTimeout(t), reject(e)),
			);
		});
	const handle = (name, holder) => {
		const key = lockClaimKey(name);
		return {
			name,
			key,
			holder,
			// Compare-and-delete, idempotent: a second release, or one after the TTL let another job take it, frees nothing.
			release: async () => {
				try {
					await bounded(redis.eval(RELEASE_IF_MINE, 1, key, holder));
				} catch {
					// The TTL is the backstop: a lost release holds the lock at most one TTL.
				}
			},
			// true renewed, false no longer this holder's (logged loudly: another job may now hold it), null not known.
			refresh: async () => {
				try {
					const renewed = Number(await bounded(redis.eval(LOCK_REFRESH, 1, key, holder, String(ttlMs)))) === 1;
					if (!renewed) log("named_lock_claim_lost", { lock: name, holder });
					return renewed;
				} catch {
					return null;
				}
			},
		};
	};
	return {
		ttlMs,
		/**
		 * Ask for every lock in `names` (the job's union, in name order) for job `jobId` scored `score` (when the job was
		 * made), all or nothing, as ONE PICKUP: the holder is `<worker>#<jobId>/<a token made for this call>`. Answers
		 * `{ granted: true, since, now, holds }`, one hold per name in order, each with `release` and `refresh`;
		 * `{ granted: false, lock, since, now, holder, place, head }` for the first lock that holds the job back, `holder`
		 * the claim's `{ host, jobId }` or null when it is free (an older job is first in line); or `{ fault: true }`.
		 * `since` is the earliest the job met any of its locks and `now` the server's instant, both epoch ms, so a wait is
		 * measured on one clock.
		 */
		async take(names, { jobId, score }) {
			const list = Array.isArray(names) ? names : [names];
			const holder = `${holderPrefix}#${jobId}/${pickupToken()}`;
			const keys = list.flatMap((name) => [lockQueueKey(name), lockFactsKey(name), lockClaimKey(name)]);
			const at = now === null ? "" : String(Math.trunc(now()));
			let reply;
			try {
				reply = await bounded(redis.eval(LOCK_TAKE, keys.length, ...keys, jobId, String(Math.max(0, Math.trunc(Number(score) || 0))), at, holder, String(ttlMs), String(pruneMs), String(keepMs), String(LOCK_FACTS_MAX), String(LOCK_LINE_SCAN_MAX)));
			} catch (err) {
				log("named_lock_unavailable", { locks: list, reason: String(err?.message ?? err).slice(0, 200) });
				Promise.resolve()
					.then(() => Promise.all(list.map((name) => redis.eval(RELEASE_IF_MINE, 1, lockClaimKey(name), holder).catch(() => {}))))
					.catch(() => {});
				return { fault: true };
			}
			if (!Array.isArray(reply) || reply.length < 7) return { fault: true };
			const ms = (value) => {
				const n = Number(value);
				return Number.isSafeInteger(n) && n >= 0 ? n : null;
			};
			const since = ms(reply[1]);
			const serverNow = ms(reply[6]);
			if (Number(reply[0]) === 1) return { granted: true, since, now: serverNow, holds: list.map((name) => handle(name, holder)) };
			const blocking = Number(reply[5]);
			const place = Number(reply[3]);
			return {
				granted: false,
				lock: Number.isSafeInteger(blocking) && blocking >= 1 && blocking <= list.length ? list[blocking - 1] : list[0],
				since,
				now: serverNow,
				holder: holderOf(reply[2]),
				place: Number.isSafeInteger(place) && place >= 1 ? place : null,
				head: typeof reply[4] === "string" && LOCK_HOLDER_JOB_RE.test(reply[4]) ? reply[4] : null,
			};
		},
		/** A waiter that ends without its locks leaves every line. Best effort: the prune takes it within a minute anyway. */
		async leave(names, jobId) {
			const list = Array.isArray(names) ? names : [names];
			try {
				await bounded(redis.eval(LOCK_LEAVE, list.length * 2, ...list.flatMap((name) => [lockQueueKey(name), lockFactsKey(name)]), jobId));
			} catch {}
		},
	};
}

/**
 * The claims of jobs whose container's stop did not take (issue #1394, "must also hold"): such a container may still
 * run, so its job keeps every lock it held, renewed every `refreshMs`, until the runtime confirms the container is gone
 * (`containerGone`, the host budget's own question, `{ force: true }` for a killed client's). Released then, never by
 * age. In process: after a restart the boot reaper has killed the container and the sweep deletes the claim.
 */
export function makeLockKeeper({ containerGone = async () => null, refreshMs, now = () => Date.now(), log = () => {} }) {
	// holder -> { jobId, holds, name, venue, killedClient, since, refreshedAt }: by the PICKUP's holder, never the job id, so
	// a second pickup of the same job kept here too never replaces the first's entry and leaves its claims unrenewed.
	const kept = new Map();
	let ticking = false;
	return {
		keep(jobId, holds, { name = null, venue = null, killedClient = false } = {}) {
			if (!Array.isArray(holds) || holds.length === 0) return;
			kept.set(holds[0]?.holder ?? jobId, { jobId, holds: [...holds], name, venue, killedClient: killedClient === true, since: now(), refreshedAt: now() });
			log("named_lock_kept", { jobId, locks: holds.map((h) => h.name) });
		},
		/** The jobs kept, `[{ jobId, locks, since }]`, for doctor and the console. */
		list: () => [...kept.values()].map((e) => ({ jobId: e.jobId, locks: e.holds.map((h) => h.name), since: e.since })),
		/** One pass: renew what is due, and give back the locks of every container the runtime says is gone. */
		async tick() {
			if (ticking) return;
			ticking = true;
			try {
				for (const [key, entry] of [...kept]) {
					if (now() - entry.refreshedAt >= refreshMs) {
						entry.refreshedAt = now();
						await Promise.all(entry.holds.map((h) => Promise.resolve(h.refresh?.()).catch(() => null)));
					}
					let gone = null;
					try {
						gone = entry.name === null ? null : await containerGone(entry.name, entry.venue, entry.killedClient ? { force: true } : {});
					} catch {
						gone = null;
					}
					if (gone !== true || kept.get(key) !== entry) continue;
					kept.delete(key);
					await Promise.all(entry.holds.map((h) => Promise.resolve(h.release?.()).catch(() => {})));
					log("named_lock_orphan_released", { jobId: entry.jobId, locks: entry.holds.map((h) => h.name), heldForMs: now() - entry.since });
				}
			} finally {
				ticking = false;
			}
		},
	};
}

/** The boot sweep's rows for `makeClaimSweeper` (`fleet-lease.mjs`, keyed by `scopeSlotKey`): one slot per lock name. */
export const lockClaimRows = (names) => [...new Set(names)].filter((n) => typeof n === "string" && LOCK_NAME_RE.test(n)).map((name) => ({ hash: lockHash(name), count: 1 }));
