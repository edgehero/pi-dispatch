/**
 * The models and providers a job names. A leaf that loads no provider's SDK: the console reads what a job asks of its agent (`agent-needs.mjs`), and its bundle may not hold one.
 */
/** The model a job of a closed kind decides with beside its own, `{ provider, model }`, or null: its provider's key goes along. */
export function roleModelOf(job) {
	return (job?.answerDraft && job.answerDecisionModel) || (job?.questionGrouping && job.questionGroupModel) || (job?.watch && job.watchDecisionModel) || (job?.dispatcherDecision && job.dispatcherDecisionModel) || null;
}

/** Every provider a job may call: its own, its role's, its auxiliary models' and the ones its models list allows. */
export function jobProviders(job) {
	const role = roleModelOf(job);
	const refs = [...(Array.isArray(job?.auxiliaryModels) ? job.auxiliaryModels : []), ...(Array.isArray(job?.models) ? job.models : [])];
	return [...new Set([job?.provider, role?.provider, ...refs.map((ref) => (typeof ref === "string" && ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : null))])].filter((name) => typeof name === "string" && name !== "");
}
