import { localEventDigest, validLocalEvent } from "./local-event.mjs";
import { folderTaskOfJob } from "./local-item.mjs";
import { triggerSizeOf } from "./trigger-size.mjs";
import { judgeOnlyWhenOff } from "./only-when-off.mjs";
/**
 * The shared triggers-file WRITER (issue #231, DES-ONE-SHOT-DISARM-IN-THE-FILE, OQ-008).
 *
 * Moved here from the admin's read-model so BOTH authors of `triggers.json` serialize through one
 * funnel: the operator's console (dialogs and confirm-gated tools, via the admin's re-export) and the
 * worker's one-shot disarm. "REUSE, NEVER RE-DERIVE" -- the same rule that single-sources the parser
 * and `loadGitHubAuth`. The file format is the admin's own: 2-space JSON plus a trailing newline,
 * byte-for-byte what `writeTriggers` always wrote, and a test pins it.
 *
 * THE LOCK. Until #231 there was exactly one writer (one single-threaded pi process, tools declared
 * sequential), so read-modify-write had nothing to race and `renameSync`'s last-writer-wins was moot.
 * The worker's disarm is a second author -- and at PI_CONCURRENCY up to 3, a third and fourth -- so
 * every write now takes `<path>.lock` via exclusive create (`wx`), the session-store's idiom with its
 * two doctrines kept verbatim: EEXIST is the ONLY failure that means locked (anything else failed to
 * create the lock for its own reason and is reported as that reason), and a leaked lock is logged,
 * never thrown. The STALE TAKEOVER started here and no longer has to argue for itself: a lock whose
 * mtime is older than LOCK_STALE_MS is unlinked and retaken once, and the session store took the same
 * idiom under issue #336, which refuted the premise this comment used to rest on -- that the store could
 * afford to discard on contention and let its reaper sweep a leak. It could not: its reaper keys on a
 * transcript, so a key whose first promotion died before one landed was never swept at all. The reason
 * this file needed it FIRST still stands: a crashed writer's lock would wedge every trigger add, edit,
 * delete and disarm on the deployment forever, and there is no reaper whose beat covers it. The two
 * thresholds differ by 360 times because the work under the two locks does (see the session store's own
 * constant). The residual is the classic one: unlink-then-create is not
 * atomic, so two writers racing a stale takeover can interleave in a window of milliseconds. That
 * window replaces today's always-open one, and the loser's write still validated through the shared
 * parser, so the file stays loadable; the lost update is one disarm or one edit, and the disarm
 * caller retries.
 *
 * Callers split by posture, deliberately:
 *   - `writeTriggers` is SYNC and gives up IMMEDIATELY on contention (`{ invalid }` naming the lock).
 *     Its callers sit on the pi TUI's event loop, where a bounded-retry sleep is a frozen panel; an
 *     operator whose keypress lost the race gets a message and presses the key again.
 *   - `disarmTrigger` is ASYNC and retries with jitter, because ITS caller is the worker's post-run
 *     hook with nobody at the keyboard, and the thing it races (an operator edit, a sibling job's
 *     disarm) clears in milliseconds.
 *
 * `disarmTrigger` is also deliberately NARROWER than `writeTriggers`: it refuses a MISSING file too, where the operator
 * CRUD path scaffolds one (a missing file plus "add trigger" is a first trigger), since a disarm has nothing to add to
 * nothing. A file neither can READ or PARSE, both refuse: not being able to see or understand a file is no reason to
 * think it empty, and overwriting it would destroy the operator's trigger set.
 *
 * Custom: exclusive-create lockfile per session-store.mjs precedent; no proper-lockfile dependency
 * (repo keeps runtime deps minimal, and the two-writer case needs no lease/renewal machinery)
 */

import nodeFs from "node:fs";
import { basename, dirname } from "node:path";
import { OWN_START_TYPES, PAUSE_HOURS_MAX, declaredRunLocks, lockPauseRules, selectedLocks, asWritten, entriesAsWritten, isOff, isRequiresList, parseTriggers, parseTriggersDocument, triggerAt, triggersFileNewer, triggersFileVersionFor, triggersFileVersionProblem } from "./triggers.mjs";
import { automationMark, cronJobId, entryOfSubject, isCronTriggerOf, isForgeTriggerOf, queuedByRows } from "./trigger-identity.mjs";
import { scheduledForMillis } from "./bullmq-internals.mjs";
import { causeOf } from "./work-record.mjs";
import { heldDocument } from "./held-document.mjs";
import { findDuplicateKey } from "./json-duplicates.mjs";
import { isLockList, lockUnion } from "./named-locks.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { FORK_THINKING_LEVELS } from "./fork-job.mjs";
import { expectRefusal } from "./file-expect.mjs";
import { createHash } from "node:crypto";
import { automationNameProblem } from "./automation-name.mjs";
import { RUN_AGENT_NAMES } from "./agents.mjs";
import { ELSEWHERE_LIMITS } from "./setup-contract.mjs";
import { loginsAskedOf } from "./login-choice.mjs";
import { onlyLoginsAskedOf } from "./login-limits.mjs";
import { loginsRowDigest, loginsRowOf } from "./merge-policy.mjs";

/**
 * A lock older than this is a crashed writer's, not a live one's: every write under it is a read,
 * one mutate, one serialize and two syscalls, three orders of magnitude faster. Ten seconds rather
 * than one so a laptop suspending mid-write on battery does not get its live lock stolen on resume.
 */
const LOCK_STALE_MS = 10_000;

/** Bounded contention retry for the disarm path: ~5 attempts x 100-300ms jitter, well under a second of
 * real contention, and the whole wait is smaller than the dedup window that bounds what a lost disarm
 * costs. */
const DISARM_LOCK_ATTEMPTS = 5;

function lockPathFor(triggersPath) {
	return `${triggersPath}.lock`;
}

/**
 * Take the lock, with one stale takeover. Returns an fd, or null when a LIVE writer holds it.
 * Throws only for non-EEXIST failures -- the session-store doctrine: reporting a read-only dir or a
 * full disk as "locked" sends an operator hunting for a stuck lock file that does not exist.
 *
 * `now` is INJECTED and defaults to the real clock, so every production path is byte-identical. It
 * exists for two reasons and the test is only the second of them.
 *
 * The staleness threshold had NO test, because pinning it meant a ten-second sleep; with a clock it is
 * a two-line assertion, and a bound nothing exercises is a bound that drifts.
 *
 * And the comparison it feeds is between TWO DIFFERENT CLOCKS. `Date.now()` is this process's;
 * `mtimeMs` is the FILESYSTEM's, which on a network mount is a server's. `OQ-031` already records two
 * hosts sharing one working tree as a live hazard, and `triggers.json` is exactly the file such a
 * deployment shares. BOTH signs of the skew are bad, and differently:
 *
 *   - A server more than LOCK_STALE_MS BEHIND makes every LIVE lock read as stale, so the takeover fires
 *     on every attempt and the millisecond-wide double-take window this module concedes stops being a
 *     rare race and becomes the normal case. Worse than it sounds, because `releaseLock` unlinks by PATH
 *     rather than by fd: once A's lock is stolen, A's release deletes B's, so under sustained skew the
 *     lock is not merely racy, it is functionally absent.
 *   - A server AHEAD makes the difference negative, so the comparison is always true and a genuinely
 *     crashed writer's lock is NEVER swept. `writeTriggers` then refuses forever and `disarmTrigger`
 *     exhausts its retries, which means a spent one-shot never records its disarm and can fire again.
 *
 * Nothing here closes either; the seam is what let a test demonstrate the skew, and issue #293's
 * clock-shifted CI run is what found it.
 */
function takeLock(triggersPath, fs, log, now = () => Date.now()) {
	const lock = lockPathFor(triggersPath);
	let sweptAgeMs = null;
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const fd = fs.openSync(lock, "wx"); // exclusive create IS the lock; no daemon, no lease
			// Logged only AFTER the retake create succeeded: the unlink alone proves nothing (a rival
			// sweeper may win the recreate race), and a takeover log for a lock we did not get would
			// send an operator reading a history that never happened.
			if (sweptAgeMs !== null) log("triggers_lock_stale_taken", { ageMs: sweptAgeMs });
			return fd;
		} catch (err) {
			if (err?.code !== "EEXIST") throw err;
			let mtimeMs;
			try {
				mtimeMs = fs.statSync(lock).mtimeMs;
			} catch {
				// The holder released between our open and our stat: the next loop iteration takes it.
				continue;
			}
			if (now() - mtimeMs <= LOCK_STALE_MS) return null; // live writer; caller decides
			try {
				fs.unlinkSync(lock);
			} catch {
				// Someone else swept it first; the retry create answers who won.
			}
			sweptAgeMs = Math.round(now() - mtimeMs);
		}
	}
	return null;
}

function releaseLock(fd, triggersPath, fs, log) {
	fs.closeSync(fd);
	try {
		fs.unlinkSync(lockPathFor(triggersPath));
	} catch {
		// A leaked lock delays writers by LOCK_STALE_MS, then the takeover clears it. Logged, never
		// thrown -- the session-store rule.
		log("triggers_lock_stuck", {});
	}
}

/** The one serializer: 2-space plus trailing newline, byte-identical to what the admin always wrote --
 * both live-reload watchers and the operator's own diff read this file, so its shape is a contract.
 *
 * `doc` is the parsed document the write started from, and every top-level key it carries besides
 * `triggers` is written back unchanged, in its original order (issue #704). The file is a shared
 * document, not a triggers-only one: the project secret bundles live beside the array, and a writer
 * that rebuilt the file as `{ triggers }` deleted them on every console edit and every one-shot disarm,
 * silently. `triggers` keeps its position when the document had it, and leads when it did not (a file
 * started from nothing, which is the historical file). A file whose only key is `triggers` comes
 * out byte-identical to what this function always wrote.
 *
 * `version` (issue #761): when given, the writer OWNS the file's `version` and sets it to this value, in place when
 * the document had one and first when it is added, and deletes it at 1 (version 1 is written as nothing). When not
 * given (the disarm, whose whole write authority is one added key), `version` rides along like any other key. */
function serialize(triggersArray, doc = null, { version = null } = {}) {
	const rest = doc !== null && typeof doc === "object" && !Array.isArray(doc) ? doc : {};
	let next = Object.hasOwn(rest, "triggers") ? { ...rest, triggers: triggersArray } : { triggers: triggersArray, ...rest };
	if (version !== null) {
		const { version: _owned, ...without } = next;
		if (version <= 1) next = without;
		else if (Object.hasOwn(next, "version")) next = { ...next, version };
		else next = { version, ...without };
	}
	return `${JSON.stringify(next, null, 2)}\n`;
}

/**
 * The exact text `writeTriggers` writes for the entries `next` over the document `nextDocument`: `serialize`, with the
 * `version` the result needs under `versions` (the five tables of `triggersFileVersionFor`; `supported` is ignored).
 * Exported for the console's pre-checks (issue #823), which preview a change and parse it before the operator confirms
 * it: a document they serialized themselves carries no stamp, so under a version rule it reads as a version 1 file
 * holding a version 2 value and is refused although this writer would write it correctly, and its preview keeps a
 * hand-written `"version": 1` that this writer drops. One function for both, so the preview cannot drift from the write.
 */
export function triggersFileText(next, nextDocument, versions = {}) {
	const rest = nextDocument !== null && typeof nextDocument === "object" && !Array.isArray(nextDocument) ? nextDocument : {};
	return serialize(next, nextDocument, { version: triggersFileVersionFor({ ...rest, triggers: next }, versions) });
}

/** tmp + rename with writeOverlay's single EPERM retry (a Windows AV/indexer briefly holding the
 * destination); a second EPERM, and every other fs failure, propagates to the caller's contract. */
function renameIntoPlace(fs, tmp, dest) {
	try {
		fs.renameSync(tmp, dest);
	} catch (err) {
		if (err?.code !== "EPERM") throw err;
		fs.renameSync(tmp, dest); // single retry: the AV/indexer lock is transient
	}
}

let tmpSeq = 0;

/**
 * A PER-WRITER tmp name, not the fixed `.tmp` the admin writer used to share. With one writer the
 * fixed name was self-cleaning and harmless; with two authors it quietly voided the atomicity claim
 * in the one window the lock concedes (the stale-takeover double-take): two writers sharing one tmp
 * path means B can rename A's half-flushed tmp over the destination, and "a watcher never observes a
 * half-written file" stops being true precisely when it matters. A pid+sequence name gives each
 * write its own inode, so the rename is atomic no matter who else is mid-write. The cost is that a
 * crash between write and rename leaves a uniquely-named straggler instead of one that the next
 * write overwrites -- so both writers unlink their tmp on the failure path.
 */
function tmpPathFor(triggersPath) {
	return `${triggersPath}.${process.pid}.${tmpSeq++}.tmp`;
}

/**
 * Write a tmp file this writer makes itself (issue #1359): created exclusively (`wx`), so a link or a file at its predictable
 * name is never written through. Something already there (a crashed writer's leftover, or a planted link) is removed by its name
 * alone (`unlink` takes the link, never what it points at) and the file made exclusively once more; something there again throws
 * (EEXIST) and nothing is written. Its caller removes the tmp only once it made it.
 */
function writeTmp(fs, tmp, text, mode) {
	try {
		fs.writeFileSync(tmp, text, { mode, flag: "wx" });
	} catch (err) {
		if (err?.code !== "EEXIST") throw err;
		fs.unlinkSync(tmp);
		fs.writeFileSync(tmp, text, { mode, flag: "wx" });
	}
}

/** Best-effort cleanup of this writer's own tmp after a failed write; the file either renamed away
 * (unlink finds nothing, fine) or must not be left as litter. By its name alone: `unlink` removes a link, never what it
 * points at. Called only for a tmp this writer made. Never throws over the real failure. */
function discardTmp(fs, tmp) {
	try {
		fs.unlinkSync(tmp);
	} catch {
		// Already renamed, or never written: either way there is nothing to clean.
	}
}

/**
 * Read-modify-write the triggers file under the lock. `mutate` receives the RAW entries (shallow
 * copies) and returns the next raw array; the result is validated through the loaders' own
 * `parseTriggers` -- never write a file they would reject -- and written atomically (tmp + rename) so
 * a live-reload watcher never observes a half-written file.
 *
 * Human-approved writes only on the console path: reached from the operator-typed `/dispatch trigger
 * ...` handlers and from the `dispatch_trigger_*` tools behind `confirmedWrite`'s dialog, so the
 * human keypress is the approval and CONST-TRIGGER-AUTHOR-GATE's principle holds. The worker's disarm
 * does NOT come through here -- `disarmTrigger` below is its own, narrower entry.
 *
 * Only a file that holds nothing starts from an empty set: a missing one, or one of nothing but whitespace or a
 * byte-order mark. A file that is there and cannot be read (EIO, EACCES, EISDIR) refuses with
 * `{ invalid, unreadable: true }`, and one that holds something this writer cannot keep (`heldDocument`) with
 * `{ invalid, malformed: true }`, both before `mutate` runs and with the file untouched.
 * Returns `{ ok: true }`, or `{ invalid }` for a validation failure, a held lock or that read. A failure of the lock,
 * the tmp file or the rename throws, the contract this function has always had: all three happen beside the file, so
 * the old file is whole after any of them.
 *
 * `expect` (issue #642): the `{ path, text }` snapshots the change was built from (the admin's `writeInputs`, taken
 * before an operator's confirm, e.g. the console's preview). Re-read INSIDE the lock, right before the rename, so the
 * re-check and the rename are one critical section against every other writer of this file (the disarm included): a
 * difference refuses with nothing written. Without it the write is byte-identical to what it always was; the lock
 * already serialises a single read-modify-write, and `expect` widens that to the whole preview-to-confirm dialog.
 *
 * A file written by a newer pi-dispatch (issue #761) is refused BEFORE `mutate` and `mutateDocument` run, with
 * `{ invalid, newer: true }` and the file untouched: this build cannot know what the newer one's fields mean, and the
 * writer's own stamp (the lowest version the content needs) would otherwise LOWER the version under content it does
 * not understand, after which the final validation would pass. Judged on the RAW `version` only, never the full
 * parser, so a file with one bad entry can still be fixed; a broken `version` is overwritten by the writer's own. Then
 * the writer owns `version`: it writes `triggersFileVersionFor` of the result (`triggersFileText`). `supported`,
 * `runTable`, `blockTable`, `entryValueTable`, `runValueTable` and `blockValueTable` are the version rules, injectable
 * for tests.
 */
