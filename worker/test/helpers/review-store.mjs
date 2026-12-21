/**
 * The merge gate store's review writes on a Map, as `merge-gate-store.mjs` makes them (issue #1310): `setReview` the first write
 * wins, and `markReviewMissed` its script, which marks a head's miss only where the head has no verdict and the mark is still the
 * one the missed job was asked under, its count added.
 */
export function markReviewMissedOn(map) {
	return async ({ key, after, review }) => {
		if (map.has(key)) return 0;
		const mark = map.get(`${key}:missed`);
		const n = Number.isFinite(mark?.n) ? mark.n : 0;
		if (n !== after) return 0;
		map.set(`${key}:missed`, { ...review, n: n + 1 });
		return n + 1;
	};
}

export function reviewStoreOn(map) {
	return {
		reviewOf: async (key) => map.get(key) ?? null,
		setReview: async ({ runId, review }) => (map.has(runId) ? false : (map.set(runId, review), true)),
		markReviewMissed: markReviewMissedOn(map),
	};
}
