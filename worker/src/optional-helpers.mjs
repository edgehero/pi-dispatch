import { modelListProblem } from "./model-ref.mjs";

/**
 * Helpers a job may go without (issue #1847, `REQ-SUBSCRIPTION-AUTHENTICATION`, "A helper a job may go without").
 *
 * A job's `run.auxiliaryModels` are models its extensions may call beside its own: a second opinion, a panel. Until this, a plan of one of
 * them that was full held the whole job, for days where it was a weekly limit, and a sign-in that ended stopped a run of hours.
 *
 * WHO SAYS IT. A person, in two places: `run.optionalModels` on an automation, and `PI_OPTIONAL_MODELS` for the machine. The automation's
 * list wins where it is there, an empty one included ("none here"). Both only name models: one that is no helper of the job counts for nothing,
 * so the job's own model, its fallbacks, its pool and the models for its decisions can never be left out (`auxiliaryRoute`).
 *
 * The automation's list is read from the reviewed file at each pickup, as `run.quotaReserve` is, and never carried on the job.
 */

/**
 * Why a run went without a helper: its plan was full, at the part its owner keeps back, signed out, the run was on the credit of that plan, which
 * pays for no helper, or its sign-in ended while the run was at work.
 */
export const MISSING_HELPER_WHY = Object.freeze(["full", "reserve", "signed-out", "credit", "ended"]);
/** The waits of a login that leave an optional helper out. Every other answer about it holds or refuses the job, as for a helper that is needed. */
const WAITS = Object.freeze({ "subscription-quota": "full", "subscription-reserve": "reserve", "login-signed-out": "signed-out" });
export const missingHelperWhy = (answer) => (answer?.ok === true || !Object.hasOwn(WAITS, answer?.wait ?? "") ? null : WAITS[answer.wait]);

const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The problem with an automation's `run.optionalModels`, or null. An empty list is a person's word that it needs every helper. */
export function optionalModelsProblem(value, auxiliaryModels) {
	if (!Array.isArray(value)) return "must be an array of provider/model strings";
	if (value.length === 0) return null;
	const problem = modelListProblem(value);
	if (problem !== null) return problem;
	return value.every((ref) => (Array.isArray(auxiliaryModels) ? auxiliaryModels : []).some((helper) => same(ref, helper))) ? null : "has an entry that is not in run.auxiliaryModels";
}

/** The helpers of `job` that `named` lets it go without, in the job's own spelling. `isHelper(ref)` is the runtime's judge. None for a council: each member is its point. */
export function optionalHelpersOf(job, named, isHelper) {
	if (!Array.isArray(named) || named.length === 0 || !Array.isArray(job?.auxiliaryModels)) return [];
	if (job.purpose === "council" || job.kind === "council" || job.council !== undefined) return [];
	return job.auxiliaryModels.filter((ref) => named.some((one) => same(one, ref)) && isHelper(ref));
}

/** `job` without these helpers: out of what it may call, and out of its role map where a role points to one. The same job where nothing is left out. */
export function withoutHelpers(job, missing) {
	const refs = (missing ?? []).map(({ model }) => model);
	if (refs.length === 0) return job;
	const { auxiliaryModels = [], ...rest } = job;
	const left = auxiliaryModels.filter((ref) => !refs.includes(ref));
	return {
		...rest,
		...(Array.isArray(job.models) ? { models: job.models.filter((ref) => !refs.some((one) => same(one, ref))) } : {}),
		...(left.length > 0 ? { auxiliaryModels: left } : {}),
		...(job.modelRoles === undefined ? {} : { modelRoles: Object.fromEntries(Object.entries(job.modelRoles).filter(([, ref]) => !refs.includes(ref))) }),
	};
}

/** What a run record keeps of them, `[{ model, why, at? }]`, or null. `at` is when a sign-in ended during the run. */
export function recordedMissingHelpers(value) {
	if (!Array.isArray(value)) return null;
	const out = [];
	for (const row of value) {
		if (row === null || typeof row !== "object" || modelListProblem([row.model]) !== null || !MISSING_HELPER_WHY.includes(row.why) || out.some((one) => one.model === row.model)) continue;
		out.push({ model: row.model, why: row.why, ...(row.why === "ended" && Number.isSafeInteger(row.at) && row.at > 0 ? { at: row.at } : {}) });
	}
	return out.length === 0 ? null : out.slice(0, 16);
}