export function writeTriggers({ triggersPath, mutate, mutateDocument = null, expect = null, fs = nodeFs, log = () => {}, now = () => Date.now(), supported = undefined, runTable = undefined, blockTable = undefined, entryValueTable = undefined, runValueTable = undefined, blockValueTable = undefined }) {
	const versions = { supported, runTable, blockTable, entryValueTable, runValueTable, blockValueTable };
	const fd = takeLock(triggersPath, fs, log, now);
	if (fd === null) {
		// Immediate, not retried: the callers sit on the pi TUI event loop, and the holder is a write
		// that finishes in milliseconds. The operator re-presses; the file was never touched.
		return { invalid: `triggers file locked (another write in progress): ${lockPathFor(triggersPath)}` };
	}
	try {
		let current = [];
		// The whole parsed document, so the write keeps every top-level key it does not own (issue #704).
		let doc = null;
		// The text ONLY IF THE PARSE ACCEPTED IT, which is the scanner's whole contract: it never has to
		// decide whether malformed input is malformed, so it is not asked. Assigning it before the parse
		// would hand it a truncated file and get back a confident answer about a key, when what happened is
		// that the file was cut in half.
		let parsedText = null;
		// Only a file that holds nothing may start from nothing. A file that is there and could not be read is not an empty one: folded
		// into "missing", one failed read made `current` empty, the `expect` re-read below then saw the file as it was and
		// passed, and the rename replaced every trigger with what `mutate` made of nothing, on an `{ ok: true }`. Returned, not
		// thrown, so every caller says it in the words it says any refusal in, and before `mutate`, which is owed a real list.
		let raw = null;
		try {
			raw = fs.readFileSync(triggersPath, "utf8");
		} catch (err) {
			if (err?.code !== "ENOENT") return { invalid: `the triggers file ${triggersPath} could not be read (${typeof err?.code === "string" ? err.code : "read-error"}), so its triggers cannot be kept; nothing was written`, unreadable: true };
		}
		if (raw !== null && raw.trim() !== "") {
			// This used to start from empty for anything that did not parse, so one stray comma and the next add replaced every
			// trigger with one, on an `{ ok: true }`, under a preview whose sentences never said so, only its diff. What the file holds is the
			// operator's to fix; a refusal costs them the add and nothing else.
			const { value, problem } = heldDocument(raw, "triggers");
			// A newer release may mean something by that shape, and the answer to that is upgrading, below.
			const newerFirst = value !== undefined && triggersFileVersionProblem(value, { supported: versions.supported })?.newer;
			if (problem && !newerFirst) return { invalid: `the triggers file ${triggersPath} ${problem}, so its triggers cannot be kept; nothing was written. Fix the file, or move it aside to start from an empty one`, malformed: true };
			parsedText = raw;
			doc = value;
			if (Array.isArray(value.triggers)) current = value.triggers;
		}
		// A duplicate key (issue #313) gets its own refusal: rebuilding from `current` writes back the winning value with the
		// shadowed one silently gone, which turns a divergence a reviewer could still find into one nobody ever can.
		if (parsedText !== null) {
			const duplicate = findDuplicateKey(parsedText);
			if (duplicate) {
				return { invalid: `triggers file has a duplicate key ${JSON.stringify(duplicate.key)} at ${duplicate.at}; refusing to rewrite a file whose reviewed value and running value differ: ${triggersPath}` };
			}
		}
		const newer = triggersFileVersionProblem(doc, { supported: versions.supported });
		if (newer?.newer) return { invalid: `${newer.message}, so nothing was written and nothing in it was lost; change it with that release: ${triggersPath}`, newer: true };
		const next = mutate(current.map((t) => ({ ...t })));
		const nextDocument = typeof mutateDocument === "function" ? mutateDocument(JSON.parse(JSON.stringify(doc ?? { triggers: current }))) : doc;
		const text = triggersFileText(next, nextDocument, versions);
		try {
			parseTriggers(text, triggersPath, versions); // the loaders' own validator -- never write a file they would reject
		} catch (e) {
			return { invalid: e?.message ?? String(e) };
		}
		const tmp = tmpPathFor(triggersPath);
		let made = false;
		try {
			writeTmp(fs, tmp, text, 0o644);
			made = true;
			// After the tmp is written and before the rename, under the lock: nothing between this read and the rename
			// can change the file except a writer that broke the lock (the stale-takeover residual in the header).
			const changed = expectRefusal(fs, expect);
			if (changed) {
				discardTmp(fs, tmp);
				return { invalid: changed };
			}
			renameIntoPlace(fs, tmp, triggersPath);
		} catch (err) {
			if (made) discardTmp(fs, tmp);
			throw err; // the writer's contract: fs failures throw
		}
		return { ok: true };
	} finally {
		releaseLock(fd, triggersPath, fs, log);
	}
}

/**
 * Put back the exact bytes a file held before one change (issue #1762: the setup talk's Undo), under the lock every writer of it takes and
 * only while it still holds `expect`, the bytes that change left. `writeTriggers` writes a document anew, in its own layout, so it cannot
 * give a person their own file back. The bytes were this file's a moment ago, so they are not judged again. `{ ok }` or `{ invalid }`.
 */
export function restoreTriggersText({ triggersPath, text, expect, fs = nodeFs, log = () => {}, now = () => Date.now() }) {
	const fd = takeLock(triggersPath, fs, log, now);
	if (fd === null) return { invalid: `triggers file locked (another write in progress): ${lockPathFor(triggersPath)}` };
	try {
		const tmp = tmpPathFor(triggersPath);
		writeTmp(fs, tmp, text, 0o644);
		const changed = expectRefusal(fs, [{ path: triggersPath, text: expect }]);
		if (changed) { discardTmp(fs, tmp); return { invalid: changed }; }
		renameIntoPlace(fs, tmp, triggersPath);
		return { ok: true };
	} finally {
		releaseLock(fd, triggersPath, fs, log);
	}
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Disarm ONE spent one-shot: add `on.disarmed = { at, jobId }` to the entry at `index`, and nothing
 * else -- the worker's whole write authority over this file is this one added key, which is what lets
 * OQ-008's "the file is the single write target" survive a second author (the worker can disarm what
 * an operator armed; no machine path can ARM anything).
 *
 * The identity check compares EVERY field the job knows about the trigger it matched: `index` is
 * positional and the file can change between enqueue and disarm, so the entry must still be an armed
 * one-shot naming the exact item (`number`) and dispatching the exact `flow` or `command` the job
 * carried. What the check confirms is therefore the matched ITEM and TARGET, not the trigger
 * INSTANCE: an operator who deletes a spent-in-flight one-shot and re-arms an IDENTICAL one (same
 * index, same number, same flow) inside the job's own run window has re-armed something this writer
 * cannot tell from the original, and the earlier job's disarm will spend it. That residual is
 * named rather than closed because a per-trigger id is the thing the design rejects -- the raw index
 * IS the identity (`INT-TRIGGERS-FILE-CONTRACT`) -- and every DIFFERING re-arm (other flow, other
 * number, other shape) refuses loudly here.
 *
 * Returns `{ ok }`, `{ already }` (a sibling replica/redelivery won the race -- idempotent success,
 * not failure), or `{ invalid }` with an operator-actionable reason. NEVER throws, and NEVER repairs:
 * an unreadable file is `{ invalid }` with the bytes untouched.
 */
export async function disarmTrigger({ triggersPath, index, number, flow, command, jobId, localEvent = null, at, fs = nodeFs, log = () => {}, now = () => Date.now() }) {
	for (let attempt = 0; attempt < DISARM_LOCK_ATTEMPTS; attempt++) {
		let fd;
		try {
			fd = takeLock(triggersPath, fs, log, now);
		} catch (err) {
			return { invalid: `triggers file lock failed (${err?.code ?? "lock-error"}): ${triggersPath}` };
		}
		if (fd === null) {
			await sleep(100 + Math.floor(Math.random() * 200));
			continue;
		}
		try {
			let raw;
			let currentText;
			try {
				currentText = fs.readFileSync(triggersPath, "utf8");
				raw = JSON.parse(currentText);
			} catch (err) {
				// NEVER start from empty here: overwriting a file we could not read, to record one disarm,
				// would destroy the operator's trigger set. writeTriggers starts from empty only for a file
				// that holds nothing, on the operator CRUD path, where "missing" means "first trigger".
				return { invalid: `triggers file unreadable (${err?.code ?? "parse-error"}), disarm not written: ${triggersPath}` };
			}
			// And a duplicate key is the destruction that comment thought it had closed (issue #313). This
			// path parses, collapses the duplicate to its last value, and then rewrites the WHOLE file from
			// the parsed array -- so the shadowed key is gone from disk, permanently, to record one disarm.
			// A file that says two things is not a file to rewrite from one of them.
			const duplicate = findDuplicateKey(currentText);
			if (duplicate) {
				return { invalid: `triggers file has a duplicate key ${JSON.stringify(duplicate.key)} at ${duplicate.at}, disarm not written: ${triggersPath}` };
			}
			const entries = Array.isArray(raw?.triggers) ? raw.triggers : null;
			if (localEvent !== null) {
				if (!validLocalEvent(localEvent)) return { invalid: "invalid local event identity; disarm not written" };
				index = entries?.findIndex((t) => t?.on?.id === localEvent.id && t.on.forge === localEvent.forge && t.run?.kind === "local") ?? -1;
				try {
					parseTriggers(currentText, triggersPath);
					const copy = structuredClone(raw);
					if (copy.triggers[index]?.on) delete copy.triggers[index].on.disarmed;
					// As written (issue #1359): the run that spends it may end after its automation was switched off.
					const current = asWritten(parseTriggers(JSON.stringify(copy), triggersPath)[index]);
					if (!current || localEventDigest(current) !== localEvent.digest) return { invalid: "local event definition changed; disarm not written" };
				} catch { return { invalid: "local event definition unreadable; disarm not written" }; }
			}
			const entry = entries?.[index];
			if (!entry || typeof entry !== "object") {
				return { invalid: `no ${triggerAt(index)} -- the file changed since this job matched; not disarming a stranger` };
			}
			if (entry.on?.once !== true) {
				return { invalid: `${triggerAt(index)} is not an armed one-shot -- the file changed since this job matched; not disarming a stranger` };
			}
			if (entry.on?.number !== number) {
				return { invalid: `${triggerAt(index)} names item #${entry.on?.number}, this job matched #${number} -- a re-attributed index refuses rather than disarming a stranger` };
			}
			// Compared only when the caller supplied one, and BOTH lanes checked when it did: a job
			// carries exactly one of flow/command, and the entry must agree on which lane as well as
			// the name -- a flow job must not spend a command one-shot that took the same slot.
			if (flow !== undefined && (entry.run?.flow !== flow || entry.run?.command !== undefined)) {
				return { invalid: `${triggerAt(index)} does not dispatch flow ${JSON.stringify(flow)} -- the entry changed since this job matched; not disarming a stranger` };
			}
			if (command !== undefined && (entry.run?.command !== command || entry.run?.flow !== undefined)) {
				return { invalid: `${triggerAt(index)} does not dispatch command ${JSON.stringify(command)} -- the entry changed since this job matched; not disarming a stranger` };
			}
			if (entry.on.disarmed !== undefined) {
				return { already: true };
			}
			entry.on.disarmed = { at, ...(jobId !== undefined && { jobId }) };
			// Every other top-level key rides along unchanged (issue #704), `version` included (issue #761): the disarm adds
			// one key to one entry and owns nothing else. `serialize` over the RAW document keeps every top-level block,
			// every key inside an entry and inside its `run`, and `version`, as they were read.
			const text = serialize(entries, raw);
			try {
				parseTriggers(text, triggersPath); // the shared validator, same rule as every write
			} catch (e) {
				// A file written by a newer pi-dispatch is the one refusal the disarm does NOT take (issue #761): the validator
				// stops at its `version` and judges nothing below it, and the identity checks above have already found an armed
				// one-shot at this index for this job. Refused, the one-shot would stay armed, and an upgraded worker or
				// receiver would fire it again: a second paid run. Writing the one key this writer owns, with everything else
				// as it was read, loses nothing the newer release wrote, which is the whole of why other writers refuse such a
				// file. Any other refusal (a malformed file) is the validator's, as before.
				if (e?.newer !== true) return { invalid: e?.message ?? String(e) };
			}
			const tmp = tmpPathFor(triggersPath);
			let made = false;
			try {
				writeTmp(fs, tmp, text, 0o644);
				made = true;
				renameIntoPlace(fs, tmp, triggersPath);
			} catch (err) {
				if (made) discardTmp(fs, tmp);
				return { invalid: `triggers file write failed (${err?.code ?? "write-error"}): ${triggersPath}` };
			}
			return { ok: true };
		} finally {
			releaseLock(fd, triggersPath, fs, log);
		}
	}
	return { invalid: `triggers file locked after ${DISARM_LOCK_ATTEMPTS} attempts: ${lockPathFor(triggersPath)}` };
}

/**
 * The pre-spend read (worker slice of #231): what does the FILE currently say about the one-shot at
 * `index`? Fail-open by design -- the caller refuses a job only on POSITIVE disarmed evidence, so
 * "unknown" (unreadable file, index gone, entry no longer a one-shot) means "run": a broken read must
 * never wedge every once job, and the identity mismatch cases are the disarm writer's to refuse.
 */
/**
 * The post-record disarm hook (issue #231): wired around the worker's one recordRun funnel, called
 * strictly AFTER writeRecord returns, for EVERY record -- completed, policy, and per-attempt failed
 * alike, because "fired" means "produced a run record" (the issue's own definition) and the
 * pre-spend check's own-jobId exception is what keeps BullMQ's second attempt of the same delivery
 * runnable. NEVER throws and never rejects: a disarm failure is a loud log line, not a crashed
 * record path.
 *
 * `triggersPath` may be null only when even the cwd fallback could not be formed; the caller
 * resolves `PI_TRIGGERS_FILE ?? join(cwd, "triggers.json")` -- doctor's own precedent, NOT the
 * worker config's `triggersFile` (whose null means "cron disabled" and must keep meaning that;
 * under that knob the DEFAULT single-host deployment would have a firing receiver and a worker
 * that can neither disarm nor pre-spend-check).
 */
export function makeDisarmOnce({ triggersPath, fs = nodeFs, log = () => {}, disarm = disarmTrigger }) {
	return async function disarmOnce({ job, endedAt, result, error }) {
		// A stale queue entry never spends the live generation that replaced it, even under the same reviewed rule.
		if (job?.data?.localEvent && String(result?.reason ?? error?.reason ?? "").startsWith("local-event-")) return;
		// Issue #1359: a one-shot that is switched off is still armed, so a start refused for the switch spends nothing.
		if (result?.reason === "automation-off") return;
		try {
			const localEvent = job?.data?.localEvent;
			const matched = localEvent?.once === true ? localEvent : job?.data?.trigger?.matched;
			if (matched?.once !== true) return; // every unflagged job takes zero new code paths
			const triggerIndex = matched.index ?? null;
			if (typeof triggersPath !== "string" || triggersPath === "") {
				log("trigger_disarm_unavailable", { jobId: job?.id ?? null, triggerIndex, reason: "triggers file unresolvable" });
				return;
			}
			// The identity the writer re-checks: the item number (the issue shape carries it on matched,
			// the PR shape on the target) and the dispatch lane the job actually carried.
			const number = matched.number ?? job?.data?.target?.number;
			const res = await disarm({
				triggersPath,
				index: matched.index,
				...(localEvent ? { localEvent } : {}),
				number,
				flow: job?.data?.flow,
				command: job?.data?.command,
				jobId: job?.id,
				at: endedAt,
				fs,
				log,
			});
			if (res.ok) log("trigger_disarmed", { jobId: job?.id ?? null, triggerIndex });
			else if (res.already) log("trigger_already_disarmed", { jobId: job?.id ?? null, triggerIndex });
			else log("trigger_disarm_failed", { jobId: job?.id ?? null, triggerIndex, reason: res.invalid });
		} catch (err) {
			// Unreachable by construction (disarmTrigger never throws), kept because this hook sits on
			// the record path and a record must never be lost to bookkeeping.
			log("trigger_disarm_failed", { jobId: job?.id ?? null, triggerIndex: job?.data?.trigger?.matched?.index ?? null, reason: err?.code ?? "disarm-error" });
		}
	};
}

