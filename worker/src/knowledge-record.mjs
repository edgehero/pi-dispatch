/**
 * What a run's record says of a project's knowledge (issue #1317, `INT-RUN-HISTORY-FILE-CONTRACT`): counts and closed words, rebuilt here
 * from whatever the run handed over. A leaf that imports nothing, since the record's builder is imported nearly everywhere.
 */

/** Why a job whose trigger asks for it was told nothing. */
export const KNOWLEDGE_SKIPPED = Object.freeze(["triggers-unreadable", "state-unread", "no-project", "fork", "head-unverified"]);
/** Why nothing, or not all, of what a run proposed was kept. */
export const NOTES_WHY = Object.freeze(["too-large", "not-a-file", "invalid", "hidden", "gap", "no-source", "no-commit", "known", "full", "unchecked", "store-unread"]);
/** The most notes a run may propose (`NOTES_LIMITS`). */
export const NOTES_A_RUN = 3;

const whole = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= 0 && v <= max;

/** The record's `knowledge`: counts of answers, or the word for why there are none. Null for a job whose trigger does not ask. */
export function recordedKnowledge(facts) {
	if (facts === null || typeof facts !== "object") return null;
	if (KNOWLEDGE_SKIPPED.includes(facts.skipped)) return { skipped: facts.skipped };
	return whole(facts.given) && whole(facts.stale) && whole(facts.left) ? { given: facts.given, stale: facts.stale, left: facts.left } : null;
}

/** The record's `notes`: how many the run proposed and how many wait for a person, with the word for why one does not. Null for a run that could propose none. */
export function recordedNotes(facts) {
	if (facts === null || typeof facts !== "object" || !whole(facts.proposed, NOTES_A_RUN) || !whole(facts.kept, NOTES_A_RUN) || facts.kept > facts.proposed) return null;
	return { proposed: facts.proposed, kept: facts.kept, ...(NOTES_WHY.includes(facts.why) && { why: facts.why }) };
}
