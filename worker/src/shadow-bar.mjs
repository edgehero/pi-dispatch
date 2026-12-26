/**
 * The bar every power that starts in shadow is held to (issue #1315): of the newest ten times a person's own decision could be
 * compared with what the machine would have done, nine were the same. ONE copy: roadmap drive (#1254), a council that may decide
 * (#1241) and each class of a merge grant all read it here, so "nine of the last ten" cannot come to mean two things.
 *
 * It imports nothing, so the worker, the console and a page's own code can all hold it.
 */
export const SHADOW_BAR = Object.freeze({ compared: 10, same: 9 });

/** Where a record stands: `rows` newest first, each with `same`. `{ compared, same, met }` over the newest ten. */
export function shadowBar(rows) {
	const last = (Array.isArray(rows) ? rows : []).slice(0, SHADOW_BAR.compared);
	const same = last.filter((row) => row?.same === true).length;
	return { compared: last.length, same, met: last.length >= SHADOW_BAR.compared && same >= SHADOW_BAR.same };
}

/**
 * How far a record is, as one plain clause with no end stop: what is missing, and for a record that can no longer make it with the ones
 * it has, that the newest ones count. `what` is one of the things compared, in the singular.
 */
export function barText(bar, what = "decision") {
	if (bar.met) return `${bar.same} of the last ${bar.compared} agreed, which is the bar`;
	if (bar.compared === 0) return `no ${what} compared yet: it takes ${SHADOW_BAR.compared}, with ${SHADOW_BAR.same} agreeing`;
	const left = SHADOW_BAR.compared - bar.compared;
	const said = `${bar.same} of the last ${bar.compared} agreed`;
	if (left === 0) return `${said}: it takes ${SHADOW_BAR.same} of the newest ${SHADOW_BAR.compared}`;
	return bar.compared - bar.same > SHADOW_BAR.compared - SHADOW_BAR.same
		? `${said}: it takes ${SHADOW_BAR.same} of the newest ${SHADOW_BAR.compared}, so the ones that did not agree have to be followed by better ones`
		: `${said}: ${left} more ${left === 1 ? what : `${what}s`} to the bar`;
}