/**
 * The pre-spend check's factory (issue #231): `(job, { queueJobId }) => { ok } | { refused, at, jobId } | { newer }`.
 * Refuses ONLY on positive FOREIGN disarmed evidence -- a mark whose jobId is this very queue job
 * means BullMQ's second attempt of the delivery that spent the trigger, which must still run
 * (without the exception, a disarm on attempt one's failure record silently turns attempts:2 into
 * attempts:1 for every once job). A hand-written mark carries no jobId and reads as foreign, which
 * is exactly what an operator disarming by hand intends. Everything else -- unreadable file, index
 * gone, entry changed -- is "run": fail-open, the disarm writer owns the loud refusals, and in the
 * compose topology (single-file :ro bind mount pinned to a dead inode, so the receiver never sees
 * the disarm until restart) this check IS the once-enforcement layer, which is why it exists at all.
 * The one exception to fail-open is a file written by a newer pi-dispatch (issue #761): `{ newer: true }`, below.
 */
export function makeCheckOnceSpent({ triggersPath, fs = nodeFs }) {
	return async function checkOnceSpent(job, { queueJobId } = {}) {
		if (typeof triggersPath !== "string" || triggersPath === "") return { ok: true };
		const matched = job?.trigger?.matched;
		const state = readDisarmState({
			triggersPath,
			index: matched?.index,
			number: matched?.number ?? job?.target?.number,
			flow: job?.flow,
			command: job?.command,
			fs,
		});
		// Issue #761: NOT fail-open. A file written by a newer pi-dispatch may hold this one-shot's disarm in a shape this
		// build cannot read (a renamed key, a mark this build would not see as one), so "run" could fire a spent one-shot
		// again. The caller defers the job until a build that reads it.
		if (state.state === "newer") return { newer: true };
		if (state.state !== "disarmed") return { ok: true };
		if (state.jobId !== null && state.jobId === queueJobId) return { ok: true }; // our own earlier attempt
		return { refused: true, at: state.at, jobId: state.jobId };
	};
}

/** How far two machines' clocks may stand apart before a start counts as made after a switch (issue #1359). */
export const SWITCHED_OFF_GRACE_MS = 10_000;

/**
 * When each automation of this host's file was switched off, as far as its worker can know (issue #1359): the file's last
 * change when the worker first saw the entry off, kept while it stays off, so a later edit of another line does not move it.
 * That is never before the switch, only at it or after, so nothing from before one is taken for a start made since. `look()`
 * reads the file and never throws: one that does not load keeps what it knew. It is called at each change of the file
 * (`watchSwitches`), or an automation switched on and off again between two jobs would keep its first time, and what it started
 * in between would be refused.
 *
 * Kept by ROW, since two entries may be the same automation twice, each with a switch of its own. A row that moved takes its
 * time along where both readings hold as many of that entry, the first for the first; one whose `run` was edited keeps it.
 *
 * `after(entry, at, index, grace)` is whether something at `at` (epoch ms) came after the switch of `entry`, an entry as written;
 * false for one that is on. `index` is its row; left out, the entry is found by what it says, for a kind whose id the file holds
 * once. `grace` is what `at` may be past the switch, for a time another machine's clock gave.
 */
export function makeSwitchedOffSince({ triggersPath, fs = nodeFs }) {
	let rows = [];
	const marksOf = ({ on, run }) => ({ event: JSON.stringify(on), whole: JSON.stringify([on, run]) });
	const placesOf = (list, whole) => list.flatMap((row, i) => (row.whole === whole ? [i] : []));
	const earlier = (now, i) => {
		const [before, here] = [placesOf(rows, now[i].whole), placesOf(now, now[i].whole)];
		if (before.length === here.length) return rows[before[here.indexOf(i)]].since;
		return rows[i]?.event === now[i].event ? rows[i].since : null;
	};
	const look = () => {
		try {
			const entries = parseTriggers(fs.readFileSync(triggersPath, "utf8"), triggersPath);
			const { mtimeMs = 0, ctimeMs = 0 } = fs.statSync(triggersPath) ?? {};
			// `ctime` too: a file put back with the time it had (a restore) says nothing of when this host's began to say off.
			const changed = Math.max(mtimeMs, ctimeMs) || Infinity;
			const now = entries.map((entry) => ({ ...marksOf(asWritten(entry)), off: isOff(entry) }));
			rows = now.map((row, i) => ({ ...row, since: row.off ? (earlier(now, i) ?? changed) : null }));
			return entries;
		} catch {
			return null;
		}
	};
	return {
		look,
		after(entry, at, index = null, grace = SWITCHED_OFF_GRACE_MS) {
			look();
			if (entry === undefined || entry === null) return false;
			const { whole } = marksOf(entry);
			const row = index === null ? rows.find((r) => r.whole === whole && r.since !== null) : rows[index]?.whole === whole ? rows[index] : undefined;
			return typeof row?.since === "number" && Number.isFinite(at) && at > row.since + grace;
		},
	};
}

/**
 * Looks at the switches again at every change of the triggers file (issue #1359), on a deployment whose worker does not follow
 * the file for its schedules: without PI_TRIGGERS_FILE the gates below read `triggers.json` in the worker's folder all the same.
 * Its DIRECTORY, since a writer puts a new file in its place. No baseline from the boot and no debounce, unlike the live-edit
 * watches of start.mjs: a look is one small read that changes nothing where nothing changed, so it is made again after arming,
 * which is what closes the gap a baseline is for. Returns `{ close }`; a platform that cannot watch is logged, and then each
 * job's own look is what is left.
 */
export function watchSwitches({ triggersPath, look, log = () => {}, watchFn = nodeFs.watch }) {
	const file = basename(triggersPath);
	let watcher = null;
	try {
		watcher = watchFn(dirname(triggersPath) || ".", (_event, changed) => {
			if (watcher !== null && (!changed || changed === file)) look();
		});
		watcher.on?.("error", (error) => log("switches_watch_unavailable", { reason: error?.code ?? "error" }));
		watcher.unref?.();
	} catch (error) {
		log("switches_watch_unavailable", { reason: error?.code ?? "error" });
	}
	look();
	return {
		close: async () => {
			const open = watcher;
			watcher = null;
			open?.close?.();
		},
	};
}

/**
 * The gate for a job that started after its automation was switched off in this host's file (issue #1359): `(job, { queuedAt,
 * queueJobId }) => { ok, off? } | { refused }`. An event's is an older receiver's or poller's, which refuses the file and goes on
 * by the rules it had, or one of a machine whose file has the automation on. Only a start is judged: an answer, a recovery, a
 * chained job, a follow-up and a drive's start go on with, or belong to, something that was begun or is refused where it is made.
 * Whatever this cannot tell (a file that does not load, a row that is another trigger now, a job with no time) runs, as a
 * one-shot's check does.
 *
 * A SCHEDULE's run comes from no receiver: while another machine's file differs no machine takes the schedule away
 * (`DES-HOST-REGISTRY`), so it goes on firing, and any machine picks its runs up. It names no row, so its entry is the one with
 * its id, which a file holds once, whatever else that entry says now: a file that differs is what brought the run here
 * (`isCronTriggerOf` would hold the folder and the task equal, and let exactly that run through). Its time is the one its id
 * says it was due (`repeat:<id>:<ms>`), NOT when it was queued: BullMQ queues a run as the one before it starts, so a nightly run
 * of after the switch was in line since the night before it. That is an instant of the schedule and no clock's reading, so it has
 * no grace: a run due five seconds after the switch is refused. One fired by hand or for a roadmap's due, on a machine whose file
 * has it on, was queued as it started, so it goes by that.
 *
 * By the COMMENT's own time where the worker queued the job itself, later than it came in: a reply held while its run was
 * parking (`replyReceivedAt`) and one a steered run ended without reading (`commentAt`). Both were said before the switch.
 *
 * `off` says of a reply (`parkedReply`) that it was given after the switch, so it may only go on with the run that waits: the
 * processor then starts none where that run's session cannot be resumed. One given before it is judged as it was then.
 */
export function makeCheckSwitchedOff({ since }) {
	return async function checkSwitchedOff(job, { queuedAt, queueJobId } = {}) {
		const reply = job.parkedReply === true;
		if ((!reply && !["start", "comment"].includes(causeOf(job))) || job.recoveryOf !== undefined || job.fork !== undefined || job.parentJobId !== undefined) return { ok: true };
		const entries = since.look();
		// A watch rule's and a local event's ids are other namespaces, and their own runtimes judge them.
		const cronId = job.localEvent === undefined && job.watch === undefined ? cronJobId(job) : null;
		if (cronId !== null) {
			const row = entries?.findIndex((entry) => isOff(entry) && OWN_START_TYPES.includes(asWritten(entry).on.type) && asWritten(entry).on.id === cronId) ?? -1;
			if (row === -1) return { ok: true };
			const due = scheduledForMillis(queueJobId);
			return since.after(asWritten(entries[row]), due ?? queuedAt, row, due === null ? SWITCHED_OFF_GRACE_MS : 0) ? { refused: true } : { ok: true };
		}
		const index = job.trigger?.matched?.index;
		const entry = entries?.[index];
		if (!isOff(entry) || !isForgeTriggerOf(entriesAsWritten(entries), asWritten(entry), job)) return { ok: true };
		const at = [job.commentAt, job.replyReceivedAt, queuedAt].find((v) => Number.isSafeInteger(v));
		if (!since.after(asWritten(entry), at, index)) return { ok: true };
		return reply ? { ok: true, off: true } : { refused: true };
	};
}

/**
 * The gate of `run.onlyWhenOff` (issue #1626, `only-when-off.mjs`): `(job, { queueJobId }) => { ok: true, target?, state? } |
 * { refused: true, source, target } | { newer: true }`. Only a run the schedule itself fired is judged, which its id says
 * (`repeat:<id>:<ms>`); one a person or a roadmap started has none. The entry is the live file's, by its id, so a condition
 * taken out of the file since holds nothing back, and one put in holds the runs already in line.
 *
 * `readStates(source)` is the health store's read. Whatever cannot be read says that nobody knows, and the run goes on: a gate that
 * failed closed would hide a red main behind a store that is down. A file a newer release wrote is the caller's to hold.
 */
export function makeCheckOnlyWhenOff({ triggersPath, readStates, fs = nodeFs, now = Date.now, log = () => {} }) {
	return async function checkOnlyWhenOff(job, { queueJobId } = {}) {
		if (typeof triggersPath !== "string" || triggersPath === "" || scheduledForMillis(queueJobId) === null) return { ok: true };
		if (job?.localEvent !== undefined || job?.watch !== undefined) return { ok: true };
		const id = cronJobId(job);
		if (id === null) return { ok: true };
		let doc;
		try {
			const text = fs.readFileSync(triggersPath, "utf8");
			if (triggersFileNewer(text)) return { newer: true };
			doc = parseTriggersDocument(text, triggersPath);
		} catch {
			return { ok: true };
		}
		const cond = entriesAsWritten(doc.triggers).find(({ on }) => on.type === "cron" && on.id === id)?.run.onlyWhenOff;
		if (cond === undefined) return { ok: true };
		let states = null;
		try {
			states = await readStates(cond.source);
		} catch (error) {
			log("only_when_off_unread", { schedule: id, code: typeof error?.code === "string" ? error.code : "error" });
		}
		const judged = judgeOnlyWhenOff(cond, { watchSources: doc.watchSources, states, now: now() });
		return judged.met ? { refused: true, ...cond } : { ok: true, target: cond.target, state: judged.state };
	};
}

/**
 * Detect the version skew `run.waitFor` opens (issue #230), pre-spend, from the worker's own file read, and the
 * same skew for every field in `AUTHORED_NARROWING_FIELDS` (issue #502).
 *
 * The hazard is `DES-TRIGGERS-UNIFIED-FILE`'s widening rule arriving somewhere it has never bitten. Unknown
 * keys DROP, which for every previous field was a harmless no-op: an old parser meeting `run.image` gives
 * you the default image and a job that ran. `waitFor` is the first field whose ABSENCE is destructive -- a
 * receiver below the floor enqueues the job without it and the worker runs it UNHELD, producing a record, a
 * panel row and a log line byte-identical to one that correctly waited. Success is the least detectable
 * failure available, and the whole point of a wait is that running now is the destructive option.
 *
 * `docs/secrets.md`'s answer to the same skew is documentation plus a version floor, and it is not enough
 * here for two reasons: a dropped secret surfaces as a 401 and an agent report that reads wrong, and
 * `doctor` cannot see the receiver's installed version from the worker host, so its warning would fire on
 * every deployment using the feature, forever -- the always-on amber the panel's own design rejects.
 *
 * So the worker checks the authored file itself. It already reads it per job for the one-shot gate, and in
 * the compose topology this read is the authoritative one: the receiver's single-file `:ro` mount pins a
 * dead inode until restart, which is precisely the deployment where the skew bites.
 *
 * FAIL-OPEN throughout, `readDisarmState`'s posture and for its reason: an unreadable or changed file means
 * "run", because a broken read must never wedge every job. Only a positive, identity-confirmed mismatch --
 * this entry authored conditions, this job carries none -- refuses. The one answer that is neither is a file written by
 * a newer pi-dispatch (issue #761): `{ newer: true }`, which the caller turns into a deferral, never a refusal.
 */
/**
 * The authored NARROWING fields the skew check covers besides `waitFor` (issues #502, #501): a `run` key whose absence
 * WIDENS the job, so a service that drops it (a receiver below the version floor, or a current one reading a dead
 * inode through compose's single-file `:ro` mount) turns a narrowed trigger into an unrestricted job that records
 * as a clean run. `authored` says whether the entry in the file carries the field; the job is skewed when it does
 * and the job arrived with the key absent or null. A new field of this class is ONE row here. `waitFor` keeps its
 * own branch below because its refusal counts conditions and has its own reason (`wait-skew`); every row here is
 * refused as `trigger-skew`, naming the field.
 *
 * The job checked must be the job as it ARRIVED (`job.data`), never one the worker filled: the effective job
 * carries the deployment's PI_ALLOWED_MODELS as `models`, which would hide exactly the drop this exists to see.
 * index.mjs hands this check the arrived value.
 */
