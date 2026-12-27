import { createHash, randomUUID } from "node:crypto";

/** Mint only at enqueue: a reused public job id must not resurrect another logical run's selection. */
export function withModelSelectionGeneration(data, { nonce = randomUUID } = {}) {
	return data?.modelSelection === undefined ? data : { ...data, modelSelectionGeneration: nonce() };
}

/**
 * The generation of a job that learns its pool only at pickup (issue #1687): a merge gate's review is queued as a reference, so nothing
 * could be minted for it there. Made of the job's own id, so a look that comes back (a deferral, a stall) finds the model it drew, and
 * one that was in line before this did has one too. A review's id is its head's and is never queued for another review; the queue
 * timestamp in the identity tells two jobs of one id apart all the same.
 */
export function modelSelectionGenerationOf(jobId) {
	const hex = createHash("sha256").update(`model-selection:${jobId}`).digest("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function modelSelectionGenerationValid(value) {
	return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}
