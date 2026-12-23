/**
 * What a person approved for protected files and what became of it on the branch (issue #1571, `INT-PROTECTED-CHANGE-STATE`), one list
 * per branch of a repository. The approval's own record ends with the run that goes on (approval-state.mjs); this outlives it,
 * for a take back until the merge, for the merge gate and for the follow-ups, which ask whose a commit is.
 *
 *   run:protected:branch:<sha256 of forge, repository and branch>   `{ v: 1, changes: [...] }`, the newest last
 *   run:protected:pr:<sha256 of forge, repository and number>      the branch that pull request is on, for whoever knows its number alone
 *   run:protected:tries:<the same digest>                           how many patches in a row went back to pi
 *
 * A change: `{ requestId, runId, pr, parent, commit, at, by, state, files: [{ path, before, after }], added, removed, went?, undo?, last? }`, `state` one of
 * `applying` (recorded before the push), `applied`, `undoing`, `taken-back`, `went` when pi went on after it. Blob ids, paths and names, never a line of a file.
 *
 * IT FAILS CLOSED. Every reader that lets something through on it asks for the exact blob and mode; a record that is lost, too old or
 * not readable lets nothing through, and the pull request goes to a person as it did before.
 */
import { createHash } from "node:crypto";
import { issueBranch } from "./branch.mjs";

export const PROTECTED_PREFIX = "run:protected:";
export const PROTECTED_KEPT_MS = 180 * 86_400_000;
export const PROTECTED_CHANGES_MAX = 20;
/** How many patches in a row go back to pi before the run ends in words instead. */
export const PROTECTED_TRIES_MAX = 3;
const TRIES_KEPT_MS = 86_400_000;
const STATES = Object.freeze(["applying", "applied", "undoing", "taken-back"]);
const SHA = /^[0-9a-f]{40}$/;

const digest = (kind, repo, branch) => createHash("sha256").update(JSON.stringify([kind, String(repo).toLowerCase(), branch])).digest("hex");
export const protectedBranchKey = ({ kind, repo, branch }) => `${PROTECTED_PREFIX}branch:${digest(kind, repo, branch)}`;
const triesKey = ({ kind, repo, branch }) => `${PROTECTED_PREFIX}tries:${digest(kind, repo, branch)}`;
/** A pull request's number to the branch its changes are kept under. */
export const protectedPullKey = ({ kind, repo, pr }) => `${PROTECTED_PREFIX}pr:${digest(kind, repo, pr)}`;

const PUT = `-- protected-change-put
local now = redis.call('GET', KEYS[1]) or ''
if now ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
if KEYS[2] then redis.call('SET', KEYS[2], ARGV[4], 'PX', ARGV[3]) end
return 1`;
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

export function makeProtectedChangeStore({ redis }) {
	return {
		/** A Valkey error throws: the caller retries or fails closed. */
		async list(at) { return changesIn(await redis.get(protectedBranchKey(at))); },
		/** Every change on a forge item, an issue by the branch its jobs push and a pull request by its number: `[{ branch, ...change }]`. A Valkey error throws. */
		async on({ kind, repo, number }) {
			const pushed = await redis.get(protectedPullKey({ kind, repo, pr: number }));
			const branches = [...new Set([issueBranch(number), ...(typeof pushed === "string" ? [pushed] : [])])];
			return (await Promise.all(branches.map(async (branch) => changesIn(await redis.get(protectedBranchKey({ kind, repo, branch }))).map((c) => ({ branch, ...c }))))).flat();
		},
		/** `edit(changes)` answers the new list or null for nothing to write, on what is stored in the moment it is written. True once written. */
		async edit(at, edit) {
			for (let tries = 0; tries < 5; tries += 1) {
				const raw = (await redis.get(protectedBranchKey(at))) ?? "";
				const next = edit(structuredClone(changesIn(raw)));
				if (next === null) return false;
				if (!next.every(good)) throw new TypeError("a protected change out of range");
				const keys = [protectedBranchKey(at), ...next.slice(-1).map((c) => protectedPullKey({ ...at, pr: c.pr }))];
				if ((await redis.eval(PUT, keys.length, ...keys, raw, JSON.stringify({ v: 1, changes: next.slice(-PROTECTED_CHANGES_MAX) }), PROTECTED_KEPT_MS, at.branch)) === 1) return true;
			}
			throw new Error("the protected changes of the branch kept moving");
		},
		async tried(at) { return Number(await redis.eval(TRIED, 1, triesKey(at), TRIES_KEPT_MS)); },
		async triesOver(at) { await redis.del(triesKey(at)); },
	};
}

/** Whether `commit` is one the worker itself put on the branch, for a person: an approved change or its take back. */
export const isOwnCommit = (changes, commit) => SHA.test(commit ?? "") && changes.some((c) => c.commit === commit || c.undo?.commit === commit);

const key = (s) => (s === null ? "none" : `${s.mode} ${s.blob}`);
/**
 * Whether a person saw everything the pull request `pr` does to one file (issue #1571): `(path, was, now)`, the file at the merge base and at
 * the head as `{ blob, mode }` or null. What stands at the head must be exactly what was approved, and what it was approved ON must be the base's file, or
 * itself something a person approved, and so on down. So lines that reached the branch some other way are seen by nobody here, and a
 * change that was taken back counts for nothing.
 */
export function seenByAPerson(changes, pr) {
	const applied = changes.filter((c) => c.pr === pr && c.state === "applied");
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