export const AUTHORED_NARROWING_FIELDS = Object.freeze([
	// A stale producer dropping file delivery starts a paid job without the credential its trigger promised.
	Object.freeze({ key: "secretFiles", authored: (v) => v !== null && typeof v === "object" && Object.keys(v).length > 0 }),
	// A stale producer must not drop the reviewed permission and spend on a contradictory job prompt.
	Object.freeze({ key: "mayMerge", authored: (v) => v === true }),
	// Issue #918: not a narrowing, the `mcp` row's case: a stale receiver dropping the list would enqueue a paid job that
	// cannot reach the device its flow was written against, on a run that records as clean.
	Object.freeze({ key: "privateEndpoints", authored: (v) => Array.isArray(v) && v.length > 0 }),
	Object.freeze({ key: "models", authored: (v) => Array.isArray(v) && v.length > 0 }),
	// A stale receiver dropping the reviewed retry order must not silently disable failover.
	Object.freeze({ key: "fallbackModels", authored: (v) => Array.isArray(v) && v.length > 0 }),
	// Paid auxiliary calls are a separate reviewed grant; dropping it must not silently change a panel's reach.
	Object.freeze({ key: "auxiliaryModels", authored: (v) => Array.isArray(v) && v.length > 0 }),
	Object.freeze({ key: "modelSelection", authored: (v) => v !== undefined }),
	// Issue #501: a trigger's per-job dollar cap. Dropped by a receiver from before #501 (which tolerated the key as
	// unknown), the job would run under the deployment's wider cap, or with none, on a clean record. Any present
	// value counts as authored; whether it is a valid amount is the loader's question, not this one. But for `"none"`
	// (issue #1456), which narrows nothing: a job queued before a person wrote it runs as it would have, under the deployment's
	// cap or none, and refusing it would end work already in line over a change that asks less of it.
	Object.freeze({ key: "maxCostUsd", authored: (v) => v !== undefined && v !== null && !isNoLimit(v) }),
	// Issue #1008: a trigger's list-price allowance for subscription calls. Dropped by a service below the version floor,
	// the job's subscription calls run with no dollar limit at all, on a clean record. Any present value counts as
	// authored; whether it is a valid amount is the loader's question.
	Object.freeze({ key: "maxSubscriptionUsd", authored: (v) => v !== undefined && v !== null }),
	// REQ-MCP-OPERATOR-SERVERS: the MCP servers a trigger's jobs connect. Not a widening when dropped but the same
	// silent outcome: the job runs its flow without the servers it was written against, on a clean record.
	Object.freeze({ key: "mcp", authored: (v) => Array.isArray(v) && v.length > 0 }),
	// REQ-AWAIT-INPUT: the tool a run ends on to wait for a person. Dropped by a receiver from before #625 (which tolerates
	// the key as unknown), the job runs without it: the agent cannot ask, and the record reads like a clean run. Only
	// `true` arms it, and the job data carries it only then, so `false` is nothing authored.
	Object.freeze({ key: "awaitInput", authored: (v) => v === true }),
	// Issue #644: the progress tool and the status comment. Dropped by a receiver from before #644 (which tolerates the
	// keys as unknown), the job runs without the tool or without the comment the trigger promised, on a clean record.
	// Only `true` arms either, and the job data carries each only then, so `false` is nothing authored.
	Object.freeze({ key: "progress", authored: (v) => v === true }),
	Object.freeze({ key: "statusComment", authored: (v) => v === true }),
	// Issue #1328: the tool a run proposes a view of its project with, on `progress`'s terms.
	Object.freeze({ key: "proposeViews", authored: (v) => v === true }),
	// Issue #645: durable runs. Dropped by a receiver from before #645 (which tolerates the key as unknown), a run the
	// worker loses fails instead of continuing from its checkpoint, the opposite of what the trigger promised. Only
	// `true` arms it, and the job data carries it only then, so `false` is nothing authored.
	Object.freeze({ key: "recover", authored: (v) => v === true }),
	// Issue #646: steering a running job. Dropped by a receiver from before #646 (which tolerates the key as unknown), the
	// run starts with no inbox, so an operator's steering message is refused as for an unarmed job while the trigger
	// promised it would be heard. Only `true` arms it, and the job data carries it only then, so `false` is nothing
	// authored.
	Object.freeze({ key: "steer", authored: (v) => v === true }),
	// Issue #800: what a trigger's jobs do not load and which tools they lose. Dropped by a service below the version floor, or a
	// current one reading a dead inode through compose's single-file mount, the job loads what the file takes away and keeps the
	// tool, on a clean record.
	Object.freeze({ key: "excludeExtensions", authored: (v) => Array.isArray(v) && v.length > 0 }),
	Object.freeze({ key: "excludeExtensionTools", authored: (v) => Array.isArray(v) && v.length > 0 }),
	// Issue #888: a trigger's limits. Dropped by a service below the version floor, the job runs under the deployment's
	// limits, which for a ceiling the trigger set is a longer run than the file allows, on a clean record. Any present
	// value counts as authored; whether it is in range is the loader's question.
	Object.freeze({ key: "idleTimeoutMinutes", authored: (v) => v !== undefined && v !== null }),
	Object.freeze({ key: "stallTimeoutMinutes", authored: (v) => v !== undefined && v !== null }),
	Object.freeze({ key: "maxMinutes", authored: (v) => v !== undefined && v !== null }),
]);

export function makeCheckWaitSkew({ triggersPath, fs = nodeFs }) {
	// Cached by mtime, unlike `checkOnceSpent` which re-reads every time. The difference is which jobs each
	// one runs for: the one-shot check is gated on `matched.once === true`, so it is rare by construction and
	// its comment can call one read cheap. This one has to look at EVERY forge job, because the whole point
	// is to catch a job that arrived WITHOUT the field, and there is nothing on such a job to narrow by. So a
	// stat replaces a read-and-parse on the hot path. The residual is millisecond mtime granularity: two
	// writes inside one millisecond would serve a stale parse for one job, which fails OPEN like every other
	// uncertainty here.
	let cache = null; // { mtimeMs, size, triggers, newer }
	// `{ triggers, newer }`: the raw entries (null when unreadable), and whether the file was written by a newer
	// pi-dispatch (issue #761), judged by the loader's one rule (`triggersFileNewer`).
	const read = () => {
		try {
			const st = fs.statSync?.(triggersPath);
			if (cache && st && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache;
			const text = fs.readFileSync(triggersPath, "utf8");
			const raw = JSON.parse(text);
			const triggers = Array.isArray(raw?.triggers) ? raw.triggers : null;
			// The TEXT, so a duplicate `version` is broken here as it is to the loader, never newer.
			const newer = triggersFileNewer(text);
			if (st) cache = { mtimeMs: st.mtimeMs, size: st.size, triggers, newer };
			return { triggers, newer };
		} catch {
			cache = null;
			return { triggers: null, newer: false };
		}
	};

	// STRICT, like `waitFor` since #230 (PR #536's review, round 3): a job whose authored entry carries a narrowing
	// field it arrived without is refused, even when the operator ADDED that field after the job was queued. A
	// fail-open fenced on the file's mtime was tried and removed: ANY later write of the file (the worker's own
	// one-shot disarm, a console edit, a touch, an `rsync -t` mtime in the future) reopened the hole for every job.
	// Refusing a job queued before the edit is the safe direction, and its comment says to re-run it.
	return async function checkWaitSkew(job) {
		if (typeof triggersPath !== "string" || triggersPath === "") return { ok: true };
		// Cron and CLI jobs carry no matched index, and cannot carry `waitFor` at all.
		const index = job?.trigger?.matched?.index;
		if (!Number.isInteger(index)) return { ok: true };
		// Issue #761: read BEFORE the arrived-everything shortcut below, because a file written by a newer pi-dispatch may
		// author a narrowing field this build has no row for, which no job field can show missing. Not fail-open: the
		// caller defers the job (`{ newer: true }`) until a build that reads the file. The read is the cached stat.
		const file = read();
		if (file.newer) return { newer: true };
		// The field arrived. Whether its conditions are SATISFIED is the gate's business, not this check's.
		const waitArrived = Array.isArray(job?.waitFor) && job.waitFor.length > 0;
		// Issue #1309 part 3: a follow-up is queued by the worker, without its trigger's merge permission on purpose
		// (`followUpJobFields`): nothing dropped it, and a job without it can do less, never more. Nor did anything drop it of a
		// task a person gave options of its own (issue #1358, `newTaskJobFields`). Nor of a fork (issue #1619): it is queued with one model
		// of its trigger's pool and without the pool, which `forkPolicy` holds as it was previewed (fork-policy.mjs).
		const onPurpose = (key) => (key === "mayMerge" && (job?.followUp !== undefined || job?.newTask?.options !== undefined)) || (key === "modelSelection" && job?.fork !== undefined);
		const missing = AUTHORED_NARROWING_FIELDS.filter((row) => (job?.[row.key] === undefined || job[row.key] === null) && !onPurpose(row.key));
		if (waitArrived && missing.length === 0) return { ok: true };

		const triggers = file.triggers;
		if (triggers === null) return { ok: true };
		const entry = triggers[index];
		const authored = entry?.run?.waitFor;
		const waitSkewed = !waitArrived && Array.isArray(authored) && authored.length > 0;
		const dropped = missing.find((row) => row.authored(entry?.run?.[row.key]));
		if (!waitSkewed && dropped === undefined) return { ok: true };

		// The identity guard readDisarmState keeps, and WIDER than flow alone. `triggerIndex` is a RAW array
		// position, so an insertion, a reorder, or a stray `triggers.json` at the worker's cwd can all put a
		// different trigger here -- and two rules sharing a flow are indistinguishable on flow alone, which
		// made a false refusal reachable by ordinary editing. The reading is the one every pre-spend check shares
		// (`isForgeTriggerOf`, issue #933): it used to be this check's own, strict on `on.type` and on flow, so a
		// GitLab merge request job a label matched and a comment job routed to another trigger's flow never
		// matched, and for them a dropped field never refused. It also compares the matched action, label and
		// phrase, which can only send more jobs to "run".
		//
		// Every mismatch folds to "run", never to a refusal: the true answer to "is this job missing
		// conditions someone wrote for it?" is then unknown, and unknown must not refuse a paid delivery.
		if (!isForgeTriggerOf(triggers, entry, job)) return { ok: true };

		if (waitSkewed) return { skewed: true, conditions: authored.length };
		return { skewed: true, field: dropped.key };
	};
}

/**
 * The entries a job's `queuedBy` is looked up among (`queuedByRows`, issue #1542): the file's, as the loader reads them, each at its
 * own row and as it was written, off or on. The loader keeps nothing of a spent one-shot, whose own job may still be in line, so
 * that mark is left out before it reads. Throws where the file does not load.
 */
export function queuedByEntries(text, path, parse = parseTriggers) {
	const raw = JSON.parse(text);
	for (const entry of Array.isArray(raw?.triggers) ? raw.triggers : []) if (entry?.on) delete entry.on.disarmed;
	return entriesAsWritten(parse(JSON.stringify(raw), path));
}

/**
 * Whether the automation that queued a job was deleted since (issue #1542): `(job, { queuedAt }) => { ok } | { gone } | { newer }`,
 * read from the live file at pickup. A forge job says what queued it (`queuedBy`), and `queuedByRows` looks for that entry on every
 * row; a schedule's job is its id's, which a file holds once. One queued before jobs said it goes on as it always did, and so does
 * every job of an entry that was only edited. A watch rule's and a local event's jobs are held to their rule by their own runtimes.
 *
 * GONE ONLY WHERE THE FILE WAS WRITTEN AFTER THE JOB WAS ASKED FOR. A machine that shares the queue may hold an older copy of the
 * file, without an automation that another machine has just been given: to that copy the automation was never there, and refusing
 * would end good work. So the row's absence counts only in a file written since, by the file's own time. What that leaves is a job
 * a receiver queued by rules it had not read again yet, after the row was gone: it runs, as it did.
 *
 * ASKED FOR, not queued: a comment kept while a run was parking or went on (`replyReceivedAt`, `commentAt`) and a run that goes on
 * after a lost worker (`recoveryOfCreatedAt`) are older than their job.
 *
 * Whatever this cannot tell (no file, one that does not load, no time) runs, as the skew check does; a file a newer release wrote
 * is `{ newer }`, which the caller holds the job for.
 */
export function makeCheckAutomationGone({ triggersPath, fs = nodeFs, parseTriggers: parse = parseTriggers }) {
	let cache = null; // { mtimeMs, size, entries, newer }, the skew check's cache and for its reason: every job asks
	const read = () => {
		// A preview's file is one nobody wrote yet, with no time of its own: written now, so after every job in line.
		const st = fs.statSync?.(triggersPath) ?? { mtimeMs: Number.POSITIVE_INFINITY };
		if (cache !== null && Number.isFinite(st.mtimeMs) && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache;
		const text = fs.readFileSync(triggersPath, "utf8");
		if (triggersFileNewer(text)) return { newer: true };
		cache = { mtimeMs: st.mtimeMs, size: st.size, entries: queuedByEntries(text, triggersPath, parse) };
		return cache;
	};
	return async function checkAutomationGone(job, { queuedAt } = {}) {
		if (typeof triggersPath !== "string" || triggersPath === "") return { ok: true };
		const cronId = job?.localEvent === undefined && job?.watch === undefined ? cronJobId(job) : null;
		if (cronId === null && job?.queuedBy === undefined) return { ok: true };
		try {
			const file = read();
			if (file.newer === true) return { newer: true };
			const rows = cronId === null ? queuedByRows(file.entries, job) : null;
			const stands = cronId === null ? rows === null || rows.same.length + rows.edited.length > 0 : file.entries.some((entry) => entry.on.type === "cron" && entry.on.id === cronId);
			if (stands) return { ok: true };
			const asked = [queuedAt, job.commentAt, job.replyReceivedAt, job.recoveryOfCreatedAt].filter((v) => Number.isSafeInteger(v));
			return asked.length > 0 && file.mtimeMs > Math.min(...asked) ? { gone: true } : { ok: true };
		} catch {
			return { ok: true };
		}
	};
}

/**
 * Issue #505: `(job) => boolean`, whether the LIVE triggers file still flags the job's cron trigger
 * `run.portfolio: true`. A portfolio job is queued with the flag on its data (a scheduler tick, or
 * `pi-dispatch run --trigger`), and the flag is budget authority, so the data alone is never trusted: the operator
 * removing the flag from the reviewed file must take effect for a job already queued.
 *
 * The same file the one-shot checks read (`PI_TRIGGERS_FILE`, else `./triggers.json` in the worker's working
 * directory), parsed by the shared validator rather than read raw, because the answer gives authority and an entry
 * the loader would refuse grants none. Found by the cron id, which the loader keeps unique, never by an index, and then
 * held to the job: the entry's `folder`, `flow`, `command` and `task` must equal the job's. An id is a name, and a
 * name can be reused: a job queued from an old entry must not borrow the flag of a different entry that took its id
 * later (review of PR #575). Every doubt (no path, no file, a file that does not parse, no cron entry with that id, an
 * entry that is not the one the job came from) answers false: the job then runs as an ordinary cron job, the direction
 * that grants nothing. Never throws. An automation that is switched off (issue #1359) keeps what it grants for the runs it
 * started before, here and in every check below that asks the live file: off says what starts, never what a run may do.
 */
/**
 * Issue #1254: the project a job's cron trigger still keeps the roadmap of (`run.roadmap.project`), read from the LIVE
 * file as the portfolio flag is (`makeCheckPortfolioFlag`'s rules: found by the cron id, held to the job's folder, flow,
 * command and task), or null for every doubt, the direction that grants nothing. Never throws.
 */
export function makeCheckRoadmapFlag({ triggersPath, fs = nodeFs }) {
	return function checkRoadmapFlag(job) {
		const id = job?.trigger?.id;
		if (typeof triggersPath !== "string" || triggersPath === "" || typeof id !== "string") return null;
		try {
			const entry = entriesAsWritten(parseTriggers(fs.readFileSync(triggersPath, "utf8"), triggersPath)).find((t) => t.on.type === "cron" && t.on.id === id);
			const project = entry?.run?.roadmap?.project;
			if (typeof project !== "string") return null;
			return ["folder", "flow", "command", "task"].every((k) => entry.run[k] === job[k]) ? project : null;
		} catch {
			return null;
		}
	};
}

export function makeCheckPortfolioFlag({ triggersPath, fs = nodeFs }) {
	return function checkPortfolioFlag(job) {
		const id = job?.trigger?.id;
		if (typeof triggersPath !== "string" || triggersPath === "" || typeof id !== "string") return false;
		try {
			const entry = entriesAsWritten(parseTriggers(fs.readFileSync(triggersPath, "utf8"), triggersPath)).find((t) => t.on.type === "cron" && t.on.id === id);
			if (entry?.run?.portfolio !== true) return false;
			return ["folder", "flow", "command", "task"].every((k) => entry.run[k] === job[k]);
		} catch {
			return false;
		}
	};
}

/**
 * The private endpoints a job may still reach (issue #918, `REQ-PRIVATE-ENDPOINTS`): `(job, { queueJobId }) => answer`,
 * read from the LIVE triggers file before every attempt, recovery included, with no last good copy, `makeCheckMergePolicy`'s
 * posture for the same reason: a grant widens what a job reaches, so withdrawing one must take effect at the next start,
 * and a queued job must never keep what its trigger stopped saying.
 *
 * The job's entry is the one that queued it, by that trigger's identity and never by position alone (an entry deleted
 * above it moves another trigger to its index, and that trigger's grant is not this job's):
 *   - a forge job: the entry at `trigger.matched.index`, of the job's kind and `on.type` (GitLab's label match on a merge
 *     request rule included), dispatching the job's flow or command (a comment trigger may dispatch another forge
 *     trigger's flow), and still holding the action, label or phrase the job matched: the identity every pre-spend
 *     check shares (`isForgeTriggerOf`, issue #933);
 *   - a local event job: the local entry with its `on.id` and `on.forge`, and the job's folder, command and worker;
 *   - a cron or manual job: the cron entry with its `on.id`, and the job's folder, flow, command and task, the identity
 *     the secret bundle's lookup uses (cron, local event and watch ids are separate namespaces).
 * A one-shot that this same queue job spent on an earlier attempt (`on.disarmed.jobId`) is read as it was before the
 * disarm, so the job's own retry keeps its grant; a disarm by any other job, or by hand, withdraws it.
 * Every id the job carries must still be named by that entry's `run.privateEndpoints`; an id the entry adds since is not
 * granted to a job queued before it.
 *
 * Answers: `{ ok: true, ids }` (ids are the job's own, `[]` for a job that carries none); `{ refused:
 * "private-endpoint-withdrawn" }` when no entry is that trigger any more or it no longer names an id, or the job carries
 * a list with no trigger to grant it; `{ newer: true }` for a file a newer pi-dispatch wrote (the job waits for this
 * host's upgrade); `{ unreadable: true }` when the file cannot be read or does not validate now (the job is retried,
 * never run on a grant nobody can confirm).
 */
export function makeCheckPrivateEndpoints({ triggersPath, fs = nodeFs } = {}) {
	return function checkPrivateEndpoints(job, { queueJobId } = {}) {
		const ids = job?.privateEndpoints;
		if (ids === undefined) return { ok: true, ids: [] };
		if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === "string" && id !== "")) return { refused: "private-endpoint-withdrawn" };
		const matched = job?.trigger?.matched;
		const localEvent = job?.kind === "local" && validLocalEvent(job.localEvent) ? job.localEvent : null;
		const cronId = localEvent === null ? cronJobId(job) : null;
		const forge = job?.kind !== "local" && Number.isSafeInteger(matched?.index) && matched.index >= 0;
		if (!forge && localEvent === null && cronId === null) return { refused: "private-endpoint-withdrawn" };
		if (typeof triggersPath !== "string" || triggersPath === "") return { refused: "private-endpoint-withdrawn" };
		let text;
		try {
			text = fs.readFileSync(triggersPath, "utf8");
		} catch (error) {
			return error?.code === "ENOENT" ? { refused: "private-endpoint-withdrawn" } : { unreadable: true };
		}
		let entries;
		try {
			entries = entriesAsWritten(parseTriggersDocument(text, triggersPath).triggers);
		} catch (error) {
			return error?.newer === true ? { newer: true } : { unreadable: true };
		}
		// A one-shot this same job spent: read as before the disarm, only after the original document validated, and only
		// for this queue job's own disarm.
		if (typeof queueJobId === "string" && queueJobId !== "") {
			const raw = JSON.parse(text);
			const own = Array.isArray(raw?.triggers) ? raw.triggers.filter((t) => t?.on?.disarmed?.jobId === queueJobId) : [];
			if (own.length > 0) {
				for (const t of own) delete t.on.disarmed;
				try {
					entries = entriesAsWritten(parseTriggersDocument(JSON.stringify(raw), triggersPath).triggers);
				} catch {
					return { refused: "private-endpoint-withdrawn" };
				}
			}
		}
		let entry;
		if (forge) {
			const candidate = entries[matched.index];
			if (isForgeTriggerOf(entries, candidate, job)) entry = candidate;
		} else if (localEvent !== null) {
			entry = entries.find((t) => t?.run?.kind === "local" && t?.on?.id === localEvent.id && t.on.forge === localEvent.forge && ["folder", "command", "worker"].every((key) => t.run?.[key] === job[key]));
		} else {
			entry = entries.find((t) => isCronTriggerOf(t, job));
		}
		const named = Array.isArray(entry?.run?.privateEndpoints) ? entry.run.privateEndpoints : [];
		return ids.every((id) => named.includes(id)) ? { ok: true, ids: [...ids] } : { refused: "private-endpoint-withdrawn" };
	};
}

