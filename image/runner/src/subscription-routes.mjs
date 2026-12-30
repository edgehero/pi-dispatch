/**
 * The subscription route table (issue #1397): one frozen entry per provider a subscription connection may bind, holding
 * every value the code once chose between ChatGPT and Claude with a two-way test (`provider === "openai" ? x : y`). Such
 * a test handed every provider that was not `openai` Claude's value, so a third provider would have run on Claude's
 * variable, endpoint and token shape without a word. Now a new provider is one entry here, and a provider with none is
 * refused: `subscriptionRoute` throws, and a membership test reads `SUBSCRIPTION_ROUTE_PROVIDERS`. No caller has a
 * fallback.
 *
 * Data only, with no import: the read-only policy parser (auth-policy.mjs), the console and the runner all read it, and
 * none of them may pull in an adapter, OAuth code or a provider SDK (auth-policy.test.mjs bundles the parser to check).
 * image/runner/src/subscription-routes.mjs is a byte-identical copy, since the runner cannot import the worker
 * (image/runner/test/community-auth-adapter.test.mjs holds the two equal).
 *
 * Each field is read by a branch that existed before the table:
 * - `name`: the subscription as doctor's lines name it.
 * - `company`: the provider that signs a connection in, revokes it and reports its usage, as the console's auth previews
 *   name it.
 * - `env`: the variable the job's access token travels in (auth-connections.mjs `prepareSnapshot`, the credential drop,
 *   the runner's `subscriptionAccess`). One of `keyEnv`, or, for a provider pi reads no key variable for, a variable of
 *   pi-dispatch's own (reserved-env.mjs, so neither `run.secrets` nor `PI_FORWARD_ENV` can set it).
 * - `keyEnv`: the variables pi reads the provider's key from (none for a plan pi signs in to only). A request option that
 *   sets one of any route's to anything but the access token is an override (subscription-credentials.mjs
 *   `subscriptionRequestOverrides`).
 * - `clearEnv`: `keyEnv`, the variable that points the provider elsewhere and `env`, which a second pi runtime in the
 *   runner is built without (`withoutSubscriptionEnv`, issue #1245).
 * - `store`: the credential type under which the runner puts the token, or its stand-in, into pi's AuthStorage.
 * - `inject`: where the token is put on a call: pi's `apiKey` request option (which `getAuth` and `prepareRequest` read),
 *   or the `authorization` header as a bearer. The job path carries only the modes the runner implements
 *   (community-auth-adapter.mjs `RUNNER_ROUTE_MODES`); an entry of another route is refused before spend there, and the
 *   worker refuses it first (auth-policy.mjs `JOB_ROUTE_MODES`).
 * - `authHeaders`: the request headers that carry the route's credential or pick its account, lower case. The runner
 *   takes every route's off a subscribed call (subscription-credentials.mjs `AUTH_HEADERS`, their union), and a caller
 *   that sets one is an override. Google's are its API key and the project a call is billed to (issue #1397), beside
 *   the bearer: either would move a plan call onto another account.
 * - `api`, `baseUrl`: the one api and endpoint a subscription call may use (`auth.check`,
 *   `validateSubscriptionRequest`, and a community adapter's registration).
 * - `token`: the access token's shape, a name in `SUBSCRIPTION_TOKEN_SHAPES`.
 * - `native`: pi's own provider carries the subscription, so every registration of the provider is refused. False is a
 *   reviewed community adapter that registers it: staged, verified, loaded and sealed, its legacy pi-ai calls refused.
 * - `decisions`: whether a decision model (a watch, question-group or answer decision role, `models.classify`) may run
 *   on the subscription.
 * - `catalog`: the pi catalog the connection's models must be in (subscription-catalog.mjs `SUBSCRIPTION_CATALOGS`,
 *   held equal by worker/test/subscription-routes.test.mjs), or null. A quota refusal named for it is also taken.
 * - `notionalTwin`: the pi provider whose list price a notional call of the route is counted at, or null for a route whose
 *   own models carry their list price. pi prices the Google AI Ultra plan's models at $0, so a plan call is counted at the
 *   Gemini API's price for the same model id, `google/<id>`, from the price table the runner pins at install (issue
 *   #1397). That count is the job's list-price allowance (`run.maxSubscriptionUsd`), a resident's day hold and the
 *   record's `costNotional`, never a charge: the call bills nothing. A plan model with no twin, or one priced at zero
 *   throughout, cannot be counted, so the allowance refuses its calls (usage-meter.mjs `notionalTwinEntry`).
 * - `quota.usage`: the quota is read from the adapter's usage endpoint, so a throttle (any 429, which the runner marks
 *   with the provider) invalidates the reading and reads it again.
 * - `quota.needsUsage`: admission reads usage first when the stored reading is stale.
 * - `quota.extraUsage`: the usage read says whether paid extra usage is on, and admission without a credit needs it
 *   known off. Where it is false, doctor names each connection with no credit (`notionalChatgptChecks`).
 * - `quota.reserve`: the deployment quota reserve (`PI_QUOTA_RESERVE_PERCENT`) holds its jobs.
 * - `quota.normalizer`: which normalizer reads the adapter's usage payload (subscription-quota.mjs), or null for a route
 *   whose adapter reads no usage that admission may judge.
 * - `quota.shown`: which normalizer reads a usage payload that is only shown (plan-use.mjs, issue #1746), or null. Such a
 *   number is kept apart from the quota evidence and no admission reads it, so a wrong or a failed one holds no job.
 * - `quota.events`: a quota code may come as an error event inside a 200 event stream on `api`, which the runner reads.
 * - `quota.allowance`: the period of the one allowance every model of the route shares, or null. On a route with one
 *   ("monthly", the Google AI Ultra plan) the runner reads a refusal of that allowance from the provider's structured
 *   answer on `api` (provider-failure.mjs `googleInteractionsEvidence`), never from a code in its error body, and signs
 *   `plan_allowance_exhausted`, a code of pi-dispatch's own, which the worker records as a window of that period
 *   (subscription-quota.mjs `normalizeSubscriptionQuotaError`). A route with none signs only the codes its provider
 *   names in its error body, recorded as an `other` window. Never both: the failover wire refuses the plan's code for a
 *   route with none, and every other code for a route with one (model-failover-protocol.mjs `providerFailureOf`).
 * - `refreshFetch`: where the runner swaps in a renewed token at the transport and repeats a 401 once
 *   (subscription-refresh-fetch.mjs), or null: a POST to `path` on `baseUrl`'s origin whose `header` holds `scheme`, a
 *   space and a token this job was issued, and that carries none of the `unless` headers (another credential, which is
 *   left as it is).
 */

