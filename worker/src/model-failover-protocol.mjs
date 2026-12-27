import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";
export const PROVIDER_FAILURE_KINDS = Object.freeze(["rate-limited", "quota-exhausted", "overloaded", "context-overflow"]);
export const MODEL_WHY = Object.freeze(["primary", "fallback-cooldown", "fallback-window", "fallback-unavailable", "fallback-context", "random", "random-subscription-limit"]);
/**
 * The closed subscription quota codes a signed `providerFailure` may name, and the only ones subscription-quota.mjs
 * records. The runner's SUBSCRIPTION_QUOTA_CODES (image/runner/src/provider-failure.mjs), which a worker cannot import at
 * run time, is pinned equal to this list by worker/test/model-failover.test.mjs. Issue #960 added ChatGPT's two
 * non-retryable usage limits, and issue #1397 the Google AI Ultra plan's allowance, `plan_allowance_exhausted`, a code of
 * pi-dispatch's own that the runner signs from Google's structured answer (PLAN_ALLOWANCE_CODE).
 */
export const SUBSCRIPTION_QUOTA_CODES = Object.freeze(["usage_limit_reached", "usage_not_included", "rate_limit_exceeded", "quota_exhausted", "subscription_sharing_usage_limit_exceeded", "subscription_sharing_workplace_individual_usage_limit_exceeded", "plan_allowance_exhausted"]);
/**
 * The plan allowance's code (issue #1397). It goes with a route whose models share one allowance
 * (subscription-routes.mjs `quota.allowance`) and with no other: that route signs no other code, and no other route
 * signs it, so a provider's own code can never read as a plan's allowance, nor the reverse.
 */
export const PLAN_ALLOWANCE_CODE = "plan_allowance_exhausted";

/**
 * What the provider refused for certain (issue #1606), the exit line's `providerRefusal`: the balance behind the key is used up, the key
 * itself (a 401), or its access (a 403). The runner's own list is pinned equal by worker/test/model-failover.test.mjs. An image from before
 * it says nothing, which is read as a refusal that may pass.
 */
export const PROVIDER_REFUSALS = Object.freeze(["balance-exhausted", "key-refused", "access-refused"]);
export const providerRefusalOf = (value) => (PROVIDER_REFUSALS.includes(value) ? value : null);

export function providerFailureOf(value) {
	if (!value || typeof value !== "object" || Array.isArray(value) || !PROVIDER_FAILURE_KINDS.includes(value.kind)) return null;
	if (value.resetAt !== undefined && (!Number.isSafeInteger(value.resetAt) || value.resetAt < 0 || value.resetAt > 253_402_300_799_999)) return null;
	if (value.subscriptionCode !== undefined && !SUBSCRIPTION_QUOTA_CODES.includes(value.subscriptionCode)) return null;
	// A subscription provider is one the route table holds (subscription-routes.mjs, issue #1397).
	if (value.subscriptionCode !== undefined && !SUBSCRIPTION_ROUTE_PROVIDERS.includes(value.subscriptionProvider)) return null;
	if (value.subscriptionProvider !== undefined && !SUBSCRIPTION_ROUTE_PROVIDERS.includes(value.subscriptionProvider)) return null;
	if (value.subscriptionCode !== undefined && (value.subscriptionCode === PLAN_ALLOWANCE_CODE) !== (subscriptionRoute(value.subscriptionProvider).quota.allowance !== null)) return null;
	return { kind: value.kind, ...(value.resetAt !== undefined ? { resetAt: value.resetAt } : {}), ...(value.subscriptionCode ? { subscriptionCode: value.subscriptionCode } : {}), ...(value.subscriptionProvider ? { subscriptionProvider: value.subscriptionProvider } : {}) };
}