/**
 * The worker's read of the project secret bundles (issue #704, INT-TRIGGERS-FILE-CONTRACT `secretBundles`):
 * `(job, { project }) => answer`, from the SAME file the one-shot, skew and portfolio checks read
 * (`PI_TRIGGERS_FILE`, else `./triggers.json` in the worker's working directory).
 *
 * THE WORKER READS THE BINDING ITSELF, never the receiver, and that is the design rather than a shortcut. A
 * bundle is not a field of a trigger: it applies to every job of a project, cron and forge alike, so there is no
 * job field a receiver could carry it in. And a field the receiver carried would be droppable by a receiver
 * older than it (the `AUTHORED_NARROWING_FIELDS` class), while a binding the worker reads cannot be dropped or
 * forged by any receiver. `run.secretBundle: false` is read here for the same reason, from the entry the job came
 * from, so the opt-out needs no receiver floor either.
 *
 * Answers, and why each is its own:
 *   - `{ none: true }`: no bundle names this project, or the job has no project. Every other job of the deployment.
 *   - `{ id, bundle, optedOut, entry }`: the project's bundle, and whether the job's trigger opted out.
 *     `entry` is `"cron"`, `"forge"` or null (a job with no trigger: the processor skips it as `manual` anyway).
 *   - `{ id, bundle, triggerChanged: true }`: the job came from a trigger, and no entry in the file is that
 *     trigger any more, so whether it opted out is UNKNOWN. The processor refuses rather than guessing: granting
 *     would widen a job whose trigger may have said `false`, and running without would be a job missing the
 *     environment its project grants. The refusal says to re-run it, the skew check's posture.
 *   - `{ unreadable }`: the file has never been read and validated in this process, and cannot be now, and the job
 *     HAS a project. The processor retries such a job (never refuses it, never runs it without its bundle).
 *
 * THE LAST GOOD READ (issue #704 review round 1), the receiver's posture toward its own triggers. A file that cannot be
 * read or does not validate NOW is answered from the last version that did, logged once per failure reason
 * (`secret_bundles_last_good`), so an operator's broken save neither drops a bundle silently (a host that declares no
 * bundle profile used to run a bundled job without it and say nothing) nor refuses jobs that can never be repaired by
 * a retry (a host that declares one used to refuse every trigger job, project-less ones included, and a refused
 * webhook delivery is gone). Only a process that has NEVER had a good read retries, and only a job with a project:
 * which bundle it would hold is then unknowable, while a job in no project can hold none.
 *
 * A MISSING file (ENOENT) depends on the host (review round 2). On a host that declares a bundle profile
 * (`bundlesDeclared()`), it is a failure like any other: such a host means to serve bundles, and a missing file there
 * is a misconfiguration (a wrong `PI_TRIGGERS_FILE`, a file not copied to this host) that must not run a bundled
 * project's jobs without their environment, so it falls back to the last good read, else retries. On a host that
 * declares NONE it is a good read of no bundles, the overlay's rule for a missing settings file: such a host could
 * serve no bundle anyway, and every host without a triggers file would otherwise retry every project job forever.
 * The residual is named (DES-PROJECT-SECRET-BUNDLES): a host with neither a bundle profile nor the file runs a
 * bundled project's job without the bundle, and doctor warns on a multi-host worker with projects and no file.
 *
 * Parsed with the shared validator (`parseTriggersDocument`), so a file the receiver would refuse is one this
 * refuses too, and cached by mtime and size, `makeCheckWaitSkew`'s hot-path rule: this runs for every job.
 *
 * The identity of the job's entry is checked on the RAW entries, never the normalized ones, because the loader
 * collapses a DISARMED one-shot to a sentinel and a retry of the very job that spent it would otherwise read as a
 * changed trigger. A cron job is found by its id and must agree on folder, flow, command and task
 * (`makeCheckPortfolioFlag`'s rule); a forge job by its matched index, through the identity every pre-spend check
 * shares (`isForgeTriggerOf`, issue #933): kind, `on.type` (a GitLab merge request a label matched included), command,
 * flow (a comment trigger's phrase may name another trigger's flow, `<phrase> <flow>`, without changing which entry
 * authorized it) and the action, label or phrase the job matched.
 */
