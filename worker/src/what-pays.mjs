/**
 * What pays for the start of a job on a plan, in the one order there is (issue #1751, `REQ-PLAN-CREDIT`, `REQ-WORK-LOGINS`):
 *
 *   plan     the job's own login, inside its plan
 *   credit   the API credit that came with that plan: paid for already, and what is left is gone at the end of its cycle
 *   next     the next login of the person's list with room, each first by its plan and then by its credit
 *   extra    paid extra usage of the job's OWN login, where its owner turned it on: money on the bill, so last
 *   wait     until the first of these has room
 *
 * Every place that decides walks it with `whatPays`: `check` (subscription-runtime.mjs) over `plan`, `credit` and `extra` of one login,
 * `nextLogins` (login-next.mjs) over `credit` and `next`, and the console over all of it (`paysOf`, admin/src/login-reach.mjs). It is the order for a START. A run never
 * changes what pays for it, and where a plan fills up under a run the provider bills the rest of that run by itself.
 */
export const PAY_ORDER = Object.freeze(["plan", "credit", "next", "extra", "wait"]);

/**
 * The first of `steps` in that order that answers: `{ by, got }`, or null where none does. A step is a function that answers null (or
 * nothing) where it cannot pay; one that is left out is not asked, and none after the one that pays is asked either.
 */
export async function whatPays(steps) {
	for (const by of PAY_ORDER) {
		const got = Object.hasOwn(steps, by) ? await steps[by]() : null;
		if (got !== null && got !== undefined) return { by, got };
	}
	return null;
}
/**
 * A pool's or a fallback list's choice, free before paid: `pick(check)` is the walk over its models (model-selection.mjs, model-failover.mjs),
 * asked first with every model that would only start on paid extra usage held as full, so that another model of the job goes before it. It is
 * asked again with them only where none was left. A next login with room still goes before that money (login-next.mjs `beforePaid`).
 */
export async function pickPaidLast(pick, check) {
	let paid = false;
	const first = await pick(check === null ? null : async (candidate) => {
		const answer = await check(candidate);
		const extra = (Array.isArray(answer?.managed) ? answer.managed : []).filter((row) => row.onExtraUsage === true);
		if (extra.length === 0) return answer;
		paid = true;
		return check({ ...candidate, planOnly: [...new Set([...(candidate.planOnly ?? []), ...extra.map((row) => row.provider)])] });
	});
	return !paid || !first.wait ? first : pick(check);
}
/** The same where every step knows its answer at once: a page, which reads what the machines published. */
export function whatPaysNow(steps) {
	for (const by of PAY_ORDER) {
		const got = Object.hasOwn(steps, by) ? steps[by]() : null;
		if (got !== null && got !== undefined) return { by, got };
	}
	return null;
}