const freeze = (value) => {
	for (const inner of Object.values(value)) if (inner !== null && typeof inner === "object") freeze(inner);
	return Object.freeze(value);
};

export const SUBSCRIPTION_ROUTES = freeze({
	openai: {
		provider: "openai",
		name: "ChatGPT",
		company: "OpenAI",
		env: "OPENAI_API_KEY",
		keyEnv: ["OPENAI_API_KEY"],
		clearEnv: ["OPENAI_API_KEY", "OPENAI_BASE_URL"],
		store: "api_key",
		inject: "apiKey",
		authHeaders: ["authorization", "api-key", "openai-organization", "openai-project"],
		api: "openai-responses",
		baseUrl: "https://api.openai.com/v1",
		token: "not-sk",
		native: true,
		decisions: false,
		catalog: "openai-codex",
		notionalTwin: null,
		quota: { usage: false, needsUsage: false, extraUsage: false, reserve: false, normalizer: "openai", shown: null, events: true, allowance: null },
		refreshFetch: null,
	},
	anthropic: {
		provider: "anthropic",
		name: "Claude",
		company: "Anthropic",
		env: "ANTHROPIC_OAUTH_TOKEN",
		keyEnv: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"],
		clearEnv: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_BASE_URL"],
		store: "api_key",
		inject: "apiKey",
		authHeaders: ["authorization", "x-api-key", "anthropic-organization-id"],
		api: "anthropic-messages",
		baseUrl: "https://api.anthropic.com",
		token: "sk-ant-oat",
		native: false,
		decisions: true,
		catalog: null,
		notionalTwin: null,
		quota: { usage: true, needsUsage: true, extraUsage: true, reserve: true, normalizer: "claude", shown: null, events: false, allowance: null },
		refreshFetch: { path: "/v1/messages", header: "authorization", scheme: "Bearer", unless: ["x-api-key"] },
	},
	// Issue #1397: the Google AI Ultra plan (pi 1.9.0), pi's own provider with a sign-in and no key variable. Its owner
	// host signs in and renews with pi's pinned protocol code (oauth-google-ai-ultra.mjs); a job gets only the access
	// token, which the runner sends as the one `Authorization` bearer of each call over an `oauth` stand-in in pi's store
	// (image/runner/src/subscription-credentials.mjs). Google sells no extra usage on the plan and says how much
	// of its month is used only to be shown (issue #1746), and pi prices its models at $0, so a plan call is counted at its Gemini API twin's list price. Its four models
	// share one monthly allowance, which a refusal names in Google's structured answer.
	"google-ai-ultra": {
		provider: "google-ai-ultra",
		name: "Google AI Ultra",
		company: "Google",
		env: "PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN",
		keyEnv: [],
		clearEnv: ["PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN"],
		store: "oauth",
		inject: "authorization",
		authHeaders: ["authorization", "x-goog-api-key", "x-goog-user-project"],
		api: "google-interactions",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		token: "google-bearer",
		native: true,
		decisions: false,
		catalog: "google-ai-ultra",
		notionalTwin: "google",
		quota: { usage: false, needsUsage: false, extraUsage: false, reserve: false, normalizer: null, shown: "google", events: false, allowance: "monthly" },
		refreshFetch: null,
	},
});

