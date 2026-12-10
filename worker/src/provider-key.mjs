/**
 * Which of a provider's credential variables is the one to write, and to name (issue #311).
 *
 * pi's list for a provider is pi's to give: `providerKeyCandidates` in env-allowlist.mjs recovers it from
 * `findEnvKeys` and no copy of it exists anywhere. What pi's list does NOT say is which of its entries is a
 * subscription login rather than a service credential, and that distinction is needed in two places at once:
 * `doctor` has to NAME a variable for an operator to set, and the worker has to CHOOSE one to inject an
 * `auth.json` api-key login under. Those two must never answer differently -- a doctor line naming a
 * variable the worker does not write is exactly the drift issue #286 was about.
 *
 * A SEPARATE MODULE with no imports at all, on the reserved-env.mjs precedent, because the import
 * direction rules out both of the obvious homes. `env-allowlist.mjs` cannot import `doctor.mjs`: that
 * would drag doctor's whole graph into the job path to read one regex. `doctor.mjs` cannot statically
 * import `env-allowlist.mjs` either -- it reaches it through a DYNAMIC import on purpose, so that pi is
 * not loaded before doctor's own Node-floor check has run and printed. A third module with no
 * dependencies is the only shape that lets both have this for free.
 */

// The ONE credential fact this project holds itself, and it has to hold one: this is a statement ABOUT a
// credential that must NOT be used, so it cannot come from pi's table of credentials that DO work --
// that table says which variables pi reads, never which of them is a subscription login.
// Checked and rejected: pi's provider descriptors carry an `auth.oauth` block, but it is per-PROVIDER,
// not per-variable -- `github-copilot` has one and exactly ONE key variable, so "this provider supports
// oauth" cannot name WHICH variable is the token.
// A suffix rule rather than a one-name set, because the expensive direction is the false green: the day
// pi adds a second provider's OAuth variable a set would silently bless it. Pinned against pi in
// worker/test/provider-key.test.mjs -- never against a second copy of a table.
export const OAUTH_KEY_RE = /_OAUTH_TOKEN$/;

// The second fact of the same kind, added with the pi 0.99.1 bump (issue #509): a variable pi reads for a
// provider that is NOT an API key, because pi sends it as a different header. At 0.99.1 pi lists
// ANTHROPIC_AUTH_TOKEN FIRST for `anthropic` (pi-ai/dist/env-api-keys.js getApiKeyEnvVars), and its
// resolver (pi-ai/dist/providers/anthropic.js) sends it as `Authorization: Bearer <value>` AHEAD of both
// ANTHROPIC_OAUTH_TOKEN and ANTHROPIC_API_KEY. Without this rule `apiKeyVariable` picked it: an auth.json
// API key would have been written into the container under the bearer name, so pi would send it as
// `Authorization: Bearer` rather than as the `x-api-key` an API key travels in, and doctor would have told
// an operator to set the bearer variable.
// pi's own `getEnvApiKey` skips it for the same reason, which is the evidence that the distinction is real
// rather than ours. A suffix rule, for OAUTH_KEY_RE's reason: a set naming one variable would silently
// bless the next provider's bearer variable. Pinned against pi in worker/test/provider-key.test.mjs.
export const BEARER_KEY_RE = /_AUTH_TOKEN$/;

// These browser setup routes require host authentication guidance even when pi exposes
// a token-shaped environment slot. This policy does not change runtime credential loading.
// `google-ai-ultra` (pi 1.9.0) is a Google AI Ultra plan sign-in with no key variable at all. Since issue #1397 a
// subscription connection binds it, signs in on its owner host and hands a bound job the plan's access token; it is
// listed here for its guidance, and a job on it that no connection binds is refused before it spends.
export const HOST_AUTH_PROVIDERS = Object.freeze(["amazon-bedrock", "github-copilot", "google-ai-ultra", "google-vertex", "openai-codex"]);
export function needsHostAuthentication(provider) {
	return HOST_AUTH_PROVIDERS.includes(provider);
}

/**
 * Why a variable pi reads is not an API key, or null when it is one. The two answers need different
 * advice, so the caller is told which: an OAuth token is a subscription login that expires, a bearer token
 * is a credential pi sends in another header and reads BEFORE the API key.
 */
export function nonApiKeyKind(name) {
	if (OAUTH_KEY_RE.test(name)) return "oauth";
	if (BEARER_KEY_RE.test(name)) return "bearer";
	return null;
}

/**
 * pi's own test for a subscription token in an API-key slot, restated: `isOAuthToken` in
 * pi-ai/dist/api/anthropic-messages.js is `apiKey.includes("sk-ant-oat")`, applied to the value whatever
 * variable carried it, so such a token in ANTHROPIC_API_KEY is sent as a subscription login. Restricted to
 * `anthropic`, the provider whose credential this is; the value itself is never printed. Here rather than in
 * doctor (issue #967) because the worker asks it too, of a run secret declared as the job's credential, and the
 * two must not drift into two spellings of one test.
 */
