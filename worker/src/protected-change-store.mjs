/**
 * What a person approved for protected files and what became of it on the branch (issue #1571, `INT-PROTECTED-CHANGE-STATE`), one list
 * per branch of a repository. The approval's own record ends with the run that goes on (approval-state.mjs); this outlives it,
 * for a take back until the merge, for the merge gate and for the follow-ups, which ask whose a commit is.
 *
 *   run:protected:branch:<sha256 of forge, repository and branch>   `{ v: 1, changes: [...] }`, the newest last
 *   run:protected:pr:<sha256 of forge, repository and number>      the branch that pull request is on, for whoever knows its number alone
 *   run:protected:tries:<the same digest>                           how many patches in a row went back to pi
 *   run:protected:lease:<the same digest>                           who writes to that branch now, for `PROTECTED_LEASE_MS` at a time
 *   run:protected:open                                              the branches with a push nobody saw the end of, by when to look at them again
 *
 * A change: `{ requestId, runId, pr, parent, commit, digest, at, by, state, files: [{ path, before, after }], added, removed, went?, back?, undo?, last? }`, `state` one of
 * `applying` (recorded before the push), `applied`, `undoing`, `taken-back`, `went` when pi went on after it, `back` when a person first asked for it to go back, `undo` `{ by, at, commit, parent }`. Blob ids, paths and
 * names, never a line of a file.
 *
 * ONE WRITER A BRANCH. A push and the lines that say who approved it belong together, so whoever does them holds the branch's lease, and a write that names a
 * lease that is no longer its own is refused. Whoever holds none leaves the branch alone and comes back.
 *
 * A PUSH NOBODY SAW THE END OF STAYS WRITTEN DOWN. Its branch is in `open` until somebody read what stands there (`isOpen`).
 *
 * IT FAILS CLOSED. Every reader that lets something through on it asks for the exact blob and mode; a record that is lost, too old or
 * not readable lets nothing through, and the pull request goes to a person as it did before.
 */
import { createHash, randomUUID } from "node:crypto";
import { issueBranch } from "./branch.mjs";

export const PROTECTED_PREFIX = "run:protected:";
export const PROTECTED_KEPT_MS = 180 * 86_400_000;
export const PROTECTED_CHANGES_MAX = 20;
/** How long a take back whose push keeps failing stays under way before its page offers it again: longer than its job's own tries (queue.mjs). */
export const TAKE_BACK_TRY_MS = 6 * 60_000;
/** How many patches in a row go back to pi before the run ends in words instead. */
export const PROTECTED_TRIES_MAX = 3;
const TRIES_KEPT_MS = 86_400_000;
/** How long a lease stands without a sign of whoever holds it: past that a worker that died has left the branch to the next one. */
export const PROTECTED_LEASE_MS = 120_000;
export const PROTECTED_OPEN_KEY = `${PROTECTED_PREFIX}open`;
/** How soon a branch is looked at again, and how many are taken at a time. */
export const PROTECTED_LOOK_MS = 60_000;
const LOOKS_MAX = 20;
const STATES = Object.freeze(["applying", "applied", "undoing", "taken-back"]);
const SHA = /^[0-9a-f]{40}$/;

const digest = (kind, repo, branch) => createHash("sha256").update(JSON.stringify([kind, String(repo).toLowerCase(), branch])).digest("hex");
export const protectedBranchKey = ({ kind, repo, branch }) => `${PROTECTED_PREFIX}branch:${digest(kind, repo, branch)}`;
const triesKey = ({ kind, repo, branch }) => `${PROTECTED_PREFIX}tries:${digest(kind, repo, branch)}`;
/** A pull request's number to the branch its changes are kept under. */
export const protectedPullKey = ({ kind, repo, pr }) => `${PROTECTED_PREFIX}pr:${digest(kind, repo, pr)}`;

const leaseKey = ({ kind, repo, branch }) => `${PROTECTED_PREFIX}lease:${digest(kind, repo, branch)}`;
/** Whether a change has a push whose end nobody read: its own, or its take back's. */
export const isOpen = (c) => c.state === "applying" || c.state === "undoing" || (c.state === "applied" && c.undo?.commit !== undefined);

