// What a fake store of the merge gate answers for the bar (issue #1315): every grant is one from before it, which merges on its mode
// alone as it always did. A test of the bar itself hands in rows of its own, or a real store.
export const barStandIn = (over = {}) => ({
	barStarted: async () => true, startBar: async () => {}, fromBefore: async () => true, endBefore: async () => true,
	comparedOf: async () => [], compare: async () => 1, journal: async () => ({ decisions: [] }), ...over,
});