export function makeFindSecretBundle({ triggersPath, fs = nodeFs, log = () => {}, bundlesDeclared = () => false }) {
	let cache = null; // { mtimeMs, size } of the text `lastGood` came from
	let lastGood = null; // { entries, bundles }
	let failing = null; // the failure reason last logged, so a broken file logs once, not once per job
	const fail = (why) => {
		cache = null;
		if (failing !== why) {
			failing = why;
			log("secret_bundles_last_good", { why, kept: lastGood !== null });
		}
		return lastGood ?? { unreadable: why };
	};
	const good = (doc, st) => {
		lastGood = doc;
		failing = null;
		cache = st ? { mtimeMs: st.mtimeMs, size: st.size } : null;
		return doc;
	};
	// No file: no bundles on a host that declares none, a failure on one that declares any (see above).
	const missing = () => {
		let declared = false;
		try {
			declared = bundlesDeclared() === true;
		} catch {
			declared = false;
		}
		return declared ? fail("absent") : good({ entries: [], bundles: {} }, null);
	};
	const read = () => {
		if (typeof triggersPath !== "string" || triggersPath === "") return missing();
		let st = null;
		try {
			st = fs.statSync?.(triggersPath) ?? null;
		} catch (err) {
			if (err?.code === "ENOENT") return missing();
			return fail(typeof err?.code === "string" ? err.code : "read-error");
		}
		if (cache && lastGood && st && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return lastGood;
		let text;
		try {
			text = fs.readFileSync(triggersPath, "utf8");
		} catch (err) {
			if (err?.code === "ENOENT") return missing();
			return fail(typeof err?.code === "string" ? err.code : "read-error");
		}
		try {
			const { secretBundles } = parseTriggersDocument(text, triggersPath);
			return good({ entries: JSON.parse(text).triggers, bundles: secretBundles }, st);
		} catch {
			return fail("invalid");
		}
	};

	return function findSecretBundle(job, { project = null } = {}) {
		if (typeof project !== "string" || project === "") return { none: true };
		const doc = read();
		if (doc.unreadable !== undefined) return doc;
		const id = Object.keys(doc.bundles).find((key) => doc.bundles[key].project === project);
		if (id === undefined) return { none: true };
		const bundle = doc.bundles[id];
		const trigger = job?.trigger;
		if (trigger === undefined || trigger === null) return { id, bundle, optedOut: false, entry: null };
		const entries = Array.isArray(doc.entries) ? doc.entries : [];
		const matched = trigger.matched;
		let raw;
		let entry;
		if (validLocalEvent(job.localEvent)) {
			entry = "local-event";
			const candidate = entries.find((t) => t?.on?.id === job.localEvent.id && t.on.forge === job.localEvent.forge && t.run?.kind === "local");
			if (candidate && ["folder", "command", "worker"].every((key) => candidate.run?.[key] === job[key])) raw = candidate;
		} else if (Number.isInteger(matched?.index)) {
			entry = "forge";
			// The shared reading (issue #933). Its own used to be strict on `on.type`, so a GitLab merge request job a
			// label matched found no entry and was refused as a changed trigger, every time, in any bundled project.
			const candidate = entries[matched.index];
			if (isForgeTriggerOf(entries, candidate, job)) raw = candidate;
		} else if (cronJobId(job) !== null) {
			entry = "cron";
			raw = entries.find((t) => isCronTriggerOf(t, job));
		}
		if (raw === undefined) return { id, bundle, triggerChanged: true };
		return { id, bundle, optedOut: raw.run?.secretBundle === false, entry };
	};
}

/**
 * Issue #1008: `(job) => boolean`, whether the trigger that queued `job` sets `run.quotaReserve: true` in the LIVE triggers
 * file, the one flag that lets a job start while its Claude subscription account stands at or above the deployment's quota
 * reserve (`PI_QUOTA_RESERVE_PERCENT`, subscription-runtime.mjs). Asked only for a job the reserve would hold.
 *
 * READ HERE, NEVER CARRIED ON THE JOB. The flag is quota authority, so it is read from the reviewed file at pickup, the
 * rule `run.portfolio` (`makeCheckPortfolioFlag`) and `run.privateEndpoints` (`makeCheckPrivateEndpoints`) keep for the
 * authority each grants: taking the flag off holds a job already queued. And no receiver, poller, outbox or console copy
 * carries it, so none can drop it, and every later attempt of the job (a retry, a parked reply, a recovery) finds it by
 * the trigger the job came from.
 *
 * That trigger is found by the identity the secret bundle lookup uses (`makeFindSecretBundle`), on the RAW entries, so a
 * disarmed one-shot's own retry still finds its entry: a local event job by its `on.id`, `on.forge`, folder, command
 * and worker; a forge job by its matched index through `isForgeTriggerOf` (issue #933); a cron or manual job by its cron
 * id, folder, flow, command and task.
 *
 * Every doubt answers false: no path, no file, a file the shared validator refuses or a newer pi-dispatch wrote, a job
 * with no trigger, no entry that is the job's. The job then waits for its window to drop below the reserve or reset,
 * the direction that spends nothing. Never throws. Cached by mtime and size, `makeCheckWaitSkew`'s rule, since a held
 * job asks again every few minutes.
 */
export function makeCheckQuotaReserve({ triggersPath, fs = nodeFs } = {}) {
	const entryOf = makeLiveTriggerEntry({ triggersPath, fs });
	return function checkQuotaReserve(job) {
		return entryOf(job)?.run?.quotaReserve === true;
	};
}

/**
 * Issue #1847: `(job) => string[] | null`, the helpers the job's own trigger lets it go without (`run.optionalModels`), read live and found as
 * `makeCheckQuotaReserve` says. Null where that trigger has no such list, or the job has no trigger: the machine's own list then counts
 * (`PI_OPTIONAL_MODELS`). A doubt about WHICH trigger it is, or what it says, answers an empty list: then every helper is needed, as a person may have said there.
 */
export function makeFindOptionalModels({ triggersPath, fs = nodeFs } = {}) {
	const entryOf = makeLiveTriggerEntry({ triggersPath, fs });
	return function findOptionalModels(job) {
		if (job?.trigger === null || typeof job?.trigger !== "object") return null;
		const entry = entryOf(job);
		if (entry === null) return [];
		const own = entry.run?.optionalModels;
		return own === undefined ? null : Array.isArray(own) ? own.filter((ref) => typeof ref === "string") : [];
	};
}

/**
 * `(job) => entry | null`: the RAW entry of the live triggers file that queued `job`, or null on every doubt. The one
 * lookup the worker's live reads of a hand-set `run` flag share (`makeCheckQuotaReserve`, `makeCheckRetainSandbox`), so
 * the two cannot come to disagree on which trigger a job is of.
 *
 * By the trigger's identity, never by position alone (`makeCheckQuotaReserve` says each rule): a local event job by its
 * `on.id`, `on.forge`, folder, command and worker; a forge job by its matched index through `isForgeTriggerOf`; a cron
 * job, and one `pi-dispatch run --trigger` fired by hand, by its cron id, folder, flow, command and task. Null for no
 * path, no file, a file the shared validator refuses or a newer pi-dispatch wrote, a job with no trigger, and no entry
 * that is the job's (deleted, or edited since the job was queued). Never throws.
 *
 * Cached by the file's mtime and size, so the live read goes by those two: an edit that changes neither (the same
 * length, with the time put back) is not seen by this worker until a later edit changes one of them, or it restarts.
 */
function makeLiveTriggerEntry({ triggersPath, fs = nodeFs } = {}) {
	const entriesOf = makeLiveEntries({ triggersPath, fs });
	return function liveTriggerEntry(job) {
		const trigger = job?.trigger;
		if (trigger === null || typeof trigger !== "object") return null;
		const entries = entriesOf();
		if (entries === null) return null;
		return rawEntryOfJob(entries, job);
	};
}

/**
 * `(job) => { ok, allow, mark }`: the hosts the job's automation allows in the LIVE triggers file (`run.egress.allow`, issue #1416), for
 * as long as the job runs. `ok: false` where the file could not be read as one (none, broken mid-edit, a newer pi-dispatch's): the
 * caller then keeps what the job has rather than cut its hosts, and a job that starts has none. An entry that is gone or no longer
 * the job's allows nothing. `mark` is what a refusal keeps of that entry (`automationMark`), null where it is not certain that the
 * entry is the job's: none is, or another one of the file matches the job as well, so a row that moved could be either. Never throws.
 *
 * WHAT THE JOB ITSELF SAYS DECIDES FIRST (issue #1875, `queuedBy` of #1542): two automations may share a skill and an event, as where a
 * review starts a run, and only that tells them apart. Where it is gone for certain nothing stands in for it. Where one
 * of the file could still be it (`queuedEntryOf`), the row the job matched answers for the hosts as before, and its mark is null.
 */
export function makeTriggerEgress({ triggersPath, fs = nodeFs } = {}) {
	const read = makeLiveDocument({ triggersPath, fs });
	return function triggerEgress(job) {
		const file = read();
		if (file === null) return { ok: false, allow: [], mark: null };
		const { entries } = file;
		const queued = queuedEntryOf(file, job);
		const entry = queued?.sure ? queued.entry : job?.trigger === null || typeof job?.trigger !== "object" ? null : rawEntryOfJob(entries, job);
		const allow = entry?.run?.egress?.allow;
		const alone = entry !== null && (queued?.sure ?? (triggerIdentityOf(job) !== "forge" || entries.filter((other) => isForgeTriggerOf(entries, other, job)).length === 1));
		return { ok: true, allow: (Array.isArray(allow) ? allow : []).map((host) => String(host).toLowerCase()), mark: alone ? automationMark(entry) : null };
	};
}

/**
 * What a forge `job` says of the entry that queued it (`queuedByRows`), or null for a job that does not say (an older one): `{ entry, sure }`.
 * `entry` is its RAW entry where that is certain, null where it is gone or runs something else by now, and `undefined` where more than one may
 * be it, or one that only looks like it: the row the job matched then answers for its hosts, as it did for every job before #1875, so they can be another
 * automation's where the file changed since the job was queued. Nothing is said to be it then: what such a job was refused counts for no automation.
 */
function queuedEntryOf({ entries, written }, job) {
	const rows = triggerIdentityOf(job) === "forge" ? queuedByRows(written, job) : null;
	if (rows === null) return null;
	if (rows.same.length === 1) return { entry: entries[rows.same[0]], sure: true };
	if (rows.same.length === 0 && rows.edited.length === 0) return { entry: null, sure: true };
	if (rows.sure !== true || rows.edited.length !== 1) return { entry: undefined, sure: false };
	const entry = entries[rows.edited[0]];
	return { entry: isForgeTriggerOf(entries, entry, job) ? entry : null, sure: true };
}

/** `() => entries | null`: the live file's RAW entries, through the shared validator, null on every doubt. Never throws. */
function makeLiveEntries({ triggersPath, fs = nodeFs } = {}) {
	const read = makeLiveDocument({ triggersPath, fs });
	return () => read()?.entries ?? null;
}

/** The same with `written` beside the raw `entries`: each as the shared loader reads it, on or off, at the same place. */
function makeLiveDocument({ triggersPath, fs = nodeFs } = {}) {
	let cache = null; // { mtimeMs, size, doc }
	return () => {
		if (typeof triggersPath !== "string" || triggersPath === "") return null;
		try {
			const st = fs.statSync?.(triggersPath) ?? null;
			if (cache && st && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.doc;
			const text = fs.readFileSync(triggersPath, "utf8");
			const parsed = parseTriggersDocument(text, triggersPath);
			const raw = JSON.parse(text).triggers;
			const doc = Array.isArray(raw) ? { entries: raw, written: entriesAsWritten(parsed.triggers) } : null;
			cache = st ? { mtimeMs: st.mtimeMs, size: st.size, doc } : null;
			return doc;
		} catch {
			cache = null;
			return null;
		}
	};
}

/**
 * Issue #1242: `({ job, triggerIndex, roadmap }) => boolean`, whether the trigger a request came from leaves its project's council
 * out (`run.council: false`) in the LIVE triggers file. Asked when a run parks, of its `job`, and again before the council starts, of
 * the job the request would resume, of the entry a question names by its index, or of the trigger that keeps the roadmap of the
 * project `roadmap`, so a switch turned off while a council waits ends it. Never throws.
 *
 * BY THE ENTRY'S PLACE OR ITS CRON ID, not by the job's whole identity, so that a run a trigger's run started counts as the
 * trigger's: it runs a flow of its own, and would find no entry. Where the file was reordered since the job was queued, another
 * entry answers for it, as it does for what an approval and a question still ask of their trigger at the same moment.
 *
 * False on every other doubt: no path and no file (a fleet host whose jobs come from the queue may have neither), a job with no
 * trigger, no such entry. The host that picks the council up asks again, and it reads that file to judge the request at all.
 */
export function makeCheckCouncilOff({ triggersPath, fs = nodeFs } = {}) {
	const entriesOf = makeLiveEntries({ triggersPath, fs });
	return function councilOff({ job = null, triggerIndex = null, roadmap = null } = {}) {
		const entries = entriesOf();
		if (entries === null) return false;
		if (roadmap !== null) return entries.some((t) => t?.run?.roadmap?.project === roadmap && t.run.council === false);
		const index = triggerIndex ?? job?.trigger?.matched?.index;
		const entry = Number.isSafeInteger(index) ? entries[index] : entries.find((t) => OWN_START_TYPES.includes(t?.on?.type) && typeof t.on.id === "string" && t.on.id === job?.trigger?.id);
		return entry?.run?.council === false;
	};
}

/**
 * The RAW entry of `entries` that queued `job`, or null: the one identity rule the worker's live reads of a trigger share
 * (`makeLiveTriggerEntry`, `makeFindLocks`). A local event job by its `on.id`, `on.forge`, folder, command and worker; a
 * forge job by its matched index through `isForgeTriggerOf`; a cron job, and one fired by hand, by its cron id, folder,
 * flow, command and task. Raw, so a disarmed one-shot's own retry still finds its entry. Never throws for an entry list.
 */
function rawEntryOfJob(entries, job) {
	const identity = triggerIdentityOf(job);
	let entry;
	if (identity === "local-event") {
		entry = entries.find((t) => t?.run?.kind === "local" && t?.on?.id === job.localEvent.id && t.on.forge === job.localEvent.forge && ["folder", "command", "worker"].every((key) => t.run?.[key] === job[key]));
	} else if (identity === "forge") {
		const candidate = entries[job.trigger.matched.index];
		if (isForgeTriggerOf(entries, candidate, job)) entry = candidate;
	} else if (identity === "cron") {
		entry = entries.find((t) => isCronTriggerOf(t, job));
	}
	return entry ?? null;
}

/**
 * Which identity `rawEntryOfJob` finds a job's entry by: `"local-event"`, `"forge"` (a matched index), `"cron"` (a cron id,
 * a schedule's tick or a run fired by hand), or null for a job that is no trigger's run at all (a manual folder run, a
 * merge gate step, a dispatcher decision), which has no entry to find and so none that could have changed.
 */
function triggerIdentityOf(job) {
	const trigger = job?.trigger;
	if (trigger === null || typeof trigger !== "object") return null;
	if (job.kind === "local" && validLocalEvent(job.localEvent)) return "local-event";
	if (job.kind !== "local" && Number.isSafeInteger(trigger.matched?.index) && trigger.matched.index >= 0) return "forge";
	if (cronJobId(job) !== null) return "cron";
	return null;
}

/**
 * Issue #1394: every lock a triggers file names, `Map<name, [{ index, type }]>` in file order (the triggers naming each,
 * by row index and `on.type`), through the shared parser. `null` for no path, no file, or a file that does not load: the
 * boot sweep, `pi-dispatch triggers check` and doctor each say what they do then. Never throws.
 */
export function declaredLocks({ triggersPath, fs = nodeFs } = {}) {
	if (typeof triggersPath !== "string" || triggersPath === "") return null;
	try {
		const locks = new Map();
		// Of automations that are off too (issue #1359): their jobs still in line hold and wait for these.
		entriesAsWritten(parseTriggers(fs.readFileSync(triggersPath, "utf8"), triggersPath)).forEach((t, index) => {
			for (const name of declaredRunLocks(t?.run)) {
				if (!locks.has(name)) locks.set(name, []);
				locks.get(name).push({ index, type: t.on?.type ?? null });
			}
		});
		return locks;
	} catch {
		return null;
	}
}

/**
 * The job fields that make a job another job's or a person's copy of a trigger's run rather than that run (issue #1394,
 * Q8): a chained child, a fork and a watch rule's job take no named lock, even where one carries its parent's trigger
 * or a lock list. A known gap, said on the console's Locks page and in docs/triggers.md. A recovery is not here: it is
 * the run it recovers, and takes its locks with its original's place in line.
 */
export const LOCK_EXEMPT_FIELDS = Object.freeze(["parentJobId", "chainDepth", "fork", "watch"]);

/**
 * The live triggers file's RAW entries, read with the shared validator and cached by the file's mtime and size, for a
 * pickup read of a job's trigger (`makeFindLocks`, `makeFindThinkingLevel`, `makeFindRequires`, `makeFindTriggerSize`). A file that cannot be read or does not
 * validate NOW is answered from the last version that did, logged once per failure reason as `event`; with none,
 * `{ unreadable: why }`. A MISSING file (ENOENT), or no path, is a good read of no entries. Never throws.
 */
function makeLiveEntriesRead({ triggersPath, fs = nodeFs, log = () => {}, event }) {
	let cache = null; // { mtimeMs, size } of the text `lastGood` came from
	let lastGood = null; // { entries, answers }
	let failing = null;
	const fail = (why) => {
		cache = null;
		if (failing !== why) {
			failing = why;
			log(event, { why, kept: lastGood !== null });
		}
		return lastGood ?? { unreadable: why };
	};
	const good = (doc, st) => {
		lastGood = doc;
		failing = null;
		cache = st ? { mtimeMs: st.mtimeMs, size: st.size } : null;
		return doc;
	};
	// `missing` says there was no file to read (no path, or none on disk); `makeFindLocks` reads it as no entries.
	const none = () => good({ entries: [], missing: true }, null);
	return function read() {
		if (typeof triggersPath !== "string" || triggersPath === "") return none();
		let st = null;
		try {
			st = fs.statSync?.(triggersPath) ?? null;
		} catch (err) {
			if (err?.code === "ENOENT") return none();
			return fail(typeof err?.code === "string" ? err.code : "read-error");
		}
		if (cache && lastGood && st && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return lastGood;
		let text;
		try {
			text = fs.readFileSync(triggersPath, "utf8");
		} catch (err) {
			if (err?.code === "ENOENT") return none();
			return fail(typeof err?.code === "string" ? err.code : "read-error");
		}
		try {
			const parsed = parseTriggersDocument(text, triggersPath);
			const raw = JSON.parse(text).triggers;
			const entries = Array.isArray(raw) ? raw : [];
			// Identity still needs the raw one-shots. Only the repository map needs the
			// loader's case folding, including on an automation switched off since enqueue.
			const written = entriesAsWritten(parsed.triggers);
			written.forEach(({ run }, i) => {
				if (run?.repositoryLock) entries[i].run.repositoryLock = run.repositoryLock;
			});
			return good({ entries, answers: parsed.standingAnswers ?? [], written, loginGroups: parsed.loginGroups }, st);
		} catch (error) {
			return fail(error?.newer === true ? "newer" : "invalid");
		}
	};
}

/**
 * Issue #1394: `(job) => answer`, the named locks a job takes at pickup (`REQ-NAMED-LOCKS`): the UNION of the list the job
 * was queued with (`job.locks`, the owner's decision A) and the one its own LIVE triggers file names for the job's trigger
 * (`run.locks`). It fails closed both ways: a lock added to the trigger reaches a job already queued through the live
 * read, and one removed from it still holds that job through the carried list. So a host whose triggers file differs or
 * is missing still holds the lock a job was queued with, and so does a job whose trigger the file no longer holds as it
 * was (the owner's call of 10 Dec, reversing Q7's refusal): it takes the list it carries. A refusal there would also have
 * met jobs that never match their trigger by its identity, such as an approval reply that resumes another flow, in every
 * repository, as soon as one lock was named anywhere.
 *
 * Read with the shared validator and cached by the file's mtime and size, `makeFindSecretBundle`'s posture: a file that
 * cannot be read or does not validate NOW is answered from the last version that did, logged once per failure reason
 * (`named_locks_last_good`). The answers:
 *   - `{ locks: [] }`: nothing to take. A job another job or a person made of a run (`LOCK_EXEMPT_FIELDS`) is here
 *     whatever it carries.
 *   - `{ locks: [...] }`: the union, deduplicated and sorted, the order every job takes its locks in.
 *   - `{ invalid: true }`: the job carries a `locks` that is not a lock list this build reads. Refused `lock-invalid`.
 *   - `{ unreadable }`: the file has never been read and validated in this process and cannot be now, and the job is a
 *     trigger's run. The job waits (`lock-busy`, no lock named), never runs on a guess, whatever it carries: the live
 *     entry may name a lock the carried list does not.
 * A job that is no trigger's run (a manual folder run, a merge gate step, a dispatcher decision) takes what it carries.
 * A MISSING file (ENOENT) is a good read of no live locks, as for secret bundles on a host that declares none: the carried
 * list is then what holds the job, which is the case decision A exists for. Never throws.
 */
export function makeFindLocks({ triggersPath, fs = nodeFs, log = () => {} } = {}) {
	const read = makeLiveEntriesRead({ triggersPath, fs, log, event: "named_locks_last_good" });
	return function findLocks(job) {
		const carried = job?.locks;
		if (carried !== undefined && !isLockList(carried)) return { invalid: true };
		if (LOCK_EXEMPT_FIELDS.some((key) => job?.[key] !== undefined)) return { locks: [] };
		// A job that is no trigger's run has no entry to read: it takes what it carries.
		if (triggerIdentityOf(job) === null) return { locks: lockUnion(carried) };
		const doc = read();
		if (doc.unreadable !== undefined) return { unreadable: doc.unreadable };
		// A trigger the file no longer holds as it was adds nothing: the job takes the list it carries.
		const entry = rawEntryOfJob(doc.entries, job);
		const current = selectedLocks(entry?.run, job.repo);
		if (current === null) return { invalid: true };
		return { locks: lockUnion(carried, current) };
	};
}

/**
 * Issue #1567: `(job) => { hours, locks } | null`, how long the sandbox of `job` waits paused at a question (`run.pauseHours`) and what
 * it does meanwhile with each lock its trigger names (`lockPauseRules`), read at pickup from this host's own LIVE triggers file by the
 * identity every live read shares (`rawEntryOfJob`). Null, and the run ends at its question as before, for a trigger that sets none, a
 * job that is no trigger's run or a copy of one (`LOCK_EXEMPT_FIELDS`), a trigger the file no longer holds as it was, and a file that
 * cannot be read: a pause is an offer, and no host makes one on a guess. A lock the job carries and its trigger no longer names is in
 * no rule here, and counts as a shared one (question-pause.mjs `lockKept`). Never throws.
 *
 * A folder's task (issue #1474) has no trigger: a person set how long it waits, and its job says it (`pauseHours`).
 */
export function makeFindQuestionPause({ triggersPath, fs = nodeFs, log = () => {} } = {}) {
	const read = makeLiveEntriesRead({ triggersPath, fs, log, event: "question_pause_last_good" });
	return function findQuestionPause(job) {
		if (folderTaskOfJob(job) !== null) return Number.isSafeInteger(job.pauseHours) && job.pauseHours >= 1 && job.pauseHours <= PAUSE_HOURS_MAX ? { hours: job.pauseHours, locks: [] } : null;
		if (job?.awaitInput !== true || LOCK_EXEMPT_FIELDS.some((key) => job?.[key] !== undefined) || triggerIdentityOf(job) !== "forge") return null;
		const doc = read();
		const run = doc.unreadable === undefined ? rawEntryOfJob(doc.entries, job)?.run : undefined;
		return Number.isSafeInteger(run?.pauseHours) ? { hours: run.pauseHours, locks: lockPauseRules(run, job.repo) } : null;
	};
}

/**
 * The job fields that make a job another job's or a person's copy of a run (issue #1409), `LOCK_EXEMPT_FIELDS`' list and
 * its reasons: a chained child takes its parent's level from the data it was queued with (outbox.mjs), never its own
 * trigger's; a fork's level is the one a person picked, or none (it continues at its transcript's,
 * `INT-MANAGED-FORK-CONTRACT`); a watch rule takes none. Each keeps what it carries.
 */
export const THINKING_LEVEL_EXEMPT_FIELDS = LOCK_EXEMPT_FIELDS;

/**
 * Issue #1317: `(job) => { knowledge, proposeNotes, answers }`, a trigger's two switches as its LIVE entry has them, and the file's
 * standing answers of the same read, so a job is never told by one version of the file what another does not say. Read at pickup
 * and never carried on a job: one queued before the switch went off is told nothing, and one of a trigger that never asked has
 * nothing to forge. `{ skipped: "triggers-unreadable" }` where a file that exists was never read well. `{}` for a job that is no
 * trigger's own run (`LOCK_EXEMPT_FIELDS`: a chained child, a fork, a watch rule's), for a trigger the file no longer holds as it was, and on a host
 * with no triggers file, which holds no standing answers either. Never throws.
 */
export function makeFindKnowledge({ triggersPath, fs = nodeFs, log = () => {} } = {}) {
	const read = makeLiveEntriesRead({ triggersPath, fs, log, event: "knowledge_last_good" });
	return function findKnowledge(job) {
		if (LOCK_EXEMPT_FIELDS.some((key) => job?.[key] !== undefined) || triggerIdentityOf(job) === null) return {};
		const doc = read();
		if (doc.unreadable !== undefined) return { skipped: "triggers-unreadable" };
		const run = rawEntryOfJob(doc.entries, job)?.run;
		return { knowledge: run?.knowledge === true, proposeNotes: run?.proposeNotes === true, answers: doc.answers ?? [] };
	};
}

/**
 * Issue #1409: `(job) => level | undefined`, the thinking level a job runs at, read at pickup (`REQ-TRIGGER-THINKING-LEVEL`),
 * the named locks' route (`makeFindLocks`) for a field that is a request: a job that CARRIES a level keeps it, whatever
 * the file says now (a job queued at `high` still runs at `high` after the trigger moves to `xhigh`); a job that carries
 * NONE takes the level its own LIVE triggers file names for its trigger, so a level set on a busy trigger reaches the jobs
 * it already has queued (deploy jobs waiting for a named lock, say), and a job a receiver below version 20 queued without
 * it still runs at the trigger's level. REJECTED: an `AUTHORED_NARROWING_FIELDS` row, whose strict refusal turned every
 * queued job of a trigger that gained a level into a `trigger-skew` refusal, the cost of a re-run for nothing a level
 * narrows.
 *
 * The same identity every live read shares (`rawEntryOfJob`), on the RAW entries, from the last version of the file that
 * validated (`thinking_level_last_good` when it cannot be read now). The answers: `{ level }` (carried, else the live
 * entry's), `{}` (nothing to take: a copy of a run, `THINKING_LEVEL_EXEMPT_FIELDS`, a job that is no trigger's run, a
 * trigger the file no longer holds as it was, an entry that sets none, or no file or path at all, which on a fleet host
 * is normal), or `{ skipped }` (`THINKING_SKIPPED_REASONS`: a file that exists was never read well). FAILS OPEN AND SAYS WHICH: a skipped job runs as it arrived, since a
 * level never decides whether a job may run, only how hard it thinks, and its record names the word. A carried value
 * outside pi's seven is returned as it is, for the processor to refuse. Never throws.
 */
export function makeFindThinkingLevel({ triggersPath, fs = nodeFs, log = () => {} } = {}) {
	const read = makeLiveEntriesRead({ triggersPath, fs, log, event: "thinking_level_last_good" });
	return function findThinkingLevel(job) {
		const carried = job?.thinkingLevel;
		if (carried !== undefined) return { level: carried };
		if (THINKING_LEVEL_EXEMPT_FIELDS.some((key) => job?.[key] !== undefined)) return {};
		if (triggerIdentityOf(job) === null) return {};
		const doc = read();
		// Fail open, and SAY which (AGENTS.md): the job runs as it arrived, and its record names why no level was read.
		if (doc.unreadable !== undefined) return { skipped: "triggers-unreadable" };
		// No file, or no path: a fleet host whose jobs carry their level from enqueue. Nothing to fill and nothing to record.
		if (doc.missing === true) return {};
		const level = rawEntryOfJob(doc.entries, job)?.run?.thinkingLevel;
		return typeof level === "string" && FORK_THINKING_LEVELS.includes(level) ? { level } : {};
	};
}

/**
 * Issue #1778: `(job) => "pi" | undefined`, the agent a job is held to (`run.agent`). What it carries, else what its own LIVE entry says: a person who chooses another agent for a
 * model and keeps this automation with pi means its jobs in line too. A copy of a run (`LOCK_EXEMPT_FIELDS`) has only what it carries, which its parent gave it.
 *
 * `lastValid` is the last valid file `makeReadModelAgents` reads the choice from, so the choice and the exception to it are always of one file: a save that breaks it, or a file that
 * is gone, keeps both. Never throws.
 */
export function makeFindAgent({ triggersPath, fs = nodeFs, lastValid }) {
	let text = null, entries = [];
	return function findAgent(job) {
		if (job?.agent !== undefined || !triggersPath || !asksItsEntry(job)) return job?.agent;
		try { lastValid.keep(fs.readFileSync(triggersPath, "utf8")); } catch { /* the last valid one stays */ }
		const last = lastValid.last();
		if (last === null) return undefined;
		if (last.text !== text) { entries = JSON.parse(last.text).triggers ?? []; text = last.text; }
		return heldAgentOf(entries, job);
	};
}
const asksItsEntry = (job) => !LOCK_EXEMPT_FIELDS.some((key) => job?.[key] !== undefined) && triggerIdentityOf(job) !== null;
/** The agent a job is held to under these entries of a file: the one it carries, else its automation's. */
export function heldAgentOf(entries, job) {
	if (job?.agent !== undefined || !asksItsEntry(job)) return job?.agent;
	const agent = rawEntryOfJob(entries, job)?.run?.agent;
	return RUN_AGENT_NAMES.includes(agent) ? agent : undefined;
}

/**
 * Issue #1321: `(job) => answer`, the machine labels a job requires at pickup (`REQ-MACHINE-LABELS`): the UNION of the
 * list it was queued with (`job.requires`) and the one its own LIVE triggers file names for its trigger, the named locks'
 * rule (`makeFindLocks`) and for its reason: a label added to a busy trigger binds the jobs it already has in line, and
 * one taken off does not send a job queued under it to a machine without it. A job another job or a person made of a run
 * (`LOCK_EXEMPT_FIELDS`) keeps what it carries: a chained child took its parent's list from the data it was queued with.
 *
 * The answers: `{ requires: [...] }`, sorted, empty for a job that asks nothing of a machine; or `{ invalid: true }`, a
 * carried list this build cannot read, which the pickup refuses rather than guess at. A file that exists and was never
 * read well adds nothing and says so (`unreadable`): the carried list, which is what the job was placed by, still binds.
 * Never throws.
 */
export function makeFindRequires({ triggersPath, fs = nodeFs, log = () => {} } = {}) {
	const read = makeLiveEntriesRead({ triggersPath, fs, log, event: "requires_last_good" });
	return function findRequires(job) {
		const carried = job?.requires;
		if (carried !== undefined && !isRequiresList(carried)) return { invalid: true };
		const own = [...(carried ?? [])].sort();
		if (LOCK_EXEMPT_FIELDS.some((key) => job?.[key] !== undefined) || triggerIdentityOf(job) === null) return { requires: own };
		const doc = read();
		if (doc.unreadable !== undefined) return { requires: own, unreadable: doc.unreadable };
		const live = rawEntryOfJob(doc.entries, job)?.run?.requires;
		return { requires: isRequiresList(live) ? [...new Set([...own, ...live])].sort() : own };
	};
}

/** Why a job ran at its project's size where its trigger could not be asked for one (issue #1610), `makeFindTriggerSize`'s `skipped`. */
export const TRIGGER_SIZE_SKIPPED_REASONS = Object.freeze(["triggers-unreadable", "triggers-missing", "trigger-changed", "approval-unread"]);

/**
 * Issue #1610: `(job) => { memory?, cpus?, skipped? }`, the size a job's own trigger sets (`REQ-TRIGGER-JOB-SIZE`), read at
 * every pickup from this host's own LIVE triggers file and from nowhere else. The job's data is never asked, not even as a
 * fallback, so nothing queued can choose its own size, and an edit of the file is the size of the jobs already in line.
 *
 * The same identity every live read shares (`rawEntryOfJob`), on the RAW entries, from the last version of the file that
 * validated when it cannot be read now (`trigger_size_last_good`). Without a size the job runs at its project's
 * (`resolveJobSize`), for: a copy of a run (`LOCK_EXEMPT_FIELDS`: a chained child, a fork, a watch rule's job) and a job
 * that is no trigger's run, which have no trigger to ask; a trigger that sets none; and three cases where a trigger could
 * not be asked, each named in `skipped` for the worker's log:
 *   - `triggers-unreadable`: the file exists and was never read well in this process;
 *   - `triggers-missing`: no file, or no path, which on a fleet host is normal, and which is why that host applies no
 *     trigger's size (doctor says so);
 *   - `trigger-changed`: the file holds no entry this job came from any more.
 * A decision on a parked approval goes on with the run that asked, while the job that brings it came in by a comment trigger. Its size
 * is the asking run's trigger's, so `readApproval` (`(requestId) => Promise`, the approval store's `read`) says which that was, and the
 * answer is then a promise. A request that cannot be read is `approval-unread`. An answer to a question asked in fresh mode needs none
 * of this: its job carries the trigger that asked. NOT COVERED, and said in docs/triggers.md: a reply that resumes a parked session
 * (`parkedReply`) says nowhere which run asked, and a run an approval started that asks again is recorded under the comment trigger it
 * came in by. Both take that trigger's size.
 * FAILS OPEN to the project's size, never to a wait: a size bounds a container, and the project's bounds it too. Never throws.
 */
export function makeFindTriggerSize({ triggersPath, fs = nodeFs, log = () => {}, readApproval = null } = {}) {
	const read = makeLiveEntriesRead({ triggersPath, fs, log, event: "trigger_size_last_good" });
	const sizeOf = (job) => {
		if (LOCK_EXEMPT_FIELDS.some((key) => job?.[key] !== undefined) || triggerIdentityOf(job) === null) return {};
		const doc = read();
		if (doc.unreadable !== undefined) return { skipped: "triggers-unreadable" };
		if (doc.missing === true) return { skipped: "triggers-missing" };
		const entry = rawEntryOfJob(doc.entries, job);
		return entry === null ? { skipped: "trigger-changed" } : (triggerSizeOf(entry.run) ?? {});
	};
	const sizeOfAsker = async (requestId) => {
		let asked;
		try { asked = await readApproval(requestId); } catch { asked = null; }
		const job = asked?.ok === true ? asked.request?.resumeJob : null;
		return job !== null && typeof job === "object" ? sizeOf(job) : { skipped: "approval-unread" };
	};
	return function findTriggerSize(job) {
		return typeof job?.approvalRequestId === "string" && readApproval !== null ? sizeOfAsker(job.approvalRequestId) : sizeOf(job);
	};
}

/**
 * What makes a job no automation's own work, whatever trigger its data still names (issue #1605): a watch rule's, a council's, a
 * merge gate's or review's, a draft's, and everything the worker resolves into a job of a `purpose`. Its project chooses its logins.
 */
export const NO_AUTOMATION_FIELDS = Object.freeze(["purpose", "watch", "council", "mergeGate", "mergeReview", "taskDraft", "fixDraft", "answerDraft", "modelPoolCheck", "questionGrouping"]);

/**
 * Issue #1605: `(job) => answer`, the logins the job's automation chooses (`run.logins`, login-choice.mjs), read at pickup from this
 * host's LIVE triggers file by the identity every live read shares (`rawEntryOfJob`), from the last version that validated:
 *
 *   - `{ logins, onlyLogins }`: the automation as it is now, each undefined where it says nothing. Also `{}` for a job that is no automation's.
 *   - `{ changed: true }`: the file no longer holds the automation as it was, and a login may have been chosen: some automation in
 *     it names one, or the job says its own did when it was queued. Refused, since who should pay is a person's to say again.
 *   - `{ unreadable }`: the file was never read well in this process, or this host has none while the job says its automation chose.
 *
 * THIS LOOKUP DOES NOT ANSWER NULL FOR A DOUBT, as `makeCheckQuotaReserve` may: there a doubt withholds something, here the default
 * would pay. An automation that is gone from a file where nobody chooses a login chose none, so every deployment that never used
 * the field runs as it did. Never throws.
 *
 * A FORGE JOB NAMES ITS AUTOMATION BY PLACE, and a place moves when a row above it is added or deleted: the row found there may be
 * another automation of the same label and flow, on another login. So the job carries a digest of its row without the logins
 * (`loginsRowDigest`), and:
 *   - one row has it: that is the job's, with the logins it names now;
 *   - several have it, alike but for their logins: the one that says of them what the job says (`loginsAsked`, or none);
 *   - none has it, so the row was edited or deleted: a row that could have queued the job counts where it says of the logins what the
 *     job says. One that says something else may be another automation that moved into the place, and is not taken;
 *   - the job has no digest (a producer before it): the same, and the only such row at the job's own place counts too, as it is now.
 * Anything else is `changed`: nobody can say which was the job's. `held` with it where some automation of the file holds its work to logins (issue #1778): then the
 * job's may be one of those, and what it said before is no answer either.
 *
 * What it says of its logins is both: the ones it names, and the ones it is held to (`onlyLogins`, issue #1778).
 *
 * `findLogins.groups()` is this file's groups of logins (`loginGroups`), as last read well, or null where it was never read here or this host
 * has none: a name nobody can look up is a doubt, and not a group that is gone.
 */
const sameMap = (asked, held) => asked !== undefined && JSON.stringify(Object.entries(asked ?? {}).sort()) === JSON.stringify(Object.entries(held ?? {}).sort());
const holds = (doc) => doc.entries.some((one) => one?.run?.onlyLogins !== undefined);
const saysOfLogins = (run) => run?.logins !== undefined || run?.onlyLogins !== undefined;
function rowOfJob(doc, job) {
	const asked = loginsAskedOf(job), only = onlyLoginsAskedOf(job);
	const agrees = (rows) => rows.find((one) => sameMap(asked, one?.run?.logins) && sameMap(only, one?.run?.onlyLogins)) ?? null;
	const mark = loginsRowOf(job);
	if (mark !== null) {
		doc.loginRows ??= doc.written.map(loginsRowDigest);
		const own = doc.entries.filter((_, i) => doc.loginRows[i] === mark);
		if (own.length > 0) return own.length === 1 ? own[0] : agrees(own);
	}
	const rows = doc.entries.filter((one) => isForgeTriggerOf(doc.entries, one, job));
	return agrees(rows) ?? (mark === null && rows.length === 1 && doc.entries[job.trigger.matched.index] === rows[0] ? rows[0] : null);
}
export function makeFindLogins({ triggersPath, fs = nodeFs, log = () => {} } = {}) {
	const read = makeLiveEntriesRead({ triggersPath, fs, log, event: "logins_last_good" });
	const groups = () => { const doc = read(); return doc.unreadable !== undefined || doc.missing === true ? null : doc.loginGroups ?? {}; };
	/**
	 * Issue #1778: a merge review runs on its project's login, and is held to what the automation whose change it reads is held to: that
	 * limit, and the login it needs beside it. An automation with no limit has no word on its reviews, so one that is gone is a doubt only where some automation has one.
	 */
	const ofReview = (subject) => {
		const doc = read();
		if (doc.unreadable !== undefined || doc.missing === true) return { unreadable: doc.unreadable ?? "missing" };
		const entry = entryOfSubject(doc.entries, subject);
		if (entry === null) return holds(doc) ? { changed: true, held: true } : {};
		const only = entry.run?.onlyLogins;
		return only === undefined ? {} : { onlyLogins: only, logins: Object.fromEntries(Object.entries(entry.run.logins ?? {}).filter(([provider]) => Object.hasOwn(only, provider))) };
	};
	return Object.assign(function findLogins(job) {
		if (job?.mergeReview?.subject !== undefined) return ofReview(job.mergeReview.subject);
		if (NO_AUTOMATION_FIELDS.some((key) => job?.[key] !== undefined) || triggerIdentityOf(job) === null) return {};
		const said = loginsAskedOf(job) !== null || onlyLoginsAskedOf(job) !== null;
		const doc = read();
		if (doc.unreadable !== undefined) return { unreadable: doc.unreadable };
		if (doc.missing === true) return said ? { unreadable: "missing" } : {};
		const entry = triggerIdentityOf(job) === "forge" ? rowOfJob(doc, job) : rawEntryOfJob(doc.entries, job);
		if (entry !== null) return { logins: entry.run?.logins, ...(entry.run?.onlyLogins !== undefined && { onlyLogins: entry.run.onlyLogins }) };
		return said || doc.entries.some((one) => saysOfLogins(one?.run)) ? { changed: true, ...(holds(doc) && { held: true }) } : {};
	}, { groups });
}

/**
 * Issue #1606: `(job) => true | false | null | "unread"`, what the job's automation says of the credit that comes with its login's plan
 * (`run.planCredit`) in this host's triggers file as it is now. `true` lets its runs go on with a credit that is for marked work, `false` keeps
 * every credit from them (issue #1751), and null says nothing: then the credit's own setting decides.
 *
 * No doubt ever answers `true`. A job that is no automation's own work (`NO_AUTOMATION_FIELDS`) says nothing. One that names an automation whose
 * row is not found, since it was changed or deleted while the job waited, answers "unread": the "no" may have been in it. A copy of a run (`LOCK_EXEMPT_FIELDS`: a chained child or a fork, which still names its trigger) has no mark of it,
 * and is held to its "no". A file that is not read or not one answers "unread", since the "no" may be in it; a machine with
 * no such file (one that only takes jobs from the queue) has no word of any automation.
 * A forge job's row is found by its digest alone (`loginsRowDigest`), so a word is never read from a row that moved into its place, and a job
 * whose receiver writes no digest finds none: a neighbour with the same label and flow is not its own. Unlike `makeFindLogins` no older copy answers for a file that is broken: a mark a person took away may be what broke it.
 */
export function makeFindPlanCredit({ triggersPath, fs = nodeFs } = {}) {
	const docOf = makeLiveDocument({ triggersPath, fs });
	const noFile = () => { try { fs.statSync(triggersPath); return false; } catch (error) { return typeof triggersPath !== "string" || triggersPath === "" || error?.code === "ENOENT"; } };
	return function findPlanCredit(job) {
		let named = false;
		try {
			const identity = triggerIdentityOf(job);
			if (identity === null || NO_AUTOMATION_FIELDS.some((key) => job?.[key] !== undefined)) return null;
			named = true;
			const doc = docOf();
			if (doc === null) return noFile() ? null : "unread";
			const { entries } = doc;
			const mark = identity === "forge" ? loginsRowOf(job) : null;
			// Rows alike but for who pays are one another's: a "no" of any is the job's, and a mark only where every one of them has it.
			const own = identity !== "forge" ? [rawEntryOfJob(entries, job)] : mark === null ? [] : entries.filter((_, i) => loginsRowDigest(doc.written[i]) === mark);
			if (own.length === 0 || own.includes(null)) return "unread";
			if (own.some((one) => one?.run?.planCredit === false)) return false;
			return own.every((one) => one?.run?.planCredit === true) && !LOCK_EXEMPT_FIELDS.some((key) => job?.[key] !== undefined) ? true : null;
		} catch { return named ? "unread" : null; }
	};
}

/**
 * Issue #1023: `(job) => boolean`, whether the run of `job` that has just ended KEEPS its sandbox. False only when the
 * trigger that queued the job says `run.retainSandbox: false` in the LIVE triggers file, right now; the worker's
 * cleanup (`makeCleanup`, prepare.mjs) then removes the job directory where it would have kept it.
 *
 * READ HERE, WHEN THE RUN ENDS, NEVER CARRIED ON THE JOB, `run.quotaReserve`'s way and through its lookup
 * (`makeLiveTriggerEntry`): the worker that ran the job reads its own triggers file, so an edit takes effect for every
 * run that ends after it, a run already queued or running included, and no receiver, poller or job builder needs the
 * field or can drop it.
 *
 * EVERY DOUBT KEEPS THE SANDBOX, since a kept directory is swept at the end of its window and a removed one cannot be
 * brought back. True, the default, for:
 *   - no path, no file, a file that cannot be read, one the shared validator refuses or a newer pi-dispatch wrote;
 *   - a job with no trigger: one a person queued with `pi-dispatch run` and a folder, which belongs to no entry;
 *   - a job that is not the trigger's own local command run: any forge job, a local flow, a chained child (an
 *     agent's request, with a flow and a task of its own), a fork, a recovery, a watch rule's job;
 *   - no entry that is the job's: the trigger was deleted, or it runs a flow now, or it was edited since the job was
 *     queued in what the job is found by. That is a cron trigger's folder or command, and a forge event listener's
 *     id, forge, folder, command or worker. A cron job is NOT found by its worker: a cron trigger whose `run.worker`
 *     was edited is still the job's trigger, and its flag is followed;
 *   - an entry that says `true`, or nothing.
 * A run a person fires by hand from the trigger (`pi-dispatch run --trigger`) IS the trigger's run and follows its
 * flag, as does every retry of a job. Never throws.
 */
export function makeCheckRetainSandbox({ triggersPath, fs = nodeFs } = {}) {
	const entryOf = makeLiveTriggerEntry({ triggersPath, fs });
	return function checkRetainSandbox(job) {
		try {
			// A folder's task keeps no copy of the folder once its run is over (issue #1358): what it changed is kept, and the person has the folder.
			if (folderTaskOfJob(job) !== null) return false;
			// A job another job or a person made of the trigger's run is not that run, though it may carry its trigger.
			if (["parentJobId", "chainDepth", "fork", "recoveryOf", "watch"].some((key) => job[key] !== undefined)) return true;
			// The entry is the job's own by its folder and command (`makeLiveTriggerEntry`), and the loader lets only a
			// local command trigger carry the flag: so a forge job, a local flow and a job with no trigger find none.
			return entryOf(job)?.run?.retainSandbox !== false;
		} catch {
			// No job at all, or one that cannot be read.
			return true;
		}
	};
}

export function readDisarmState({ triggersPath, index, number, flow, command, fs = nodeFs }) {
	let raw;
	let text;
	try {
		text = fs.readFileSync(triggersPath, "utf8");
		raw = JSON.parse(text);
	} catch (err) {
		return { state: "unknown", reason: err?.code ?? "parse-error" };
	}
	// Before any entry is read (issue #761): a newer file's entries may mean something else, so nothing in it is evidence.
	// Judged on the TEXT, so a duplicate `version` reads as the loader reads it: broken, not newer.
	if (triggersFileNewer(text)) return { state: "newer" };
	const entry = Array.isArray(raw?.triggers) ? raw.triggers[index] : undefined;
	if (!entry || typeof entry !== "object" || entry.on?.once !== true || entry.on?.number !== number) {
		return { state: "unknown", reason: "entry-changed" };
	}
	// The disarm writer's identity fields, folded to "unknown" rather than refused: a re-armed
	// DIFFERENT one-shot at this index is not spent, so the fail-open answer -- run -- is the true one.
	if (flow !== undefined && (entry.run?.flow !== flow || entry.run?.command !== undefined)) {
		return { state: "unknown", reason: "entry-changed" };
	}
	if (command !== undefined && (entry.run?.command !== command || entry.run?.flow !== undefined)) {
		return { state: "unknown", reason: "entry-changed" };
	}
	if (entry.on.disarmed !== undefined) {
		const d = entry.on.disarmed;
		return { state: "disarmed", at: typeof d?.at === "string" ? d.at : null, jobId: typeof d?.jobId === "string" ? d.jobId : null };
	}
	return { state: "armed" };
}

// ---- Issue #1359 (row 11): a triggers file copied from another machine --------------------------------------------------

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const ROW_TYPES = Object.freeze(["cron", "label", "comment", "pull_request", "issue", "watch", "after_merge"]);

/**
 * What a copy of a triggers file is compared by, on both sides of it (`INT-HOST-REQUESTS`, `triggers-copy`): its sha256
 * (`digest`), its `version` (1 where it names none), each row as `{ row, key, type, id, name }` (its key the first 16 hex of
 * the sha256 of its JSON, so a row whose text differs is another row; its type and its cron id where they have the loader's
 * shapes; its name where it is a name), at most `rowsListed` with the count past it, how many are cron rows, and each other
 * top-level block by its key and the key of its text. Never a field's value: what the console and a plan carry is which rows
 * and blocks differ, never what they hold. Null for a text that is not a JSON object.
 */
export function triggersFileFacts(text) {
	let doc;
	try {
		doc = JSON.parse(text);
	} catch {
		return null;
	}
	if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return null;
	const entries = Array.isArray(doc.triggers) ? doc.triggers : [];
	const rows = entries.map((t, i) => {
		const on = t !== null && typeof t === "object" ? t.on : null;
		const type = ROW_TYPES.includes(on?.type) ? on.type : null;
		const id = OWN_START_TYPES.includes(type) && typeof on.id === "string" && /^[A-Za-z0-9._-]{1,176}$/.test(on.id) ? on.id : null;
		const name = typeof t?.name === "string" && automationNameProblem(t.name) === null ? t.name : null;
		return { row: i + 1, key: sha256(JSON.stringify(t ?? null)).slice(0, 16), type, id, name };
	});
	const blocks = Object.keys(doc).filter((k) => k !== "triggers" && k !== "version" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)).sort().map((name) => ({ name, key: sha256(JSON.stringify(doc[name] ?? null)).slice(0, 16) }));
	const version = Number.isSafeInteger(doc.version) && doc.version >= 1 && doc.version <= 1_000_000 ? doc.version : 1;
	return {
		digest: sha256(text), version,
		rows: rows.slice(0, ELSEWHERE_LIMITS.rowsListed), rowsMore: Math.max(0, rows.length - ELSEWHERE_LIMITS.rowsListed),
		cron: rows.filter((r) => r.type === "cron").length,
		blocks: blocks.slice(0, ELSEWHERE_LIMITS.blocksListed), blocksMore: Math.max(0, blocks.length - ELSEWHERE_LIMITS.blocksListed),
	};
}

/**
 * Where a copy keeps the file it replaced (issue #1359): beside it, `<file>.before-copy-<16 hex>-<16 hex>`, the first 16 hex of
 * that file's sha256 and then of the copy's that replaced it, one per copy. The pair binds the kept file to its copy: a Put back
 * reads the one THIS copy kept (`readKeptCopy`, held to its whole digest), and never an earlier copy's file while the file is a
 * later copy. At most `KEPT_COPIES_MAX` are kept, the oldest by its time going first, so copies back and forth never fill the
 * folder.
 */
export const beforeCopyPath = (triggersPath, before, copy) => `${triggersPath}.before-copy-${String(before).slice(0, 16)}-${String(copy).slice(0, 16)}`;
export const KEPT_COPIES_MAX = 4;
const KEPT_NAME_RE = /^([a-f0-9]{16})-([a-f0-9]{16})$/;

/** A regular file read without following a link and without blocking, or null. */
function readPlain(fs, path) {
	let fd;
	try {
		fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	} catch {
		return null;
	}
	try {
		if (!fs.fstatSync(fd).isFile()) return null;
		return fs.readFileSync(fd, "utf8");
	} catch {
		return null;
	} finally {
		fs.closeSync(fd);
	}
}

/**
 * The file the copy `copy` kept when it replaced the file `before`, each a sha256: a regular file, read without following a
 * link, and only where its bytes are `before`. Null for anything else: a link, a FIFO, another file, one gone, or a file another
 * copy kept.
 */
export function readKeptCopy(triggersPath, before, copy, { fs = nodeFs } = {}) {
	if (typeof before !== "string" || !/^[a-f0-9]{64}$/.test(before) || typeof copy !== "string" || !/^[a-f0-9]{64}$/.test(copy)) return null;
	const text = readPlain(fs, beforeCopyPath(triggersPath, before, copy));
	return text !== null && sha256(text) === before ? text : null;
}

/** The kept files beside `triggersPath`, newest first: `{ name, before16, copy16, at }`. */
function keptFiles(fs, triggersPath) {
	const prefix = `${basename(triggersPath)}.before-copy-`;
	const all = [];
	for (const name of fs.readdirSync(dirname(triggersPath))) {
		const m = name.startsWith(prefix) ? KEPT_NAME_RE.exec(name.slice(prefix.length)) : null;
		if (m === null) continue;
		try {
			const st = fs.lstatSync(`${dirname(triggersPath)}/${name}`);
			if (st.isFile()) all.push({ name, before16: m[1], copy16: m[2], at: st.mtimeMs });
		} catch {
			// gone since the listing
		}
	}
	return all.sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

/**
 * What a Put back of this host's file would take now (issue #1359), for its registry row: `{ before, copy }`, the whole digests
 * of the file the newest copy kept and of that copy, where the file is still that copy; null where it is not, or none is kept.
 * Never throws.
 */
export function keptPutBack(triggersPath, { fs = nodeFs } = {}) {
	try {
		if (typeof triggersPath !== "string" || triggersPath === "") return null;
		// A listing first: on a host no copy ever reached, a beat reads no file.
		const kept = keptFiles(fs, triggersPath);
		if (kept.length === 0) return null;
		const current = readPlain(fs, triggersPath);
		if (current === null) return null;
		const copy = sha256(current);
		for (const k of kept) {
			if (k.copy16 !== copy.slice(0, 16)) continue;
			const text = readPlain(fs, `${dirname(triggersPath)}/${k.name}`);
			const before = text === null ? null : sha256(text);
			if (before !== null && before.startsWith(k.before16) && before !== copy) return { before, copy };
		}
		return null;
	} catch {
		return null;
	}
}

/**
 * Keep `text`, the file the copy `copy` replaces, through a tmp file made exclusively and a rename (which replaces a link, never
 * follows one), and the newest `KEPT_COPIES_MAX` alone.
 */
function keepBeforeCopy(fs, triggersPath, text, copy) {
	const kept = beforeCopyPath(triggersPath, sha256(text), copy);
	const tmp = tmpPathFor(triggersPath);
	let made = false;
	try {
		writeTmp(fs, tmp, text, 0o600);
		made = true;
		renameIntoPlace(fs, tmp, kept);
	} catch (err) {
		if (made) discardTmp(fs, tmp);
		throw err;
	}
	for (const old of keptFiles(fs, triggersPath).slice(KEPT_COPIES_MAX)) {
		if (`${dirname(triggersPath)}/${old.name}` === kept) continue;
		try { fs.unlinkSync(`${dirname(triggersPath)}/${old.name}`); } catch { /* another writer took it */ }
	}
	return kept;
}

/**
 * Write `text` over the triggers file as it is, byte for byte (issue #1359, `triggers-copy`), under the file's lock, and only
 * while the file still has `expectDigest` (null: it is not there): the copy a person previewed of another machine's file, which
 * this one writes through the same lock and the same tmp and rename as every other writer, never through `writeTriggers`, whose
 * serializer would write the copy's rows in this writer's own layout and so not be the file the other machine has. Refused, with
 * nothing written: a text this host's loader refuses, through its own `parseTriggers` with this host's version rules
 * (`invalid`), one a newer pi-dispatch wrote (`newer`), a file a live writer holds (`locked`), and one that changed since the
 * plan (`changed`). Returns `{ ok: true }` or `{ refused: <reason> }`; a failure of the lock, the tmp file or the rename throws, as
 * `writeTriggers`'s does, the file whole after each. The file it replaces is kept beside it (`beforeCopyPath`), and `kept`
 * answers its digest (null where there was none); a Put back passes `keep: false`, since what it replaces is the copy itself.
 */
export function replaceTriggersText({ triggersPath, text, expectDigest, fs = nodeFs, log = () => {}, now = () => Date.now(), supported = undefined, validate = null, keep = true }) {
	if (findDuplicateKey(text)) return { refused: "invalid" };
	if (triggersFileNewer(text, { supported })) return { refused: "newer" };
	try {
		parseTriggers(text, triggersPath, { supported });
		if (typeof validate === "function") validate(text);
	} catch {
		return { refused: "invalid" };
	}
	const fd = takeLock(triggersPath, fs, log, now);
	if (fd === null) return { refused: "locked" };
	let keptDigest = null;
	try {
		const tmp = tmpPathFor(triggersPath);
		let made = false;
		try {
			writeTmp(fs, tmp, text, 0o644);
			made = true;
			// The file as it is now, under the lock, right before the rename: the one this host's plan bound, or nothing is written.
			let currentText = null;
			try {
				currentText = fs.readFileSync(triggersPath, "utf8");
			} catch (err) {
				if (err?.code !== "ENOENT") throw err;
			}
			const current = currentText === null ? null : sha256(currentText);
			if (current !== expectDigest) {
				discardTmp(fs, tmp);
				return { refused: "changed" };
			}
			// The file it replaces, kept beside it (`beforeCopyPath`): the console never holds this machine's file, so this is the
			// way back, on this machine, which Put back reads. Kept before the rename, so a copy that lands always has its way back.
			// Not where this write IS a Put back (`keep` false): what it replaces is the copy, and its way back is the copy again.
			if (currentText !== null && keep) keepBeforeCopy(fs, triggersPath, currentText, sha256(text));
			keptDigest = current;
			renameIntoPlace(fs, tmp, triggersPath);
		} catch (err) {
			if (made) discardTmp(fs, tmp);
			throw err;
		}
		return { ok: true, kept: keptDigest };
	} finally {
		releaseLock(fd, triggersPath, fs, log);
	}
}
