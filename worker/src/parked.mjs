/**
 * REQ-AWAIT-INPUT, the reply half (issue #625): the forge marker on an issue whose last run is waiting for an answer.
 *
 * Imported by both services, like capabilities.mjs, because the receiver routes on it and the worker writes it: two
 * spellings of one label would be two places for one to drift while every test stayed green.
 *
 * THE LABEL IS A HINT, THE SIDECAR IS THE TRUTH. The receiver cannot read the session store (on a fleet it may not
 * even run beside one), so a label the forge already sends in every comment payload is what lets it route a reply
 * that carries no trigger phrase. Anyone who may label an issue can set it, so it decides nothing on its own: the
 * worker refuses such a reply before any spend unless the key's `parked` sidecar exists (`not-parked`). And it
 * widens WHICH comments start a job, never WHO may: the comment trigger's author gate still runs first.
 */
export const PARKED_LABEL = "pi-awaiting-input";
export const APPROVAL_LABEL = "pi-awaiting-approval";
/**
 * Issue #1508: the marker on an issue while a job of it runs, put on as the job's container starts and taken off when
 * the run ends (working-label.mjs, processor.mjs). Like the parked marker it decides nothing here: no gate and no route
 * reads it, so `hasParkedLabel` leaves it out. A person who sets it by hand still makes a label event like any other, which
 * on GitHub and Forgejo matches the issue's trigger label again; only the worker's own write is dropped, by the self guard.
 */
export const WORKING_LABEL = "pi-working";

/**
 * The description a forge that keeps one per label (Forgejo, which makes the label before it attaches it) gives each
 * marker. One table, so the label made for the approval marker or the working one no longer reads as the parked one's.
 */
export const MARKER_DESCRIPTIONS = Object.freeze({
	[PARKED_LABEL]: "pi-dispatch: the last run is waiting for an answer",
	[APPROVAL_LABEL]: "pi-dispatch: the last run is waiting for an approval",
	[WORKING_LABEL]: "pi-dispatch: a job of this issue is running",
});

/** Whether a subset's `[{ name }]` label list (or Azure's tag list, the same shape) carries the marker. */
export function hasParkedLabel(labels) {
	return Array.isArray(labels) && labels.some((label) => (label?.name === PARKED_LABEL || label?.name === APPROVAL_LABEL));
}