const PUT = `-- protected-change-put
if ARGV[8] ~= '' and redis.call('GET', KEYS[3]) ~= ARGV[8] then return -1 end
local now = redis.call('GET', KEYS[1]) or ''
if now ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
if KEYS[4] then redis.call('SET', KEYS[4], ARGV[4], 'PX', ARGV[3]) end
if ARGV[6] == '1' then redis.call('ZADD', KEYS[2], 'NX', ARGV[7], ARGV[5]) else redis.call('ZREM', KEYS[2], ARGV[5]) end
return 1`;
const KEEP = `-- protected-lease-keep
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return 0`;
const DROP = `-- protected-lease-drop
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;
const TAKE = `-- protected-open-take
local out = {}
for _, m in ipairs(redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, ARGV[4])) do
 local ok, at = pcall(cjson.decode, m)
 if not ok or type(at) ~= 'table' then redis.call('ZREM', KEYS[1], m)
 elseif ARGV[3]:find('|' .. tostring(at[1]) .. '|', 1, true) then redis.call('ZADD', KEYS[1], ARGV[2], m); out[#out + 1] = m end
end
return out`;
const TRIED = `-- protected-change-tried
local n = redis.call('INCR', KEYS[1])
redis.call('PEXPIRE', KEYS[1], ARGV[1])
return n`;

const side = (s) => s === null || (typeof s === "object" && SHA.test(s?.blob ?? "") && /^100(?:644|755)$/.test(s?.mode ?? ""));
const good = (c) => c !== null && typeof c === "object" && typeof c.requestId === "string" && Number.isSafeInteger(c.pr) && SHA.test(c.parent ?? "") && SHA.test(c.commit ?? "") && STATES.includes(c.state) && typeof c.by === "string" && Number.isSafeInteger(c.at)
	&& Array.isArray(c.files) && c.files.length > 0 && c.files.every((f) => typeof f?.path === "string" && side(f.before) && side(f.after));

/** The changes in a stored list, the newest last; [] for none and for one this build cannot read. */
export function changesIn(raw) {
	try {
		const doc = raw === null || raw === "" ? null : JSON.parse(raw);
		return doc?.v === 1 && Array.isArray(doc.changes) ? doc.changes.filter(good) : [];
	} catch { return []; }
}

export function makeProtectedChangeStore({ redis, openKey = PROTECTED_OPEN_KEY, now = () => Date.now(), leaseMs = PROTECTED_LEASE_MS }) {
	const member = ({ kind, repo, branch }) => JSON.stringify([kind, repo, branch]);
	return {
		/**
		 * The branch for one writer: `{ token, release() }`, or null while somebody else has it. It is kept up while its holder lives, and runs out `leaseMs`
		 * after a holder that died.
		 */
		async hold(at) {
			const key = leaseKey(at);
			const token = randomUUID();
			if ((await redis.set(key, token, "PX", leaseMs, "NX")) !== "OK") return null;
			const beat = setInterval(() => { Promise.resolve(redis.eval(KEEP, 1, key, token, leaseMs)).catch(() => {}); }, Math.max(1, Math.floor(leaseMs / 4)));
			beat.unref?.();
			return { token, release: async () => { clearInterval(beat); await Promise.resolve(redis.eval(DROP, 1, key, token)).catch(() => {}); } };
		},
		/** The branches to look at now, of these forges, each taken for `PROTECTED_LOOK_MS`: `[{ kind, repo, branch }]`. A Valkey error throws. */
		async toLookAt(kinds) {
			const taken = await redis.eval(TAKE, 1, openKey, now(), now() + PROTECTED_LOOK_MS, `|${kinds.join("|")}|`, LOOKS_MAX);
			return taken.map((m) => { const [kind, repo, branch] = JSON.parse(m); return { kind, repo, branch }; });
		},
		async anyOpen() { return Number(await redis.zcard(openKey)) > 0; },
		/** Look at a branch again at `when`, or never for null. */
		async lookAgain(at, when) { await (when === null ? redis.zrem(openKey, member(at)) : redis.zadd(openKey, "XX", when, member(at))); },
		/** A Valkey error throws: the caller retries or fails closed. */
		async list(at) { return changesIn(await redis.get(protectedBranchKey(at))); },
		/** Every change on a forge item, an issue by the branch its jobs push and a pull request by its number: `[{ branch, ...change }]`. A Valkey error throws. */
		async on({ kind, repo, number }) {
			const pushed = await redis.get(protectedPullKey({ kind, repo, pr: number }));
			const branches = [...new Set([issueBranch(number), ...(typeof pushed === "string" ? [pushed] : [])])];
			return (await Promise.all(branches.map(async (branch) => changesIn(await redis.get(protectedBranchKey({ kind, repo, branch }))).map((c) => ({ branch, ...c }))))).flat();
		},
		/**
		 * `edit(changes)` answers the new list or null for nothing to write, on what is stored in the moment it is written. True once written. With `held`, a
		 * lease of `hold`, it throws where that is not the branch's any more.
		 */
		async edit(at, edit, held = null) {
			for (let tries = 0; tries < 5; tries += 1) {
				const raw = (await redis.get(protectedBranchKey(at))) ?? "";
				const next = edit(structuredClone(changesIn(raw)));
				if (next === null) return false;
				if (!next.every(good)) throw new TypeError("a protected change out of range");
				const keys = [protectedBranchKey(at), openKey, leaseKey(at), ...next.slice(-1).map((c) => protectedPullKey({ ...at, pr: c.pr }))];
				const kept = next.slice(-PROTECTED_CHANGES_MAX);
				const put = await redis.eval(PUT, keys.length, ...keys, raw, JSON.stringify({ v: 1, changes: kept }), PROTECTED_KEPT_MS, at.branch, member(at), kept.some(isOpen) ? "1" : "0", now() + PROTECTED_LOOK_MS, held?.token ?? "");
				if (put === 1) return true;
				if (put === -1) throw new Error("another worker writes to the branch now");
			}
			throw new Error("the protected changes of the branch kept moving");
		},
		async tried(at) { return Number(await redis.eval(TRIED, 1, triesKey(at), TRIES_KEPT_MS)); },
		async triesOver(at) { await redis.del(triesKey(at)); },
	};
}

/** Whether `commit` is one the worker itself put on the branch, for a person: an approved change or its take back. */
export const isOwnCommit = (changes, commit) => SHA.test(commit ?? "") && changes.some((c) => c.commit === commit || c.undo?.commit === commit);

/**
 * Whether a person asked for this change to go back and it has not: asked, under way, refused by the forge or given up. Their no stands until the change is off
 * the branch, whatever became of the push, so nothing merges on their earlier yes. `dropped` alone is no word of theirs: a later push took the change away.
 */
export const backAskedFor = (c) => c.state === "undoing" || (c.state === "applied" && (c.back !== undefined || c.undo !== undefined || (c.last !== undefined && c.last.word !== "dropped")));

const key = (s) => (s === null ? "none" : `${s.mode} ${s.blob}`);
/**
 * Whether a person saw everything the pull request `pr` does to one file (issue #1571): `(path, was, now)`, the file at the merge base and at
 * the head as `{ blob, mode }` or null. What stands at the head must be exactly what was approved, and what it was approved ON must be the base's file, or
 * itself something a person approved, and so on down. So lines that reached the branch some other way are seen by nobody here, and a
 * change that was taken back counts for nothing, and neither does one a person wants taken back (`backAskedFor`).
 */
export function seenByAPerson(changes, pr) {
	const applied = changes.filter((c) => c.pr === pr && c.state === "applied" && !backAskedFor(c));
	return (path, was, now) => {
		if (was === undefined || now === undefined) return false;
		let at = key(now);
		for (const c of [...applied].reverse()) {
			const f = c.files.find((x) => x.path === path);
			if (f === undefined || key(f.after) !== at) continue;
			at = key(f.before);
			if (at === key(was)) return true;
		}
		return false;
	};
}
