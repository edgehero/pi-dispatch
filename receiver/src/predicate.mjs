/**
 * The label predicate and its helpers: the `{any, all, none}` evaluation every forge's gate runs, plus the
 * two small readers around it.
 *
 * Shared rather than copied (issue #42). This is the rule that decides whether an event becomes a paid
 * agent run, and on the github label path it IS the approval gate (CONST-TRIGGER-AUTHOR-GATE). Two
 * implementations of that would eventually disagree, and the forge whose copy drifted would be the one
 * quietly running work nobody approved.
 *
 * Pure and total: reads only its arguments, touches no I/O, never throws -- which is what keeps each
 * forge's gate decidable offline, without a server, a socket, or a queue.
 */

// Issue #1126. Also the boot's version check: a receiver installed beside an older @edgehero/pi-dispatch, whose job builder
// would drop `deferredStart` and run a dated job now, fails at start here, since that release has no `./deferred-start`.
import { isDateLabel } from "@edgehero/pi-dispatch/deferred-start";
// The label predicate itself is the worker package's leaf since issue #1325: `pi-dispatch triggers check` and the console
// prove with it that an earlier rule always takes a later one's events, and neither may hold a copy of the approval gate.
import { matchesRule } from "@edgehero/pi-dispatch/label-rule";

export { matchesRule };

/** The set of label names present on an issue/PR; non-string names are dropped. */
export function labelSet(labels) {
	const arr = Array.isArray(labels) ? labels : [];
	return new Set(arr.map((l) => l?.name).filter((n) => typeof n === "string"));
}

/** First rule (in file order) whose predicate matches `L`, or undefined. The rule carries its raw-file `index`. */
export function firstMatchingRule(rules, L) {
	for (const rule of rules ?? []) {
		if (matchesRule(L, rule.predicate)) return rule;
	}
	return undefined;
}

/**
 * Whether the label a `labeled` event added may open a rule (issue #1852): one of the rule's own `any` or `all` labels. The
 * rest of the rule still reads every label on the item. Without this, any label put on an item that carries a job label
 * already started that job again, and a second job label started the first one's job.
 *
 * True for an event that names no label, which keeps the rule it had, and for a date label (issue #1126), which dates the
 * job label already there. And for a rule with no positive label, which no label can open more than another.
 */
export function addedMayOpen(added, predicate) {
	if (typeof added !== "string" || isDateLabel(added)) return true;
	const wanted = [...(predicate?.any ?? []), ...(predicate?.all ?? [])];
	return wanted.length === 0 || wanted.includes(added);
}

/**
 * The label that satisfied a matched rule's positive selector, for `trigger.matched.label`: the first
 * `any` entry present in `L`, else `all[0]` (all ⊆ L holds whenever the rule matched, so membership is
 * guaranteed), else null. Deterministic in rule order -- honest about WHICH label opened the gate, not
 * merely that one did.
 */
export function matchedLabel(L, predicate) {
	const anyHit = (predicate?.any ?? []).find((x) => L.has(x));
	if (anyHit !== undefined) return anyHit;
	return predicate?.all?.[0] ?? null;
}

/**
 * The `<phrase> <flow>` override (the comment route of every forge): the word after the phrase when it is a known flow,
 * else null, so a comment cannot summon an unlisted flow. ONE copy for the four filters (issue #1126 added the dated
 * grammar beside it, and four copies of the override next to it were four places for a fix to miss one). `\s+` crosses
 * a line on purpose, as it always has: only the date grammar is held to one line.
 */
export function flowOverrideOf(body, phrase, knownFlows) {
	if (typeof body !== "string" || typeof phrase !== "string" || phrase === "") return null;
	const match = body.match(new RegExp(escapeRegExp(phrase) + "\\s+(\\S+)"));
	return match && knownFlows?.has(match[1]) ? match[1] : null;
}

/**
 * Whether removing these labels may cancel a dated hold (issue #1126), so the receiver adds a wake notice: one of them is
 * a date label, or a positive selector (`any` or `all`) of a rule in `ruleLists`, whose removal ends the hold of a job
 * that rule made. Any other removal wakes nothing and drops as it always has. `removed` is an iterable of names.
 */
export function removalWakes(removed, ruleLists) {
	for (const name of removed ?? []) {
		if (isDateLabel(name)) return true;
		for (const rules of ruleLists ?? []) {
			for (const rule of rules ?? []) {
				if ((rule?.predicate?.any ?? []).includes(name) || (rule?.predicate?.all ?? []).includes(name)) return true;
			}
		}
	}
	return false;
}

/** The names in `previous` that `current` no longer carries (each a subset's `[{ name }]` list), or null for none. */
export function removedLabels(previous, current) {
	const now = labelSet(current);
	const removed = [...labelSet(previous)].filter((name) => !now.has(name));
	return removed.length > 0 ? removed : null;
}

/** Escape a literal string for safe embedding in a RegExp -- the trigger phrase is config, not a pattern. */
export function escapeRegExp(literal) {
	return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Which way a phrase comment steers a running job (issue #646): `"followUp"` when the word right after the FIRST
 * occurrence of the phrase is `later` (lowercase, a whole word, separated from the phrase by spaces or tabs only),
 * else `"steer"`. The caller has already established that the body holds the phrase.
 *
 * The first occurrence only, and the word immediately after it only: anywhere else `later` is ordinary prose ("fix it
 * later today" further down must not turn a correction into a follow-up). A newline between the phrase and the word
 * does not count, because a phrase on its own line followed by a paragraph that opens with "Later" or "later" is
 * prose, not a grammar word. Case-sensitive for the same reason. The delivered text is always the whole body: the
 * word chooses the mode, it is never stripped.
 */
export function steerModeOf(body, phrase) {
	if (typeof body !== "string" || typeof phrase !== "string" || phrase === "") return "steer";
	const at = body.indexOf(phrase);
	if (at < 0) return "steer";
	return /^[ \t]+later(?=\s|$)/.test(body.slice(at + phrase.length)) ? "followUp" : "steer";
}

/**
 * A filter's drop result as the receiver sees it (issue #638, DES-AWAIT-INPUT-ENDS-THE-JOB). A comment route that
 * dropped a phrase-free reply ONLY because the parked marker was not on the issue yet returns `heldResolved`, the route
 * it would have taken with the marker; this turns that into `heldCandidate`, the JOB that route builds, through the
 * filter's own `build`, and returns every other drop exactly as it came (no key added, so its bytes are today's). A
 * candidate whose build refuses (an Azure work item with no repository) is no candidate.
 *
 * Why the filter says it and not the receiver: the agent posts its question itself and only then calls the tool, so a
 * person can answer in the seconds before the run has parked and the marker is set. Whether that reply would have
 * resumed the run is a question about the trigger file and the payload, which only the filter reads; whether a run is
 * parking right now is a Valkey question, which only the receiver asks. Still a drop: the filter stays pure.
 */
export function heldCandidateOr(dropped, build) {
	if (dropped?.heldResolved === undefined) return dropped;
	const { heldResolved, ...drop } = dropped;
	const built = build(heldResolved);
	return built?.enqueue === true ? { ...drop, heldCandidate: built.job } : drop;
}