/**
 * The providers, in the order every list derived from the table keeps (the policy's `SUBSCRIPTION_PROVIDERS` among
 * them).
 */
export const SUBSCRIPTION_ROUTE_PROVIDERS = Object.freeze(Object.keys(SUBSCRIPTION_ROUTES));

/**
 * The most subscriptions one job holds: one per provider, so the number of providers. Every count bound reads it (the
 * credential drop's writer and reader, a resident's snapshots, the runner's entries, a child's adapter roots), never a
 * literal, and worker/test/subscription-routes.test.mjs refuses a literal bound in the table's readers. It bounds the
 * count only: two rows of one provider still pass it, and the place that needs them apart says so itself.
 */
export const SUBSCRIPTION_ROUTE_LIMIT = SUBSCRIPTION_ROUTE_PROVIDERS.length;

/**
 * The access token shapes a route's `token` names, the check every reader of a token shares (the store, the drop and
 * the runner each add their own bounds and grammar).
 */
export const SUBSCRIPTION_TOKEN_SHAPES = Object.freeze({
	// A ChatGPT sign-in's bearer, never an API key: pi's openai-responses route takes a key that does not start with
	// `sk-` as the sign-in (`isChatGPTSignIn`), so an `sk-` value would leave the subscription for the API.
	"not-sk": (token) => !token.startsWith("sk-"),
	// A Claude OAuth token, which pi's anthropic-messages route tells by this text (`isOAuthToken`).
	"sk-ant-oat": (token) => token.startsWith("sk-ant-oat"),
	// A Google OAuth access token (issue #1397): printable ASCII with no space, 20 to 4096 characters, and never a Gemini
	// API key, which starts `AIza` and would bill the API instead of the plan. Its format is Google's to change (today's
	// start `ya29.`, which is not required here), so only what a bearer cannot be is refused.
	"google-bearer": (token) => token.length >= 20 && token.length <= 4096 && /^[\x21-\x7e]+$/.test(token) && !token.startsWith("AIza"),
});

/** The route of `provider`, or a throw for a provider with none: no caller falls back to another provider's values. */
export function subscriptionRoute(provider) {
	if (typeof provider !== "string" || !Object.hasOwn(SUBSCRIPTION_ROUTES, provider)) throw new Error("subscription-route-unknown");
	return SUBSCRIPTION_ROUTES[provider];
}

/** Whether `token` is a string of `provider`'s token shape. Throws for a provider with no route. */
export function subscriptionTokenShaped(provider, token) {
	const shaped = SUBSCRIPTION_TOKEN_SHAPES[subscriptionRoute(provider).token];
	return typeof token === "string" && shaped(token);
}
