/**
 * The label predicate of a label or pull request rule: the `{any, all, none}` test every forge's filter runs
 * (receiver/src/predicate.mjs re-exports it), and what the proof that an earlier rule always takes a later one's events
 * asks (never-takes-effect.mjs, issue #1325).
 *
 * In the worker's package because the receiver depends on it and never the other way round: `pi-dispatch triggers check`
 * runs where no receiver is installed. On the GitHub label path this IS the approval gate (CONST-TRIGGER-AUTHOR-GATE), so
 * there is one, never a copy for each side.
 *
 * Pure and total: reads only its arguments, touches no I/O, never throws.
 */

/**
 * Per-rule label predicate over the label set `L`:
 *   (any empty OR L∩any ≠ ∅) AND (all ⊆ L) AND (L∩none = ∅).
 * An empty `any` is vacuously true, so the `all`/`none` clauses carry the requirement; the loader
 * guarantees at least one positive selector where the predicate is the approval gate (label triggers and
 * `labeled` PR triggers), so a validated approval rule can never match every event. Reads only its
 * arguments and never throws -- the gate's purity extends here, and the defensive `?? []` covers a rule
 * the loader has already validated.
 */
export function matchesRule(L, rule) {
	const any = rule?.any ?? [];
	const all = rule?.all ?? [];
	const none = rule?.none ?? [];
	if (any.length > 0 && !any.some((x) => L.has(x))) return false;
	if (!all.every((x) => L.has(x))) return false;
	if (none.some((x) => L.has(x))) return false;
	return true;
}