export function isOAuthTokenValue(provider, value) {
	return provider === "anthropic" && typeof value === "string" && value.includes("sk-ant-oat");
}

/**
 * The api-key variable to write and to name, given pi's candidate list for a provider in pi's own
 * precedence order. Never the OAuth token and never the bearer token, whatever that precedence says: pi
 * returns ANTHROPIC_AUTH_TOKEN then ANTHROPIC_OAUTH_TOKEN before ANTHROPIC_API_KEY, "set your subscription
 * login" is wrong advice for an unattended service, and an api-key credential written under either name
 * would be a value whose variable lies about what it is (under the bearer name pi would also send it in
 * the wrong header). Falls back to the first candidate only for a provider with no API-key variable at
 * all, which is no provider pi has today; `null` for a provider pi reads no key variable for, which is the
 * caller's cue to refuse rather than to guess.
 */
export function apiKeyVariable(candidates) {
	return candidates.find((name) => nonApiKeyKind(name) === null) ?? candidates[0] ?? null;
}

/**
 * `declaredProviderKey`'s rule (env-allowlist.mjs, whose comment says why each condition holds), with pi's candidate list
 * for a provider handed in (`candidatesOf`): the worker hands pi's own (`providerKeyCandidates`), and the console, which
 * loads no provider SDK, the generated table pinned to it (`providerKeyNames`, provider-key-names.mjs). ONE rule (issue
 * #1155), so the pickup's credential gate and the model role edit preview agree on which providers a job brings its own
 * key for.
 */
export function declaredKeyName(job, { forwardEnv = [], candidatesOf = () => [] } = {}) {
	const provider = job?.provider;
	if (typeof provider !== "string" || provider === "" || needsHostAuthentication(provider)) return null;
	const name = apiKeyVariable(candidatesOf(provider));
	// `apiKeyVariable` falls back to a provider's first candidate when none is an API key: no provider has that shape
	// at the pin, and if one appears its token must not become a declared credential by that fallback.
	if (name === null || nonApiKeyKind(name) !== null) return null;
	const secrets = job?.secrets;
	if (secrets === null || typeof secrets !== "object" || !Object.hasOwn(secrets, name)) return null;
	const files = job?.secretFiles;
	if (files !== null && typeof files === "object" && Object.hasOwn(files, name)) return null;
	if (Array.isArray(forwardEnv) && forwardEnv.includes(name)) return null;
	return name;
}

/**
 * The model routes beside a job's main one that the processor asks a credential for (issue #1155: one list for the processor
 * and the console): `roles`, a decision model on another provider than the job's (a watch rule's `decide` model, a grouping
 * job's classifier, an answer draft's decision model, a dispatcher decision's model), each asked at the pickup's credential gate; and `auxiliary`, one per
 * provider of `run.auxiliaryModels` other than the job's own, with its first model there, asked after the secret resolver.
 * Each `{ provider, model }`.
 */
export function credentialRoutes(job) {
	const roles = [];
	for (const [flag, ref] of [[job?.watch, job?.watchDecisionModel], [job?.questionGrouping, job?.questionGroupModel], [job?.answerDraft, job?.answerDecisionModel], [job?.dispatcherDecision, job?.dispatcherDecisionModel]]) {
		if (flag && ref && ref.provider !== job.provider) roles.push({ provider: ref.provider, model: ref.id });
	}
	const auxiliary = new Map();
	for (const ref of job?.auxiliaryModels ?? []) {
		const provider = ref.slice(0, ref.indexOf("/"));
		if (provider !== job.provider && !auxiliary.has(provider)) auxiliary.set(provider, { provider, model: ref.slice(provider.length + 1) });
	}
	return { roles, auxiliary: [...auxiliary.values()] };
}

/**
 * The providers a job needs a HOST's credential for (issue #1155): its own, each of `credentialRoutes`, less every one whose
 * API key the job declares in its run secrets (`declaredKeyName`), since that secret is then its credential and the host is
 * not asked. The console's model role edit preview asks it of a job in line under the role map as it stands and as proposed,
 * against the providers a host publishes a credential for (`credProviders`, host-registry.mjs).
 */
export function hostCredentialProviders(job, { forwardEnv = [], candidatesOf = () => [] } = {}) {
	const { roles, auxiliary } = credentialRoutes(job);
	const providers = [job?.provider, ...roles.map((ref) => ref.provider), ...auxiliary.map((ref) => ref.provider)].filter((provider) => typeof provider === "string" && provider !== "");
	return [...new Set(providers)].filter((provider) => declaredKeyName({ ...job, provider }, { forwardEnv, candidatesOf }) === null);
}
