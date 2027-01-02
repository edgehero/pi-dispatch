// env-internal PI_SUBSCRIPTION_AUTH: host-approved access snapshot metadata, never an operator override.
/**
 * Build the EXACT environment a job container receives. Never a pass-through.
 *
 * `no-broad-env-into-container` is a BLOCKER, and for good reason: `ANTHROPIC_OAUTH_TOKEN` (and, from
 * the pi 0.99.1 pin on, `ANTHROPIC_AUTH_TOKEN` ahead of it) silently outranks `ANTHROPIC_API_KEY`, so one
 * stray host variable would redirect which credential every job spends, with no error and no log line.
 * So we forward a closed set.
 *
 * The provider key variable is DERIVED from pi's own table, not hardcoded. Deriving it means any of
 * pi's ~40 providers works with no code change here, and the list cannot drift when pi adds one, as a
 * hand-copied table would. `getApiKeyEnvVars` (that table) is intentionally NOT exported by pi, which
 * is why `providerKeyCandidates` below has to recover it a different way.
 *
 * **There was a second wrapper here, `providerKeyVars`, and it is GONE (issue #309).** It was a
 * one-line pass-through to `findEnvKeys(provider, hostEnv)`, which filters pi's list by PRESENCE and
 * returns a single `undefined` for both "no such provider" and "known provider, nothing set". Every
 * caller it ever had asked it the wrong question: `resolveProviderCredential` wanted the names and
 * read the values elsewhere (issue #311), and `secrets.mjs`'s reserved-name gate wanted what a trigger
 * may not NAME, which is a property of the provider and not of this host. The presence filter also
 * leaks: pi's `getProviderEnvValue` is `env?.[name] || process.env[name]`, so it reports names the
 * MACHINE carries as well. It is deleted rather than re-documented because an exported helper that
 * answers a subtly wrong question does not stay uncalled; both defects in this cluster were somebody
 * reaching for it. pi's own behaviour is still pinned, against `findEnvKeys` directly, in
 * `worker/test/env-allowlist.test.mjs`.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { findEnvKeys } from "@earendil-works/pi-ai/compat";
import { getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { codemodeWorkersOf, DEFAULT_JOB_SIZE, jobSizeEnv } from "./job-size.mjs";
import { egressEnv } from "./egress.mjs";
import { RECEIVER_ONLY_VARS, forgeSpec } from "./forges.mjs";
import { apiKeyVariable, declaredKeyName, isOAuthTokenValue } from "./provider-key.mjs";
import { isDeterminateFsCode } from "./transient.mjs";
import { KEYLESS_HOW, keylessVerdict, providerRenameHint, readOverlayModels, RENAMED_PROVIDERS } from "./model-endpoints.mjs";
import { KEYLESS_ENV_NAME, isMcpTokenEnvName, isPrivateEndpointEnvName, privateEndpointEnvNames } from "./reserved-env.mjs";
import { mcpTokenEnv } from "./mcp-grants.mjs";
import { AWAIT_INPUT_ENV_VALUES } from "./question-contract.mjs";
import { turnsForContainer } from "./no-limit.mjs";

function configError(message) {
	const error = new Error(message);
	error.piDispatchConfig = true;
	return error;
}

/**
 * An environment in which EVERY variable is set, used only to interrogate pi.
 *
 * `findEnvKeys(provider, env)` filters pi's own candidate list by PRESENCE, so against an env where
 * nothing is absent the filter is the identity and the return value IS pi's table for that provider,
 * in pi's own precedence order. That is how `providerKeyCandidates` recovers a list pi deliberately
 * does not export (`getApiKeyEnvVars` is module-private). It is a dependency on pi filtering rather
 * than short-circuiting, which is stated here rather than discovered later: it holds at the pin, it is
 * round-tripped for every provider by env-allowlist.test.mjs, and CONST-PI-VERSION-PINNED is what
 * makes that test the upgrade gate.
 *
 * A Proxy rather than a literal, and the second reason is the load-bearing one:
 *   - the candidate NAMES are the thing being asked for, so they cannot be enumerated in advance;
 *   - `getProviderEnvValue` (pi-ai/dist/utils/provider-env.js) falls back to the REAL `process.env`
 *     for any name the injected env has no value for. A plain `{}` therefore answers with whatever the
 *     machine happens to export -- a doctor run on a laptop would disagree with the server it is
 *     diagnosing, and every test injecting a fake env would be non-hermetic. A trap that always returns
 *     a non-empty string short-circuits that `||` before the fallback is reached.
 * Strings only: a symbol read (Symbol.toPrimitive and friends) answering with a string would make this
 * object lie about being one.
 */
const EVERY_VAR_SET = new Proxy({}, { get: (_target, name) => (typeof name === "string" ? "set" : undefined) });

/**
 * Every variable pi reads this provider's key from, in pi's precedence order, set or not. `[]` means pi
 * reads no API-key variable for this id -- either there is no such provider, or it authenticates some
 * other way. `piProviders` is what tells those two apart.
 *
 * This is the ONLY question this module asks pi about variable names, and that is the point (#286, #311,
 * #309). Asking `findEnvKeys(provider, hostEnv)` instead answers "what does this HOST have", conflates
 * "unknown provider" with "known provider, nothing set" in one `undefined`, and decides presence partly
 * from the real `process.env`. Three callers wanted three different things from it and all three were
 * better served by the candidate list plus a presence test of their own: `doctor` NAMES a variable an
 * operator should set, `resolveProviderCredential` reads values out of the env it was handed, and
 * `secrets.mjs` reserves what a trigger may not name.
 */
/**
 * `PI_SUBSCRIPTION_AUTH`'s value for these leased snapshots: the closed metadata the runner checks before it loads any
 * code, never a token. ONE spelling for a job's container and, since issue #1218, a resident's.
 */
export function subscriptionAuthValue(snapshots) {
	return JSON.stringify(snapshots.map(({ provider, connectionId, adapter, generation, expiresAt, deadlineAt, root, digest, notional }) => ({ provider, connectionId, adapter, generation, expiresAt, deadlineAt, ...(root ? { root, digest } : {}), ...(notional === true ? { notional: true } : {}) })));
}

export function providerKeyCandidates(provider) {
	// pi looks its provider up in a plain object literal, so an id that names an Object.prototype member
	// (`__proto__`, `constructor`, `toString`) resolves up the prototype chain. Up to 1.5.2 pi wrapped that
	// value in a list, so doctor would print `set [object Object] in .env`; since 1.6.0 (where an entry may be
	// a list of names) pi hands the value back as is and its own `.filter` throws. No provider is named like
	// that, so such an id is answered here, before pi is asked. The string filter stays on the RESULT for
	// anything else that is not a name. pricing.mjs guards pi's other generated lookups for the same reason.
	if (typeof provider !== "string" || provider in Object.prototype) return [];
	const found = findEnvKeys(provider, EVERY_VAR_SET);
	return Array.isArray(found) ? found.filter((name) => typeof name === "string") : [];
}

/**
 * pi's provider catalog, through the same side-effect-free specifier `pricing.mjs` uses -- never
 * `getProviders` from "/compat", which is a @deprecated alias for this exact function and reaching it
 * means loading compat's module-scope provider registration.
 *
 * Only ever consulted AFTER `providerKeyCandidates` comes back empty. At the 0.80.7 pin that order was
 * load-bearing: `radius` was a purely dynamic provider with a real key variable and no catalog entry, so
 * asking this first would have called a working configuration unknown. At the 0.99.1 pin (issue #509)
 * radius is a builtin provider (key variable RADIUS_API_KEY) and the catalog covers every id pi reads a key
 * for; env-allowlist.test.mjs pins that, and the order stays because it costs nothing and is the safe one
 * the day the two diverge again.
 */
export function piProviders() {
	return getBuiltinProviders();
}

/**
 * Resolve the provider credential(s) to inject, as `{ VAR_NAME: value }`.
 *
 * Primary source: the worker's own environment, by pi's expected variable name(s) (`findEnvKeys`).
 * Fallback (ON by default; `PI_AUTH_FROM_PI=0` forces env-only): when the env has none, read the credential
 * from the host's pi `auth.json`. This is a HOST-SIDE read of a host-held secret, injected via env exactly
 * like the env path — never a credential file mounted into the container (`CONST-TOKEN-SCOPED-PER-JOB`).
 * API-key credentials only; an OAuth/subscription login is refused (it expires, the container cannot refresh
 * it, and it is not the credential for an unattended service). Throws a config-tagged error (pre-spend
 * refusal) when neither source yields a credential.
 *
 * Third way in (issue #503), only for a provider pi does not know: a custom provider in the overlay `models.json`
 * whose every model is served by a declared `keyless` model endpoint passes with no credential, and the answer is
 * `{ PI_DISPATCH_KEYLESS: "keyless" }`, the fixed value its `"apiKey": "$PI_DISPATCH_KEYLESS"` resolves to in the job.
 * `modelEndpoints` is the pickup's snapshot `{ endpoints, models }` (never a read of its own), so the free gate and
 * the container env decide on the same declaration. A builtin provider whose baseUrl an operator pointed at a local
 * server is NOT keyless (a named residual): pi knows it, so it still needs its key.
 *
 * The answer is `resolveProviderCredentialAndSource`'s `env`, so every caller here gets the map it always did.
 */
export function resolveProviderCredential(args) {
	return resolveProviderCredentialAndSource(args).env;
}

/**
 * `resolveProviderCredential` with the branch that answered (issue #998): `{ env, source }`, `source` the closed word
 * the run record names (`MAIN_CREDENTIAL_SOURCES`, run-history.mjs): `host-env` for the worker's own environment, a
 * host-authenticated provider's variables included, `pi-login` for the host's pi `auth.json`, and `keyless` for a
 * declared keyless endpoint. One implementation, so the word cannot name a branch the map did not come from.
 */
export function resolveProviderCredentialAndSource({ provider, hostEnv, authFromPi = false, agentDir, readFile = readFileSync, forwardEnv = [], modelEndpoints = null }) {
	// The NAMES come from pi, the VALUES from `hostEnv`, and this asks each question of the thing that can
	// answer it (issue #311). It used to be one `providerKeyVars(provider, hostEnv)` call, which conflates
	// them: that is `findEnvKeys`, whose presence test falls back to the REAL `process.env` for any name the
	// given env lacks, so a name could be "present" on the strength of the machine and then be read out of
	// an env that does not carry it, yielding `{ NAME: undefined }` -- a credential-shaped answer with no
	// credential in it, and no fall through to the auth.json login that would have worked.
	//
	// `providerKeyCandidates` is the hermetic half of the same oracle, so the leaky question is not asked at
	// all rather than asked and corrected. The result is identical by construction: a name truthy in
	// `hostEnv` is always one `findEnvKeys` would have returned, and pi's precedence order is preserved.
	// Truthiness matches pi's own filter, so a name kept here is a name pi would read.
	//
	// Unreachable in the shipped worker, where `hostEnv` IS `process.env` and the two agree by identity. It
	// is the DI seam that was dishonest, which is worth fixing where the seam is the whole test surface.
	// ONE read per name, checked and returned, for the same reason: two reads could decide on one value and
	// ship another.
	const candidates = providerKeyCandidates(provider);
	// Issue #503: a provider pi does not know at all. The same two questions, in the same order, as the auth.json
	// refusal below and doctor's `noKeyVariableCheck`: no key variable, and not in pi's catalog. Such a provider can
	// never take a key through this gate (there is no variable to write it under), so it is answered HERE, before
	// auth.json is read: either it is keyless, or it is refused with both ways in named. That used to be decided
	// after an auth.json read, which could only end in a refusal too, and whose wording ("set the key in .env, or run
	// `pi login`") was advice no custom provider can follow.
	if (candidates.length === 0 && !piProviders().includes(provider)) {
		const ids = keylessEndpointsFor(provider, modelEndpoints);
		// The one variable this branch writes, fixed and non-secret. It is the credential's slot in the closed map,
		// so buildContainerEnv carries it exactly when this gate passes keyless, and on no other job.
		if (ids !== null) return { env: { [KEYLESS_ENV_NAME]: KEYLESS_VALUE }, source: "keyless" };
		// The overlay could not be read at this pickup for a TRANSIENT reason (index.mjs, `modelsUnreadable`): the provider
		// may well be keyless, so this is no verdict at all. UNTAGGED and marked transient, never `piDispatchConfig`: a
		// config refusal is permanent, refunded and commented publicly, and the same job may pass on the next attempt. The
		// processor turns this into an infra retry (CONST-RETRY-INFRA-ONLY); absent or invalid JSON stays determinate.
		const unreadable = modelEndpoints?.modelsUnreadable;
		if (unreadable && Array.isArray(modelEndpoints?.endpoints) && modelEndpoints.endpoints.length > 0) {
			const error = new Error(`the overlay models.json could not be read at this pickup (${unreadable.code}), so whether provider "${provider}" is keyless is not known yet`);
			error.piDispatchTransient = true;
			error.code = unreadable.code;
			throw error;
		}
		throw configError(unknownProviderMessage(provider, hintOverlay(provider, modelEndpoints, hostEnv)));
	}
	const held = candidates
		.map((name) => [name, hostEnv[name]])
		.filter(([, value]) => value);
	// EVERY held candidate is forwarded, in pi's order, including the two that are not API keys: a host
	// ANTHROPIC_OAUTH_TOKEN and (from the 0.99.1 pin, issue #509) a host ANTHROPIC_AUTH_TOKEN, which pi reads
	// FIRST among the variables and sends as `Authorization: Bearer`. Forwarded rather than refused, and the
	// choice is the same one for both: the operator put the variable in the worker's environment, a gateway
	// bearer token is a legitimate service credential, and the job env should carry what the worker's own
	// environment says rather than a filtered version of it.
	//
	// That does NOT make the job agree with pi on this host in every case, and the case where it does not
	// is stated rather than implied: the ENVIRONMENT is this function's first source and auth.json only its
	// fallback, while pi itself takes a stored api_key credential FIRST (pi-ai/dist/auth/helpers.js, "a
	// stored credential key wins") and the environment only without one. So with an api_key login in
	// auth.json AND a host token set, the job spends the token while `pi` on the host would spend the stored
	// key. Kept that way because the env-first order is this function's documented contract (its header)
	// and the token is the operator's explicit setting; `doctor` is where it is said out loud, a warning
	// that names the API key the token shadows and, in this case, that the auth.json key is not used while
	// the token is set.
	// What is NEVER done is WRITING an auth.json key under either token name: that choice is
	// `apiKeyVariable`'s, below.
	if (held.length > 0) {
		return { env: Object.fromEntries(held), source: "host-env" };
	}
	if (authFromPi) {
		const { name, value } = credentialFromPiAuth(provider, agentDir ?? defaultAgentDir(hostEnv), readFile, { hostEnv, forwardEnv });
		return { env: { [name]: value }, source: "pi-login" };
	}
	throw configError(`provider ${provider} has no configured credential in the worker environment. Set its key there, or, ${KEYLESS_HOW}.`);
}

/**
 * The run secret this job declares as its MAIN provider's credential (issue #967), as a variable name, or null.
 *
 * A trigger that binds the variable the worker itself would write for the job's provider (`OPENROUTER_API_KEY` for an
 * `openrouter` job) asks for that value to BE the job's credential. It wins over the host's key for that provider and
 * is exclusive: the host is not read, and an empty value refuses rather than falling back. Every gate asks this one
 * function, so the pickup's credential gate, the candidate gate of a random pool or a fallback, the secret resolver's
 * reserved set, the container env and doctor cannot disagree about which names count.
 *
 * Counted only when every one of these holds, and each refusal keeps today's `secret-name-reserved`:
 *   - the name is `apiKeyVariable` of the provider's candidates, the one variable the worker writes an API key under.
 *     Never the OAuth or the bearer variable (`ANTHROPIC_OAUTH_TOKEN`, `ANTHROPIC_AUTH_TOKEN`): pi reads both before
 *     the API key and sends them as other credentials, so a trigger binding one is still the issue #309 hazard;
 *   - it is an own key of `run.secrets` and NOT a key of `run.secretFiles` (a file is a path, never the key itself);
 *   - it is not in PI_FORWARD_ENV, where the operator's own host value claims the same name;
 *   - the provider is not one that needs host authentication (`HOST_AUTH_PROVIDERS`).
 * Every job kind counts. A watch job since issue #997: it carries its rule's `run.secrets` like any trigger's job, so its
 * main model may declare a key, and its `decide` model's provider is judged by this same function, asked as
 * `{ ...job, provider }`. An answer draft and a question grouping since issue #1013: each carries the `secrets` (and
 * `secretsProfile`) its answer rule or the `zeroTouch` block declares, as `job.secrets`, kept by the job builder to the
 * names a provider of that job reads, so the main model and the answer decision or grouping model are judged the same
 * way. Before it they took their credentials from the host alone, since neither block had such a field.
 * The last condition, that the provider is not bound to a subscription on this host, is the CALLER's: every caller
 * asks the subscription service first and never reaches this for a managed provider, and the processor asks again
 * after the resolver. A project secret bundle never counts (secret-bundles.mjs keeps every provider variable
 * reserved): its names are known only once it is read, and one bundle serves every trigger of a project.
 *
 * Pure, and the names come from pi through `providerKeyCandidates`, so no table of providers is kept here.
 */
export function declaredProviderKey(job, { forwardEnv = [] } = {}) {
	// The rule itself is `declaredKeyName` (provider-key.mjs, issue #1155), which the console asks with the generated table.
	return declaredKeyName(job, { forwardEnv, candidatesOf: providerKeyCandidates });
}

/** The provider of each of a job's `run.auxiliaryModels` entries, the part before the first `/`. */
function auxiliaryProvidersOf(job) {
	return (job?.auxiliaryModels ?? []).map((ref) => ref.slice(0, ref.indexOf("/")));
}

/**
 * The variables of a job's auxiliary providers that its run secrets may not name (issue #999): each auxiliary model's
 * provider judged by the main provider's own rule. Every variable pi reads for it is reserved except the one
 * `declaredProviderKey` admits for a job on that provider: its API-key variable, bound in `run.secrets` and not in
 * `run.secretFiles`, not on PI_FORWARD_ENV, and on a provider that needs no host authentication. So at the pin an `anthropic` auxiliary model keeps ANTHROPIC_OAUTH_TOKEN and ANTHROPIC_AUTH_TOKEN reserved, and a
 * `github-copilot` or `google-vertex` one its only variable, as a job on that provider would.
 *
 * An auxiliary provider takes its credential from the worker's environment with the run secrets laid over it
 * (`buildContainerEnv`), so before this a trigger on `openrouter` listing an `anthropic` auxiliary model could bind
 * ANTHROPIC_OAUTH_TOKEN and give that model a subscription token from a run secret: the credential this project refuses
 * from a pi login file, at setup and as a declared key's value, since subscription access is host owned. A rule of its
 * own would drift from the main one: exempting every provider's API-key variable, say, leaves a host-authenticated
 * provider's token bindable for an auxiliary model while the same binding refuses a job on that provider.
 * The admitted key's value is judged at the credential gate (`isOAuthTokenValue`), and for a provider bound to a
 * subscription here the processor refuses the binding after the gate, as it does the main one's (this function does not
 * read subscriptions, as `declaredProviderKey` does not). An auxiliary model on the job's own provider adds nothing the
 * main reservation does not already hold. The secret resolver, the container env and doctor ask this function; a
 * project bundle never declares a key, so it is held to `auxiliaryCredentialNames`.
 * Pure, and the names come from pi through `providerKeyCandidates`.
 */
export function reservedAuxiliaryNames(job, { forwardEnv = [] } = {}) {
	const names = new Set();
	for (const provider of auxiliaryProvidersOf(job)) {
		const admitted = declaredProviderKey({ ...job, provider }, { forwardEnv });
		for (const name of providerKeyCandidates(provider)) if (name !== admitted) names.add(name);
	}
	return [...names];
}

/**
 * Every variable pi reads for the provider of a model in `run.auxiliaryModels` (issue #999), the set a project bundle
 * may not carry. A bundle never declares a credential, for an auxiliary model as for the main one (its names exist only
 * once read, after the auxiliary credential gate, and one bundle serves every trigger of a project), so a bundle value
 * there would silently replace the host's key for that model, or be a key no gate judged before spend.
 */
export function auxiliaryCredentialNames(job) {
	return [...new Set(auxiliaryProvidersOf(job).flatMap((provider) => providerKeyCandidates(provider)))];
}

/**
 * The run secrets a random pool's draw or a failover attempt withholds from its container (issues #1002 and #1030), as
 * variable names: each one in `secrets` that is the API-key variable of a pool candidate's provider
 * (`modelSelection.candidates`), or of the provider of a model the failover walk may run on (`failoverPrimary`, the
 * walk's primary as `provider/model`, and `fallbackModels`), and that neither this attempt's provider (`job.provider`,
 * the drawn model's or the one the walk chose) nor an auxiliary model's provider reads.
 *
 * Since issue #968 a pool may mix a subscription candidate and an API-key candidate, and since issue #967 the API
 * candidate's key may be a run secret. A draw that lands on the subscription candidate would otherwise carry that key
 * as a plain variable beside the subscription: pi does not spend it there (the allowed models exclude it), but any tool
 * the job runs can, outside the cost meter. A fallback list is the same hazard (issue #1030): each failover attempt is a
 * container of its own whose env is built for the provider the walk chose for it (model-failover.mjs
 * `selectFailoverJob`, at the pickup), so the attempt on a fallback still holds that fallback's key, and every other
 * attempt, a subscription primary's above all (the walk never leaves one for an API-key fallback, `auth-mixed-billing`,
 * so that key was never spendable by pi there), is passed none. Withholding from every attempt that does not read the
 * key, and not only from those the walk can never follow with the fallback, needs no subscription state here and still
 * gives each attempt the walk does make on the fallback its key. The primary's key is the same hazard on a fallback's
 * attempt, but a failover attempt's job names only its own provider and the fallbacks, never the primary the walk
 * started from, so the caller hands the primary in (`failoverPrimary`, a dep the pickup computes, never a job field: a
 * job's data is what a retry re-enqueues). Without it the primary's key stays, as it did before issue #1030.
 * Narrow on purpose: a name no candidate's, fallback's or primary's provider uses as its API key is never withheld,
 * since a job may call an API from a tool on purpose, and nothing outside a random pool or a fallback list changes.
 * "Reads" goes by variable, never by provider: pi shares a variable between providers (OPENCODE_API_KEY serves
 * `opencode` and `opencode-go`), so a draw on one reads the other's key as its own credential. The attempt's and the
 * auxiliary providers' whole candidate lists count, so no variable a provider this attempt uses reads is ever
 * withheld. Pure.
 */
export function withheldPoolKeys(job, secrets, { failoverPrimary = null } = {}) {
	const pool = job?.modelSelection?.candidates;
	const walk = Array.isArray(job?.fallbackModels) ? [...(typeof failoverPrimary === "string" && failoverPrimary.indexOf("/") > 0 ? [failoverPrimary] : []), ...job.fallbackModels] : null;
	const candidates = Array.isArray(pool) ? pool : walk;
	if (!Array.isArray(candidates)) return [];
	const poolKeys = new Set(candidates.map((ref) => apiKeyVariable(providerKeyCandidates(ref.slice(0, ref.indexOf("/"))))));
	const used = new Set([job.provider, ...auxiliaryProvidersOf(job)].flatMap((provider) => providerKeyCandidates(provider)));
	return Object.keys(secrets ?? {}).filter((name) => poolKeys.has(name) && !used.has(name));
}

/** The value of `PI_DISPATCH_KEYLESS`: fixed and non-secret, since the model server takes no key. */
export const KEYLESS_VALUE = "keyless";

/**
 * The keyless endpoint ids serving this provider, or null (issue #503). Asked only for a provider pi does not know (the
 * caller's predicate), against the pickup's snapshot `{ endpoints, models }` (index.mjs, one read per pickup). No
 * snapshot, or no endpoint declared, is null: with nothing declared the overlay is never read, and nothing is keyless.
 */
export function keylessEndpointsFor(provider, modelEndpoints) {
	const endpoints = modelEndpoints?.endpoints;
	if (!Array.isArray(endpoints) || endpoints.length === 0) return null;
	const verdict = keylessVerdict({ models: modelEndpoints.models, provider, endpoints });
	return verdict.keyless ? verdict.endpoints : null;
}

function unknownProviderMessage(provider, overlay = {}) {
	return `pi has no provider "${provider}", so there is no key variable to give it a key.${providerRenameHint(provider, { ...overlay, piProviders: piProviders() })} Use one of pi's provider ids with its key in the worker environment or in pi's auth.json, or, ${KEYLESS_HOW}.`;
}

/**
 * The overlay models.json the rename hint is judged on (issue #587's review): the pickup's snapshot when it read one, else
 * the overlay itself, read here, only for an id pi renamed. The snapshot reads the overlay only when an endpoint is
 * declared, so a full custom provider under the old id, with no endpoint, was told "did you mean". A read that fails
 * is `overlayUnread`: no guess.
 */
function hintOverlay(provider, modelEndpoints, hostEnv) {
	if (modelEndpoints?.models) return { models: modelEndpoints.models };
	if (!Object.hasOwn(RENAMED_PROVIDERS, provider)) return {};
	try {
		return { models: readOverlayModels(hostEnv?.PI_GLOBAL_PI_DIR) };
	} catch {
		return { overlayUnread: true };
	}
}

function defaultAgentDir(hostEnv) {
	// pi's getAgentDir() default, resolved without importing the whole pi SDK into the worker.
	return hostEnv.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
}

function credentialFromPiAuth(provider, agentDir, readFile, { hostEnv = {}, forwardEnv = [] } = {}) {
	const path = join(agentDir, "auth.json");
	let auth;
	try {
		auth = JSON.parse(readFile(path, "utf8"));
	} catch (error) {
		// ONLY the determinate failures are tagged. This used to be a bare `catch {}` that relabelled every
		// read failure as "no pi login", and issue #310 is what made that expensive: the processor now turns
		// a `piDispatchConfig` error into a refusal that is never retried, refunds the reserve, and posts
		// publicly that the deployment is misconfigured. Under the old catch an EMFILE from fd exhaustion, an
		// EIO on a network filesystem, an EACCES, an EISDIR, or a torn read while `pi login` rewrites the file
		// all produced that verdict, on a deployment that was correctly configured the microsecond before and
		// after. A determinate refusal is one the same inputs reproduce; these are not.
		//
		// Absent is determinate (there is no login), and so is unparseable (the file is there and wrong, and
		// an operator has to fix it). Everything else propagates untagged, which is `CONST-RETRY-INFRA-ONLY`
		// putting it back where it belongs: an infrastructure fault reported as itself, with its own message.
		// The codes come from the shared rule rather than a second copy of them here (issue #316): this
		// file's argument IS that rule, and restating it was how the identity modules came to disagree
		// with the host modules about the same three conditions.
		const absent = isDeterminateFsCode(error?.code);
		if (!absent && !(error instanceof SyntaxError)) throw error;
		const why = absent ? `nothing readable at ${path}` : `the pi login at ${path} is not valid JSON`;
		throw configError(`no credential for provider "${provider}": not in the worker environment, and ${why} — add the key in the console, on Connections, or set it in .env`);
	}
	const cred = auth?.[provider];
	if (!cred) throw configError(`no credential for provider "${provider}": not in the worker environment, and ${path} has no "${provider}" login — add the key in the console, on Connections, or set it in .env`);
	if (cred.type === "oauth") {
		throw configError(
			`the pi login for "${provider}" is an OAuth/subscription token, which cannot power an unattended service (it expires and the container cannot refresh it). Configure an API key — with a provider-side spend limit — instead.`,
		);
	}
	if (cred.type !== "api_key" || !cred.key) throw configError(`unsupported pi credential for "${provider}" in ${path} — set an API key in .env`);
	// `typeof`, not truthiness. A hand-edited auth.json can hold a number, an array or an object here (pi
	// parses the file and validates no schema), and the old `!cred.key` guard passed all three: an object
	// became `-e ANTHROPIC_API_KEY=[object Object]` in a paid container. Issue #311 made this reachable for
	// twelve more providers, so it is guarded here rather than left to the coercion.
	if (typeof cred.key !== "string") throw configError(`the pi login for "${provider}" in ${path} does not hold a string API key — add it again in the console, on Connections, or set it in .env`);
	// **The worker forwards this value; pi RESOLVES it.** `auth-storage.js` reads the stored key through
	// `resolveConfigValue(cred.key, cred.env)`, a grammar where a leading "!" runs the rest as a SHELL
	// COMMAND and takes stdout, "$VAR"/"${VAR}" interpolate from the environment, and "$$"/"$!" escape. An
	// environment variable is read raw, through no such grammar, so a login stored in any of those forms
	// arrives in the container as its own source text and every job spends a container to fail auth, with
	// `doctor` green because the field is a non-empty string.
	//
	// This REFUSES rather than resolving. Running the command host-side is not on the table (it would
	// execute operator shell out of a credential file, per job, in the worker); interpolating "$VAR" would
	// be reimplementing a grammar pi does not export, which is `no-reimplementing-pi` and the same trap
	// #311 is about. The test is deliberately a superset of pi's parse: any "$" at all, not a parse of one.
	// A key that pi would have passed through unchanged contains neither character, and over-refusing
	// pre-spend costs nothing, which is exactly the trade `CONST-BUDGET-BEFORE-TOKENS` asks for.
	if (cred.key.startsWith("!") || cred.key.includes("$")) {
		throw configError(
			`the pi login for "${provider}" in ${path} is a command or a variable reference, not a literal key. pi resolves that form itself; this service forwards the value to a container, where it is read as-is. Resolve it and set the key in .env instead.`,
		);
	}
	// The credential's companion config (`cred.env`), which is NOT a variable-name hint -- it is a
	// `Record<string, string>` of provider settings, and for both Cloudflare providers pi returns NO auth at
	// all without `CLOUDFLARE_ACCOUNT_ID` (and `CLOUDFLARE_GATEWAY_ID` for the gateway). The container env
	// is a closed set, so these names do not ride along with the key; pi does fall back to the ambient
	// environment for them, which makes `PI_FORWARD_ENV` a real answer rather than a shrug. Refuse only for
	// the names that will NOT arrive, so a deployment that already forwards them is untouched.
	const missing = Object.keys(cred.env ?? {}).filter((n) => !(forwardEnv.includes(n) && hostEnv?.[n]));
	if (missing.length > 0) {
		throw configError(
			`the pi login for "${provider}" carries provider settings the container will not receive (${missing.join(", ")}). The job env is a closed set. Set ${missing.join(" and ")} in the worker environment and list ${missing.length > 1 ? "them" : "it"} in PI_FORWARD_ENV.`,
		);
	}
	const name = resolveEnvName(provider);
	if (!name) {
		// Two different facts, and they need different fixes -- the same split `doctor` makes, in the same
		// order (candidates first, catalog second: at 0.80.7 `radius` had a key variable and no catalog entry,
		// so asking membership first would have called a working configuration unknown). The old message said "set it
		// in the worker environment manually" for BOTH, which for the first is advice `doctor` correctly
		// calls impossible: there is no variable to set.
		if (piProviders().includes(provider)) {
			throw configError(
				`pi authenticates "${provider}" without an API-key environment variable (an AWS profile or an OAuth login), and the container env is a closed set of variables, so it has no way in. Configure a provider whose credential is a single environment variable.`,
			);
		}
		// Unreachable through resolveProviderCredential, which answers an unknown provider before auth.json is read. Kept
		// as the backstop with the same words, so a later caller cannot reopen the old advice.
		throw configError(unknownProviderMessage(provider));
	}
	return { name, value: cred.key };
}

/**
 * The env var name to write this provider's `auth.json` api key under. `null` when pi reads no key
 * variable for the provider at all, which `credentialFromPiAuth` turns into a refusal.
 *
 * The oracle instinct in the old version of this comment was right and its execution was not, which is
 * worth recording rather than deleting (issue #311). It asked pi's own `findEnvKeys` rather than keeping a
 * provider→var table, but the CANDIDATES it asked with were hand-generated: the credential's `env` field
 * plus a conventional `<PROVIDER>_API_KEY`/`_KEY`. That convention is the part that drifts, and it was
 * wrong for 13 of the 34 provider ids that have a key variable at the pin -- `google` is
 * `GEMINI_API_KEY`, `huggingface` is `HF_TOKEN`, `moonshotai` is `MOONSHOT_API_KEY`, `github-copilot` is
 * `COPILOT_GITHUB_TOKEN`, `radius` was `PI_GATEWAY_API_KEY` (RADIUS_API_KEY at 0.99.1) -- so for those pi recognized nothing and a
 * valid `pi login` refused every job. The convention happening to be right for the other 21 is what let
 * this survive: `anthropic` and `openai` are both in that set.
 *
 * The `env` candidate was dead on arrival besides: at the pin `ApiKeyCredential.env` is a
 * `Record<string, string>` of provider config (Cloudflare account and gateway ids), never a variable
 * name, so the string filter dropped it on every call.
 *
 * `providerKeyCandidates` is pi's whole list, so there is nothing left to guess, and it asks against an
 * environment where every name is present -- which also closes a hermeticity hole the synthetic object
 * had: pi's `getProviderEnvValue` falls back to the real `process.env`, so on a host that exported
 * `ANTHROPIC_OAUTH_TOKEN` the old code resolved to THAT name. `apiKeyVariable` then picks the same
 * variable `doctor` names, from the same module, so the two cannot diverge again. It skips both
 * non-API-key kinds: the OAuth token, and (from the 0.99.1 pin, issue #509) the bearer token
 * ANTHROPIC_AUTH_TOKEN, which pi lists first and sends as `Authorization: Bearer`.
 */
function resolveEnvName(provider) {
	return apiKeyVariable(providerKeyCandidates(provider));
}

/** PI_JOB_LAYOUT's value for `layout`: absent for the default, the name for `sandbox`, refused for anything else. */
function layoutEnv(layout) {
	if (layout === "mounts") return undefined;
	if (layout === "sandbox") return "sandbox";
	throw new Error(`buildContainerEnv: unknown job layout ${JSON.stringify(layout)} (want "mounts" or "sandbox")`);
}

/**
 * Assemble the container env. `hostEnv` is the worker's process.env; `job` carries the resolved
 * config and the per-job scoped token (GitHub-backed jobs, and local cron jobs that opted in via
 * run.github).
 *
 * Throws if the provider is not configured -- a deterministic misconfiguration the caller maps to
 * a pre-spend refusal, never a launched-then-failed container. Both halves of that are real as of issue
 * #310: the processor probes this resolution among its free gates, and classifies the throw if one still
 * reaches it.
 *
 * `packagePaths` is the operator-staged pi package set for THIS job: already-resolved absolute
 * CONTAINER paths under the :ro overlay, empty for a job whose trigger opted OUT (or when nothing is staged).
 *
 * `allowGlobalExtensions` defaults to TRUE here, matching loadConfig's default (REQ-GLOBAL-PI-OVERLAY): a
 * caller that says nothing gets the operator's staged setup, and only an explicit `false` withholds it.
 *
 * `mainCredential` (issue #967) is the variable name of the run secret the processor admitted as this job's main
 * credential (`declaredProviderKey`), handed down by run-container as an argument of its own and never read off the job,
 * so nothing queued can set it. Null keeps the host's credential, as before. `secondaryCredential` (issue #997) is the
 * same for the role model's provider (`secondaryProvider`, a watch rule's `decide` model and, since issue #1013, an answer
 * draft's decision model or a grouping job's classifier): the run secret the processor admitted as that model's
 * credential, on the same terms and by the same route.
 *
 * The answer is `buildContainerEnvAndSource`'s `env`, so every caller here gets the map it always did.
 */
export function buildContainerEnv(args) {
	return buildContainerEnvAndSource(args).env;
}

/**
 * `buildContainerEnv` with where the main model's credential came from (issue #998): `{ env, mainCredentialSource }`,
 * `{ source, variable? }` with `source` one of the record's closed words (`MAIN_CREDENTIAL_SOURCES`, run-history.mjs):
 * `run-secret` with the declared variable's NAME (`mainCredential`, never its value), `subscription` for the provider's
 * access snapshot, or the resolver's branch (`host-env`, `pi-login`, `keyless`). Decided where the credential is
 * written, so the word is what reached this container and no gate's guess. run-container hands it to the processor,
 * which puts it on the run record.
 */
export function buildContainerEnvAndSource({ needsLogin = () => false, mainCredential = null, planCredit = false, secondaryCredential = null, size = DEFAULT_JOB_SIZE, provider, secondaryProvider = null, model, maxTurns, maxTokens, maxCostMicros = null, subscriptionAllowanceMicros = null, jobId, githubToken, forgeKind, forgeHosts = {}, hostEnv, allowGlobalExtensions = true, packagePaths = [], packageCanaryPath = undefined, forwardEnv = [], secrets = {}, secretFilePaths = {}, sessionFile = null, flow = null, command = null, excludeTools = [], excludeExtensions = [], excludeExtensionTools = [], excludeToolsStrict = false, mcpServers = [], mcpGrants = [], awaitInput = false, requestForge = null, anySite = false, approvalGates = null, protectedFloor = null, approvalDecision = null, reportProgress = false, proposeNotes = false, proposeViews = null, doneMeans = false, mainCheck, mainParts = [], roadmapEdit = false, roadmapLists = false, recover = false, recovering = false, steer = false, layout = "mounts", allowedModels = null, auxiliaryModels = null, optionalHelpers = null, authFromPi = false, egress = false, egressProxy, agentDir, home = null, readFile = readFileSync, modelEndpoints = null, privateEndpoints = [], exitAuth = false, transcriptStderr = false, steerStdin = false, bundleEnvFile = false, observableRunner = false, fork = null, thinkingLevel = null, runThinkingLevel = null, subscriptionAuth = [], idleMs = null, stallMs = null, timeLimitMs = null, timeLeftMs = null, credentialRefresh = false, questionPause = false, waking = false, agent = null }) {
	// The provider credential(s), by pi's expected variable name(s) -- from the worker env, or (when
	// PI_AUTH_FROM_PI is set and the env has none) host-side from pi's auth.json. Throws (config) if
	// neither source yields one, which the processor turns into a policy refusal that refunds any reserve
	// (issue #310); the same call is made by its free credential gate, before anything is reserved at all.
	// `modelEndpoints` is the pickup's snapshot (issue #503): the keyless branch answers `PI_DISPATCH_KEYLESS` in this
	// map, so the variable is set exactly when the gate passed keyless and is absent on every other job.
	// Issue #1778: the last wall. Work that is held to a login has that login's snapshot here, or no container: never a key of this machine.
	// Issue #1843: another agent's own sign-in is such a login, and it never comes here.
	for (const one of new Set([provider, secondaryProvider, ...(auxiliaryModels ?? []).map((ref) => ref.slice(0, ref.indexOf("/")))])) {
		if (one && !(agent !== null && one === provider) && needsLogin(one) && !subscriptionAuth.some((entry) => entry.provider === one)) throw configError(`buildContainerEnv: the job is held to a login of ${one}, and an API key does not stand in for it`);
	}
	const selectedAuth = subscriptionAuth.find((entry) => entry.provider === provider);
	// Issue #967: a declared run secret IS the credential, exclusively. The host's environment and auth.json are not read
	// for this provider at all, so a host key can neither stand in for an empty secret nor ride beside it. Asked before
	// the snapshot so the backstop below is live: the processor never admits a declared key for a provider bound to a
	// subscription, and a snapshot here would mean two credentials for one provider, which is refused rather than
	// resolved by whichever this function happened to read first. Every refusal names the variable, never the value.
	const declaredCredential = (forProvider, name, bound) => {
		if (typeof name !== "string" || name !== apiKeyVariable(providerKeyCandidates(forProvider))) throw configError(`buildContainerEnv: ${JSON.stringify(name)} is not the variable the worker writes for provider ${forProvider}`);
		if (bound) throw configError(`buildContainerEnv: provider ${forProvider} is bound to a subscription, so its declared run secret ${name} cannot be its credential`);
		const value = secrets !== null && typeof secrets === "object" && Object.hasOwn(secrets, name) ? secrets[name] : undefined;
		if (typeof value !== "string" || value === "") throw configError(`buildContainerEnv: the declared run secret ${name} has no value, and the host's credential does not stand in for it`);
		if (isOAuthTokenValue(forProvider, value)) throw configError(`buildContainerEnv: the declared run secret ${name} holds a subscription token, not an API key`);
		return { [name]: value };
	};
	// Issue #1843: another agent than pi signs in by itself, as a user of its own beside the job (agent-holder.mjs). So its job gets no key and no login for its model, and nothing here is asked for one.
	const signsInItself = agent !== null;
	if (signsInItself && (mainCredential !== null || planCredit || subscriptionAuth.length > 0)) throw configError(`buildContainerEnv: a job of ${agent} signs in by itself, so no login or key of this machine goes along`);
	const resolved = mainCredential === null && !selectedAuth && !signsInItself ? resolveProviderCredentialAndSource({ provider, hostEnv, authFromPi, agentDir, readFile, forwardEnv, modelEndpoints }) : null;
	const credEnv = signsInItself ? {} : mainCredential !== null ? declaredCredential(provider, mainCredential, selectedAuth) : selectedAuth ? selectedAuth.env : resolved.env;
	// Issue #998: where that credential came from, for the run record, by the branch that just answered.
	// Issue #1606: the key of the credit that comes with a plan is handed over as a declared one is, and is said by its own word.
	const mainCredentialSource = planCredit ? { source: "plan-credit" } : mainCredential !== null ? { source: "run-secret", variable: mainCredential } : selectedAuth || signsInItself ? { source: "subscription" } : { source: resolved.source };
	// A reviewed watch classifier may use another provider. Resolve only that provider, never a blanket key copy.
	// Issue #997: or take the run secret the processor admitted as its credential, exclusively, as the main one above. A
	// role model on the main provider shares the main credential, so a declared role key there is refused rather than
	// written as a second credential for one provider.
	const secondaryAuth = subscriptionAuth.find((entry) => entry.provider === secondaryProvider);
	if (secondaryCredential !== null && secondaryProvider === provider) throw configError(`buildContainerEnv: the role model is on the main provider ${provider}, so its declared run secret ${secondaryCredential} is the main credential's to decide`);
	const secondaryCredEnv = secondaryCredential !== null ? declaredCredential(secondaryProvider, secondaryCredential, secondaryAuth) : secondaryAuth ? secondaryAuth.env : secondaryProvider && secondaryProvider !== provider ? resolveProviderCredential({ provider: secondaryProvider, hostEnv, authFromPi, agentDir, readFile, forwardEnv: [], modelEndpoints }) : {};

	// Issue #999: an auxiliary provider is held to the main provider's rule. A run secret may set only the API-key variable
	// that rule admits (`declaredProviderKey` asked for that provider), and then that value IS the auxiliary model's
	// credential, exclusively, as the declared main one is above: the host's environment and auth.json are not read for
	// that provider, an empty value or a subscription token refuses, and a provider bound to a subscription here takes its
	// snapshot and refuses the binding. Without a declared key the host's credential is resolved as before. The resolver
	// refuses every other auxiliary variable (`reservedAuxiliaryNames`), a project bundle's reserved set every one of them,
	// and the processor the other three cases, all before spend; these refusals are the backstop if one is bypassed. Each
	// names the variable, never the value.
	const auxiliaryNames = reservedAuxiliaryNames({ auxiliaryModels, secrets, secretFiles: secretFilePaths }, { forwardEnv });
	const auxiliaryReserved = [...Object.keys(secrets ?? {}), ...Object.keys(secretFilePaths)].find((name) => auxiliaryNames.includes(name));
	if (auxiliaryReserved !== undefined) throw configError(`buildContainerEnv: the run secret ${auxiliaryReserved} is an auxiliary provider's credential variable that a run secret may not set`);
	const auxiliaryCredEnv = {};
	// The declared auxiliary credentials, `[provider, variable]`, for the clearing step after the loops below.
	const auxiliaryDeclared = [];
	for (const other of new Set((auxiliaryModels ?? []).map(ref => ref.slice(0, ref.indexOf("/"))))) {
		if (other === provider || other === secondaryProvider) continue;
		const declared = declaredProviderKey({ provider: other, secrets, secretFiles: secretFilePaths }, { forwardEnv });
		if (subscriptionAuth.some(row => row.provider === other)) {
			if (declared !== null) throw configError(`buildContainerEnv: auxiliary provider ${other} is bound to a subscription, so its run secret ${declared} cannot be its credential`);
			continue;
		}
		if (declared === null) {
			Object.assign(auxiliaryCredEnv, resolveProviderCredential({ provider: other, hostEnv, authFromPi, agentDir, readFile, forwardEnv, modelEndpoints }));
			continue;
		}
		const value = secrets[declared];
		if (typeof value !== "string" || value === "") throw configError(`buildContainerEnv: the run secret ${declared} has no value, and the host's credential does not stand in for it, for auxiliary provider ${other}`);
		if (isOAuthTokenValue(other, value)) throw configError(`buildContainerEnv: the run secret ${declared} holds a subscription token, not an API key, for auxiliary provider ${other}`);
		auxiliaryCredEnv[declared] = value;
		auxiliaryDeclared.push([other, declared]);
	}
	const env = {
		...auxiliaryCredEnv,
		PI_PROVIDER: provider,
		PI_MODEL: model,
		// Issue #1843: the agent of this job, only where it is not pi: a runner without an adapter for it refuses the job.
		PI_AGENT: agent ?? undefined,
		PI_FORK_ENTRY: recovering === true ? undefined : fork?.fromEntry,
		PI_FORK_POSITION: recovering === true ? undefined : fork?.position,
		PI_THINKING_LEVEL: thinkingLevel ?? undefined,
		// Issue #1409: a trigger's `run.thinkingLevel`, a request the runner clamps to the model it runs (pi's
		// `clampThinkingLevel`), where PI_THINKING_LEVEL above is a fork's choice it refuses a model for. Never both: a fork's
		// own level wins (run-container.mjs hands this one only to a job without a fork). Absent, never an empty string.
		PI_RUN_THINKING_LEVEL: thinkingLevel === null || thinkingLevel === undefined ? runThinkingLevel ?? undefined : undefined,
		// Issue #1456: a job with no turn limit is told a number no run reaches, never the word (no-limit.mjs says why).
		PI_MAX_TURNS: String(turnsForContainer(maxTurns)),
		// Issue #888: the activity watch's limits in milliseconds (image/runner/src/activity.mjs), only for an attempt the
		// worker armed it for (an image declaring `idleWatch` and a channel for its counters, run-container.mjs). Absent
		// means no watch, never an empty string or a 0: the runner reads either as a broken value and refuses the job.
		PI_JOB_IDLE_MS: Number.isSafeInteger(idleMs) && idleMs > 0 ? String(idleMs) : undefined,
		PI_JOB_STALL_MS: Number.isSafeInteger(stallMs) && stallMs > 0 ? String(stallMs) : undefined,
		// Issue #1055: the job's ceiling (max-minutes) and what was left of it as this environment was built, in milliseconds,
		// for the runner's warning at 70% of it (image/runner/src/cost-warning.mjs `readTimeLimit`). Both or neither: absent
		// without a ceiling, or when none is left, never an empty string or a 0, which the runner reads as a broken value and
		// refuses. The time left never exceeds the limit. No capability gates them: an older runner ignores both.
		...(Number.isSafeInteger(timeLimitMs) && timeLimitMs > 0 && Number.isSafeInteger(timeLeftMs) && timeLeftMs > 0 ? { PI_JOB_MAX_MS: String(timeLimitMs), PI_JOB_LEFT_MS: String(Math.min(timeLeftMs, timeLimitMs)) } : {}),
		// Issue #888, part 3: "1" tells the runner to apply the credentials the worker renews into the read-only drop folder,
		// only for an attempt that has one mounted (run-container.mjs). Absent otherwise, never "0".
		PI_CREDENTIAL_REFRESH: credentialRefresh === true ? "1" : undefined,
		// Issue #1567: PI_QUESTION_PAUSE, the job's question may wait inside its call for an answer in the read-only drop folder, only
		// for an attempt that has one mounted. PI_WAKE, THIS container goes on from a conversation that slept in such a call.
		PI_QUESTION_PAUSE: questionPause === true ? "1" : undefined,
		PI_WAKE: waking === true ? "1" : undefined,
		// The optional per-job token budget (issue #25). Absent/null => variable omitted (docker-run skips
		// undefined), so the runner attaches a pure meter with no cap. Never an empty string.
		PI_MAX_TOKENS: maxTokens === null || maxTokens === undefined ? undefined : String(maxTokens),
		PI_JOB_ID: jobId,
		// Baked into the image, but harmless to restate; kept here so the container contract is
		// visible in one place. INT-CONTAINER-RUNTIME-CONTRACT.
		PLAYWRIGHT_BROWSERS_PATH: "/ms-playwright",
		PLAYWRIGHT_MCP_BROWSER: "chromium",
		PLAYWRIGHT_MCP_SANDBOX: "false",
		// The overlay's extensions load in the runner unless the operator opted out (REQ-GLOBAL-PI-OVERLAY).
		// ABSENT means LOAD on both sides of the mount, so this variable is emitted ONLY to carry the explicit
		// "0" opt-out -- the one reading a container must never have to infer. Both halves agree on the same
		// canonical string, so the container env is legible against the operator's own .env line.
		PI_GLOBAL_ALLOW_EXTENSIONS: allowGlobalExtensions ? undefined : "0",
		// ":"-delimited ABSOLUTE CONTAINER paths of the operator-staged pi packages (REQ-GLOBAL-PI-OVERLAY).
		// The caller has already applied the per-trigger opt-out, so an empty list here means "this job loads
		// none" -- either nothing is staged, or its trigger set run.packages:false. Empty emits no -e at all,
		// never PI_PACKAGES=. The delimiter is ":" because these are CONTAINER (POSIX) paths -- never the
		// host's path.delimiter, which is ";" on Windows.
		PI_PACKAGES: packagePaths.length > 0 ? packagePaths.join(":") : undefined,
		// Issue #796: which of those paths is a canary's candidate, so the runner can say whether it loaded. Only on a canary job.
		PI_PACKAGE_CANARY: packageCanaryPath,
		// The transcript file inside the /session mount (REQ-RESUMABLE-SESSION). Emitted ONLY when this job
		// actually has one -- absent means the runner builds pi's ephemeral in-memory session. Since issue #643
		// every prepared job has one (a resume job's staged transcript, or every other job's empty live file,
		// which the worker tails for the live stream and, since issue #644, for run progress), with one exception: with
		// both PI_LIVE_TRANSCRIPTS=0 and PI_RUN_PROGRESS=0 no live file is staged (start.mjs hands the preparer
		// `stageLive: null`), so a non-resume job then has none, as before the feature. Otherwise absence is a caller that staged none, or a staging that failed. Never
		// an empty string, for PI_PACKAGES' reason: an empty value is a third state neither side reads the
		// same way, and the one reading a container must not have to infer which was meant.
		PI_SESSION_FILE: sessionFile || undefined,
		// The trigger's run.flow, STRUCTURALLY (issue #189). The flow already reaches the container as
		// prompt prose ("Use the X skill"), but pi never matches prose against loaded skill names, so a
		// flow that resolves in no tier runs to a clean exit 0 -- the silent no-op this repo brands the
		// worst outcome available. This variable is what lets the runner compare the name against what
		// actually loaded. It rides env and NOT event.json because an execution knob is not a fact about
		// the delivery (see prepare-github.mjs on replicas). Absent means "no flow to verify" (a bare
		// run.task cron job), never an empty string, for PI_PACKAGES' reason.
		PI_FLOW: flow || undefined,
		// The trigger's run.command, STRUCTURALLY (issue #189) -- PI_FLOW's twin: the runner compares it
		// against the commands that actually registered and refuses an unregistered one before any spend,
		// where the prompt's bare `/name` would otherwise read as prose and run to a clean exit 0. It
		// rides env and NOT event.json for the same reason PI_FLOW does. Absent means "not a command
		// job", never an empty string, for PI_PACKAGES' reason. PI_FLOW and PI_COMMAND are mutually
		// exclusive by parse (command XOR flow); that is deliberately NOT re-enforced here -- a second
		// validator is a second place to disagree with the first.
		PI_COMMAND: command || undefined,
		// The trigger's run.excludeTools, STRUCTURALLY (issue #291): the pi tool names the runner must
		// withhold from createAgentSession, so a "read-only" trigger stops being prompt text. Comma is a
		// safe delimiter because the loader admits only names from its pinned built-in set, none of which
		// carries one -- that is a load-time guarantee, deliberately NOT re-enforced here (PI_COMMAND's
		// second-validator rule directly above). Absent means the full pinned default set, never an empty
		// string, for PI_PACKAGES' reason.
		PI_EXCLUDE_TOOLS: excludeTools.length > 0 ? excludeTools.join(",") : undefined,
		// The trigger's run.excludeExtensions and run.excludeExtensionTools (issue #800): the overlay names the runner leaves out
		// before any factory runs, and the tools it adds to the list above. Comma-safe for that list's reason (the loader's grammar
		// holds no comma). Absent means none, never an empty string, for PI_PACKAGES' reason. PI_EXCLUDE_TOOLS_STRICT is "1" only
		// where a name of the second list that no staged package or overlay extension brought can only be wrong (run-container.mjs says when).
		PI_EXCLUDE_EXTENSIONS: excludeExtensions.length > 0 ? excludeExtensions.join(",") : undefined,
		PI_EXCLUDE_EXTENSION_TOOLS: excludeExtensionTools.length > 0 ? excludeExtensionTools.join(",") : undefined,
		PI_EXCLUDE_TOOLS_STRICT: excludeToolsStrict === true ? "1" : undefined,
		// The trigger's run.mcp (REQ-MCP-OPERATOR-SERVERS): the overlay servers the job's session connects, so the
		// runner can hold `/job/mcp.json` to the names the worker meant. Comma-safe for excludeTools' reason (the loader
		// admits only lowercase letters, digits and `-`). Absent means none, never an empty string.
		PI_MCP_SERVERS: mcpServers.length > 0 ? mcpServers.join(",") : undefined,
		// The trigger's run.awaitInput (issue #625): "1" offers the job the tool a parked run ends on. Absent means not
		// armed, never "0" or an empty string, for PI_PACKAGES' reason. Issue #917: "fresh" arms fresh mode (a trigger with
		// no run.resume), whose answer starts a new job; the two values are the question contract's (AWAIT_INPUT_ENV_VALUES).
		PI_AWAIT_INPUT: awaitInput === true ? AWAIT_INPUT_ENV_VALUES.resume : awaitInput === "fresh" ? AWAIT_INPUT_ENV_VALUES.fresh : undefined,
		// Issue #1165: "1" beside PI_AWAIT_INPUT, in both modes, says this worker reads a `choice` question, so the runner
		// offers that option. Never without PI_AWAIT_INPUT (the runner refuses it alone), and absent otherwise. An older
		// runner ignores it and offers the two options it knows, so no image capability gates it.
		PI_QUESTION_CHOICE: awaitInput === true || awaitInput === "fresh" ? "1" : undefined,
		// Issue #1238: the forge the job serves, `{ kind, base, repo }` as JSON, beside PI_QUESTION_CHOICE (the runner refuses
		// it without both question flags), says this worker reads a request's fields (priority, blocks, choices with their
		// effect, a recommendation, details and links), so the runner offers them on request_approval and await_human_input
		// and judges a block's ref and a link against this forge. Absent where the job serves no forge it can name. An older
		// runner ignores it and offers the tools it knows, so no image capability gates it, as PI_QUESTION_CHOICE's rule.
		PI_REQUEST_FIELDS: (awaitInput === true || awaitInput === "fresh") && requestForge ? JSON.stringify(requestForge) : undefined,
		// Issue #1356: "1" beside PI_REQUEST_FIELDS says this worker reads a question's `summary` too, so the runner offers it
		// on await_human_input. A separate flag, never a key of PI_REQUEST_FIELDS: a runner of an earlier release reads that
		// value strictly, so a key added there would be its config error and every job armed to ask would be refused. An
		// older runner ignores this one, as PI_QUESTION_CHOICE's rule.
		PI_REQUEST_SUMMARY: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1405: "1" beside PI_REQUEST_FIELDS says this worker reads images in a request's details, so the runner offers
		// them on both request tools. A flag of its own for PI_REQUEST_SUMMARY's reason, and it says what this WORKER reads,
		// never that it keeps files: where it keeps none, each image a request names is held back and said so to a person.
		PI_REQUEST_IMAGES: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1470: "1" beside PI_REQUEST_FIELDS says this worker reads a To do (cue `action`, options `todo` and its object),
		// so the runner offers one on await_human_input. A flag of its own for PI_REQUEST_SUMMARY's reason.
		PI_REQUEST_TODO: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1475: "1" beside PI_REQUEST_TODO says this worker reads a photo in a To do's report, so the runner offers to ask for
		// one. A flag of its own, for PI_REQUEST_SUMMARY's reason.
		PI_REQUEST_PHOTO: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1566: "1" beside PI_REQUEST_FIELDS says this worker reads a set, several questions asked in one call and answered
		// together (`questions`), so the runner offers one on await_human_input. A flag of its own for PI_REQUEST_SUMMARY's reason.
		PI_REQUEST_QUESTIONS: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1568: "1" beside PI_REQUEST_FIELDS says this worker keeps what people settled on an item and reads what changed since
		// (`changed`), so the runner refuses a settled question that does not say so. A flag of its own for PI_REQUEST_SUMMARY's reason.
		PI_REQUEST_SETTLED: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1416: "1" beside PI_REQUEST_FIELDS says this worker reads the hosts a question asks to reach (`egressHosts`), so the runner
		// offers them. Asking opens nothing, so it says nothing of the job's egress. A flag of its own for PI_REQUEST_SUMMARY's reason.
		// Not for a task on a folder (issue #1474): a host is opened on the automation that asked, and it has none.
		// Not in a project that reaches any site (issue #1876): there is no site to ask for.
		PI_REQUEST_EGRESS: (awaitInput === true || awaitInput === "fresh") && requestForge && requestForge.kind !== "local" && anySite !== true ? "1" : undefined,
		// Issue #1706: "1" beside PI_REQUEST_FIELDS says this worker reads what a question rests on (`read`), so the runner offers it. A flag of
		// its own for PI_REQUEST_SUMMARY's reason.
		PI_REQUEST_READ: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1743: "1" beside PI_REQUEST_TODO says this worker reads a step that is an object, with its command, page or message, so the
		// runner offers one. A flag of its own for PI_REQUEST_SUMMARY's reason.
		PI_REQUEST_STEPS: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1745: "1" beside PI_REQUEST_TODO says this worker reads what a To do was tried with first, the sites it names and what changed
		// since a no. A flag of its own for PI_REQUEST_SUMMARY's reason. Not for a task on a folder, which has no automation to open a site for
		// (PI_REQUEST_EGRESS): its runner still offers what was tried, and refuses a site.
		PI_REQUEST_TRIED: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		// Issue #1704: "1" beside PI_REQUEST_FIELDS says this worker reads a table in a request's details, so the runner offers one on both
		// request tools. A flag of its own for PI_REQUEST_SUMMARY's reason.
		PI_REQUEST_TABLES: (awaitInput === true || awaitInput === "fresh") && requestForge ? "1" : undefined,
		PI_APPROVAL_GATES: approvalGates ? JSON.stringify(approvalGates) : undefined,
		// Issue #1315: the deployment's own protected paths (`mergeFloor`), only for a job that may propose a change to a protected file, so its
		// tool takes a patch of one. Patterns of the reviewed file, never a secret. An older runner ignores it and takes the ones it knows.
		PI_PROTECTED_FLOOR: Array.isArray(protectedFloor) && protectedFloor.length > 0 ? JSON.stringify(protectedFloor) : undefined,
		// Human text travels in the existing read-only event file, never the gateway's logged exec argv.
		PI_APPROVAL_DECISION: approvalDecision ? JSON.stringify({ requestId: approvalDecision.requestId, action: approvalDecision.action, toolCallId: approvalDecision.toolCallId, decision: approvalDecision.decision }) : undefined,
		// The trigger's run.progress (issue #644): "1" offers the job the report_progress tool. Absent means not armed,
		// PI_AWAIT_INPUT's rule.
		PI_REPORT_PROGRESS: reportProgress === true ? "1" : undefined,
		// The trigger's run.proposeNotes (issue #1317): "1" offers the job note_propose, and "only" says as well that its outbox is there
		// for that alone (a forge job, which chains nothing). The processor's decision, read live.
		PI_PROPOSE_NOTES: proposeNotes === "1" || proposeNotes === "only" ? proposeNotes : undefined,
		// Issue #1328: the trigger's run.proposeViews, on a job of a project: "1" offers it view_propose, and "only" says as well that
		// its outbox is there for that alone (a forge job, which chains nothing).
		PI_PROPOSE_VIEWS: proposeViews === "1" || proposeViews === "only" ? proposeViews : undefined,
		// Issue #1568: "1" offers the job `done_means`, on an issue whose finish line nobody wrote (finish-line.mjs), and says that this
		// worker reads the list it hands over. An older runner ignores it, so no image capability gates it.
		PI_DONE_MEANS: doneMeans === true ? "1" : undefined,
		// Issue #1581: the commit a test of main is on, never beside a prompt that is no such test.
		PI_MAIN_CHECK: typeof mainCheck === "string" ? mainCheck : undefined,
		// Issue #1668: the parts it says a word of each, by id and name alone, only beside that commit and on an image that knows them.
		PI_MAIN_PARTS: typeof mainCheck === "string" && Array.isArray(mainParts) && mainParts.length > 0 ? JSON.stringify(mainParts.map(({ id, name }) => ({ id, name }))) : undefined,
		// Issue #1254: the processor's decision that this job is of a project whose roadmap jobs may change: "1" offers it
		// roadmap_move. Absent means not armed. An older runner ignores it, and the job simply asks no moves.
		PI_ROADMAP_EDIT: roadmapEdit === true ? "1" : undefined,
		// Its board tools (the owner's decisions of 8 Dec): "1" offers roadmap_pin and roadmap_drive too, and roadmap_move's
		// notPlanned lane. A separate name, never a new value of PI_ROADMAP_EDIT (an older runner parses that one strictly
		// and would refuse "2"), so a newer runner under a worker of before 8 Dec, which reads no pin or switch off the
		// transcript, offers only what that worker applies.
		PI_ROADMAP_BOARD: roadmapEdit === true ? "1" : undefined,
		// Central lists: "1" beside the two above offers roadmap_move's and roadmap_pin's `list` argument, where a central
		// list names the job's project (its lanes are in /job/roadmap-lanes.json's `lists`). A name of its own for
		// PI_ROADMAP_BOARD's reason: a worker of an earlier release, which refuses a whole edit holding `list`, never sets
		// it, so a newer runner under that worker offers no `list`; an older runner ignores it. Never without the other two.
		PI_ROADMAP_LISTS: roadmapEdit === true && roadmapLists === true ? "1" : undefined,
		// Issue #645, durable runs, two inputs the runner reads apart. PI_RECOVER: the trigger armed run.recover, so the
		// runner keeps checkpoints a lost run can continue from. PI_RECOVERING: THIS container is that continuation, so
		// the runner resumes the checkpoint instead of starting the prompt over. Each "1" or absent, PI_AWAIT_INPUT's rule;
		// strictly `=== true`, so a truthy non-boolean an upstream bug passed arms nothing.
		PI_RECOVER: recover === true ? "1" : undefined,
		PI_RECOVERING: recovering === true ? "1" : undefined,
		// Issue #646: the trigger armed run.steer, so the runner delivers the files the worker writes into its read-only
		// /inbox mount. "1" or absent, PI_AWAIT_INPUT's rule, strictly `=== true` for PI_RECOVER's reason.
		PI_STEER: steer === true ? "1" : undefined,
		// Issue #683: which file layout the runner reads (worker/src/job-layout.mjs), set only for a venue that copies the
		// job's files (`sandbox`). Absent is `mounts`, so every binding venue's env is byte-identical to one built before
		// the variable existed. Any other value is the caller's bug and is refused rather than written: the runner would
		// refuse it too, but only inside a container the budget already paid for.
		PI_JOB_LAYOUT: layoutEnv(layout),
		// The job's EFFECTIVE allowed-model list (issue #502): its trigger's `run.models`, else the deployment's
		// PI_ALLOWED_MODELS. Comma-joined `provider/model` entries, which the runner splits at each entry's first `/`
		// (image/runner/src/config.mjs). Comma is safe because both list parsers refuse an entry carrying one. NULL is
		// unrestricted and emits NO variable, never an empty string: the runner refuses an empty value as a config
		// error, because an empty allow list read as "unset" would fail open. An image too old to enforce a list is
		// refused before this is ever built (`modelPolicy`, CAPABILITY_GATES).
		PI_ALLOWED_MODELS: Array.isArray(allowedModels) && allowedModels.length > 0 ? allowedModels.join(",") : undefined,
		// Issue #1847: the helpers this run may go without, those left out before its start among them. The runner refuses a call on one that is
		// missing and goes on, where any other model off the list stops the job. An older image ignores it, and stops.
		PI_OPTIONAL_HELPERS: Array.isArray(optionalHelpers) && optionalHelpers.length > 0 ? optionalHelpers.join(",") : undefined,
		// Kill switch for job-time package installation, UNCONDITIONAL for every job. pi's resolver shells out
		// to a REAL `npm install` for any npm:/git: source unless offline mode is on, and `~/.pi/agent` IS
		// writable in the container. We emit only local paths, so nothing should reach that branch -- this
		// makes it UNREACHABLE rather than merely unused. It is a narrowing, never a capability, which is why
		// it is not gated on the opt-in.
		PI_OFFLINE: "1",
	};

	// The provider credential(s), under pi's expected variable name(s), so pi's own auth resolution finds them.
	Object.assign(env, credEnv);
	Object.assign(env, secondaryCredEnv);

	// Operator-declared extra vars (PI_FORWARD_ENV), forwarded by EXACT name -- the allowlist
	// no-broad-env-into-container prescribes, not a host pass-through. This is how a CUSTOM provider's
	// key (one pi's findEnvKeys table does not know) reaches the container. A name whose value is unset
	// on the host is skipped, never forwarded as empty. That second half was a claim rather than a check
	// until issue #311: the guard tested `!== undefined`, so a name set to "" WAS forwarded, and since this
	// loop runs after the credential assign above, `PI_FORWARD_ENV=<the provider's key variable>` with a
	// blank value in the host env blanked a working auth.json credential and the job spent a container to
	// fail auth. Same emptiness rule as the secrets loop below, which had it right.
	for (const name of forwardEnv) {
		const value = hostEnv[name];
		if (value !== undefined && value !== "") env[name] = value;
	}

	// The trigger's own secrets (REQ-TRIGGER-SECRETS), resolved HOST-SIDE by the processor before anything
	// spent and injected exactly the way the provider credential is -- never a vault credential handed to the
	// container to fetch them itself. `docs/secrets.md`'s rule survives intact: what crosses the boundary is a
	// value, and the thing that can FETCH values stays on the host.
	//
	// AFTER the PI_FORWARD_ENV loop, for that loop's own stated reason: a name on the operator's blanket host
	// list must not silently outrank the specific reference this trigger declared.
	//
	// BEFORE the egress assign, and that direction is deliberate rather than incidental. A secret named
	// HTTPS_PROXY that WON would point this job away from the proxy its --internal network was built around,
	// while reading exactly like the control working -- an OUTAGE dressed as a policy. config.mjs refuses
	// those names in PI_FORWARD_ENV outright while the policy is armed, for the same reason.
	//
	// BEFORE the mint below too, so the per-job scoped token still wins. A vault-supplied GITHUB_TOKEN overwriting
	// the mint would hand every container a long-lived operator credential: CONST-TOKEN-SCOPED-PER-JOB
	// defeated by a config line, which is the inversion forwardEnvList refuses at boot.
	//
	// Ordering is the BACKSTOP, not the gate. parseTriggers refuses every statically knowable one of these
	// names at load, and the processor refuses the provider's own credential variables and the PI_FORWARD_ENV
	// names pre-spend, where the resolved provider and the host env are in hand. This is the same division of
	// labour the minted token already keeps ("and loadConfig refuses those names at load anyway").
	//
	// A LOOP rather than Object.assign, so a non-string or empty value becomes an ABSENT variable rather than
	// `NAME=`: docker-run skips `undefined` but not `""`, and "never an empty string" is the rule PI_PACKAGES,
	// PI_SESSION_FILE and PI_FLOW already keep. The resolver guarantees non-empty; this is the defense in
	// depth at the DI seam that the empty-token guard keeps for the mint.
	for (const [name, value] of Object.entries(secrets ?? {})) {
		// Issue #997: but for the declared role key, and the declared main key when the role model shares the main provider.
		if (secondaryProvider && providerKeyCandidates(secondaryProvider).includes(name) && name !== secondaryCredential && name !== mainCredential) throw configError(`watch classifier credential variable ${name} is reserved`);
		if (typeof value === "string" && value !== "") env[name] = value;
	}

	// Issue #967: the declared credential is the ONLY variable pi reads for this provider. pi takes the bearer and the
	// OAuth variable before the API key (ANTHROPIC_AUTH_TOKEN, then ANTHROPIC_OAUTH_TOKEN, then ANTHROPIC_API_KEY), so one
	// forwarded from the host by PI_FORWARD_ENV would silently win over the key the trigger declared. Every other
	// candidate is removed after both loops, the way the subscription branch below clears its provider, and the declared
	// value is written last so nothing above can have replaced it.
	if (mainCredential !== null) {
		for (const name of providerKeyCandidates(provider)) if (name !== mainCredential) delete env[name];
		Object.assign(env, credEnv);
	}
	// Issue #997: the same for the declared role credential.
	if (secondaryCredential !== null) {
		for (const name of providerKeyCandidates(secondaryProvider)) if (name !== secondaryCredential) delete env[name];
		Object.assign(env, secondaryCredEnv);
	}
	// Issue #999: the same for each declared auxiliary credential, so a host bearer or OAuth token forwarded by
	// PI_FORWARD_ENV cannot outrank the key the trigger declared for that model.
	for (const [other, declared] of auxiliaryDeclared) {
		for (const name of providerKeyCandidates(other)) if (name !== declared) delete env[name];
		env[declared] = auxiliaryCredEnv[declared];
	}

	// Issue #1843: a key of this provider that came with PI_FORWARD_ENV or a secret stays out as well: the agent's own sign-in is the only thing that may pay for its model.
	if (signsInItself) for (const name of providerKeyCandidates(provider)) delete env[name];

	// An explicit subscription binding is authoritative, including against host API keys and trigger secrets.
	// Only access snapshots cross this boundary; the runner receives closed metadata to check before loading code.
	// `notional: true` (issue #1008) only when the worker marked the snapshot (a connection with no paid extra usage), so
	// the runner admits its calls without charging the cost cap; strictly `=== true`, and absent otherwise, so an entry
	// is byte-identical to one built before the key existed. An older runner ignores it (it accepts extra keys).
	if (subscriptionAuth.length > 0) {
		for (const snapshot of subscriptionAuth) {
			for (const name of providerKeyCandidates(snapshot.provider)) delete env[name];
			Object.assign(env, snapshot.env);
		}
		env.PI_SUBSCRIPTION_AUTH = subscriptionAuthValue(subscriptionAuth);
	}

	// The shipped egress policy's variables (REQ-EGRESS-ALLOWLIST), AFTER the PI_FORWARD_ENV loop so a
	// forwarded name can never override them -- the same ordering, for the same reason, as the minted token
	// below (and loadConfig refuses those names outright while the policy is armed anyway).
	//
	// Empty object when no policy is armed, so `-e` emits nothing and the container env is byte-identical
	// to one built before this feature existed.
	//
	// NODE_USE_ENV_PROXY is the one that matters and the one the hand-written recipe omits. The two proxy
	// variables alone steer git, gh, npm and Chromium but NOT the runner's provider call, because the
	// Anthropic SDK resolves globalThis.fetch and nothing installs a proxy-aware dispatcher without this
	// flag. Behind an internal network that is not a leak, it is an outage: every job dies at its first
	// turn. It rides the closed map, never PI_FORWARD_ENV, so arming the policy cannot half-work.
	Object.assign(env, egressEnv({ proxy: egressProxy, armed: egress }));

	// Issue #341: the job's HOME, only when the worker runs it under `--user` (`home` is passed then and only then).
	// AFTER the PI_FORWARD_ENV and secrets loops, for the egress variables' reason: a forwarded or secret HOME must
	// not win, because a uid with no passwd entry in the image would otherwise get `HOME=/` (Docker) or
	// `HOME=/workspace` (Podman, measured), and pi's auth.json lands nowhere or in the operator's repository.
	// env-internal HOME: written into the job's closed env map here, never read from the worker's environment.
	if (typeof home === "string" && home !== "") env.HOME = home;

	// Issue #503: PI_DISPATCH_KEYLESS is the credential gate's answer and nothing else's, so it is settled AFTER the
	// PI_FORWARD_ENV and secrets loops, as HOME and the egress variables are: both lists refuse the name upstream, and
	// this is the backstop that keeps a value from either one from replacing it, or from appearing on a keyed job.
	if (credEnv[KEYLESS_ENV_NAME] === KEYLESS_VALUE || auxiliaryCredEnv[KEYLESS_ENV_NAME] === KEYLESS_VALUE) env[KEYLESS_ENV_NAME] = KEYLESS_VALUE;
	else delete env[KEYLESS_ENV_NAME];

	// env-internal PI_DISPATCH_ENDPOINT_<ID>_HOST, PI_DISPATCH_ENDPOINT_<ID>_PORT: issue #918, each granted private
	// endpoint's declared host and port, so a job reaches it through the proxy with nothing hard-coded in the repository.
	// Settled AFTER the forward and secrets loops, PI_DISPATCH_KEYLESS's backstop: both lists refuse the prefix upstream
	// (`isReservedEnvName`, config.mjs for PI_FORWARD_ENV), and any key with it is dropped here first, so the worker is
	// the only writer and a job holds exactly the endpoints it was granted.
	for (const key of Object.keys(env)) if (isPrivateEndpointEnvName(key)) delete env[key];
	for (const endpoint of Array.isArray(privateEndpoints) ? privateEndpoints : []) {
		const names = privateEndpointEnvNames(endpoint.id);
		env[names.host] = endpoint.host;
		env[names.port] = String(endpoint.port);
	}

	// env-internal PI_DISPATCH_MCP_TOKEN_<SERVER>: issue #1264, the current access token of each MCP server this job names that its host
	// signed in to. The endpoint variables' backstop: any key with the prefix is dropped first, so a job holds exactly the grants it was given.
	for (const key of Object.keys(env)) if (isMcpTokenEnvName(key)) delete env[key];
	Object.assign(env, mcpTokenEnv(mcpGrants));

	// Issue #501: the per-job dollar cap is the worker's answer and nothing else's, so it is settled again AFTER the
	// PI_FORWARD_ENV and secrets loops, PI_DISPATCH_KEYLESS's backstop. Both lists refuse the name upstream (config.mjs
	// refuses every CONTAINER_ENV_NAMES member in PI_FORWARD_ENV at boot, #502; the loader refuses it in run.secrets);
	// this is the line that holds if either refusal is ever bypassed. A forwarded or secret PI_MAX_COST_MICROS would
	// otherwise replace the computed cap (measured: a host value of 1e12 beat a computed 500000), and on a job with
	// no cap it would send one past the `costCap` gate, which only runs for capped jobs, to an image that may ignore it.
	// It is set ONLY here, once, after both loops. `!== null`, never truthiness: 0 is a real cap (no priced call at
	// all, which a fail-closed job value reads as, `effectiveCostCapMicros`), and a truthy test would send NO cap for
	// it, the widest one there is. Absent (null or undefined) leaves no variable, so a job with no cap carries the env
	// it always did, and never an empty string (the runner refuses one).
	// env-internal PI_MAX_COST_MICROS: written into the job's closed env map here, never read from the worker's environment.
	if (maxCostMicros === null || maxCostMicros === undefined) delete env.PI_MAX_COST_MICROS;
	else env.PI_MAX_COST_MICROS = String(maxCostMicros);

	// Issue #1008: the list-price allowance for the job's subscription calls (the trigger's run.maxSubscriptionUsd,
	// effectiveJobOf's `maxSubscriptionMicros`), the cap's rules exactly: the worker's answer and nothing else's, settled
	// here once AFTER the PI_FORWARD_ENV and secrets loops (both refuse the name upstream, CONTAINER_ENV_NAMES), so a
	// forwarded or secret value can neither replace it nor send one past the `subscriptionAllowance` gate, which only runs
	// for a job that carries one. `!== null`: 0 is a real allowance (a malformed queued value's fail-closed reading, which
	// refuses every subscription call). Absent leaves no variable, so a job without one carries the env it always did.
	// env-internal PI_SUBSCRIPTION_ALLOWANCE_MICROS: written into the job's closed env map here, never read from the worker's environment.
	if (subscriptionAllowanceMicros === null || subscriptionAllowanceMicros === undefined) delete env.PI_SUBSCRIPTION_ALLOWANCE_MICROS;
	else env.PI_SUBSCRIPTION_ALLOWANCE_MICROS = String(subscriptionAllowanceMicros);

	// Issue #545: the exit line's key waits on the container's stdin, and this variable tells the runner to read it.
	// The value names the channel and is never the key: the environment is readable from /proc/1/environ by every
	// process in the container (measured), which is why the key does not travel here. Settled after both loops like
	// the cap above, and ONLY for a run the worker actually hands a key, so a runner never blocks on a stdin no one
	// writes. `=== true`, so only run-container's own boolean asks for it.
	// env-internal PI_EXIT_AUTH: written into the job's closed env map here, never read from the worker's environment.
	// Issue #686: `stdin-frames` names the stdin frame channel instead, the key as frame 1 and the pipe left open for
	// message frames: only for an attempt run-container armed for stdin steering (`steerStdin`, a copying venue and an
	// image declaring it), and only beside PI_STEER=1, so every other attempt's value stays `stdin`, byte-identical.
	if (exitAuth === true) env.PI_EXIT_AUTH = steerStdin === true && steer === true ? "stdin-frames" : "stdin";
	else delete env.PI_EXIT_AUTH;

	// Issue #686: the runner mirrors its session file over stderr as signed records, for an attempt run-container armed
	// (a copying venue, an image that declares `transcriptStderr`, and a key). Settled here like PI_EXIT_AUTH, and only
	// beside it: a record is signed with that key, so without one the runner would mirror nothing anyway. `=== true`.
	// env-internal PI_TRANSCRIPT: written into the job's closed env map here, never read from the worker's environment.
	if (transcriptStderr === true && exitAuth === true) env.PI_TRANSCRIPT = "stderr";
	else delete env.PI_TRANSCRIPT;

	// Issue #704 part 3: the runner reads a project secret bundle's plain variables from the job directory's
	// bundle-env.json, for an attempt run-container armed (a venue that hands them by file, `openshell`, and a bundle
	// with plain variables). Settled after both loops like the two above, so no forwarded or secret value can set it.
	// env-internal PI_BUNDLE_ENV: written into the job's closed env map here, never read from the worker's environment.
	// env-internal PI_SECRET_FILES: names only; the runner verifies every path and mode before loading pi.
	if (Object.keys(secretFilePaths).length > 0) {
		for (const [name, path] of Object.entries(secretFilePaths)) env[name] = path;
		env.PI_SECRET_FILES = Object.keys(secretFilePaths).join(",");
	} else delete env.PI_SECRET_FILES;
	if (bundleEnvFile === true) env.PI_BUNDLE_ENV = "1";
	else delete env.PI_BUNDLE_ENV;

	// Issue #730: the readable runner node (image/entrypoint.sh), for a venue whose connections are mediated by a broker
	// that reads the caller's memory (OpenShell, both modes), and no other. Settled after both loops like the flags above,
	// so no forwarded or secret value can set it, and deleted otherwise: on every other venue the key holders stay on
	// the exec-only node.
	// env-internal PI_RUNNER_OBSERVABLE: written into the job's closed env map here, never read from the worker's environment.
	if (observableRunner === true) env.PI_RUNNER_OBSERVABLE = "1";
	else delete env.PI_RUNNER_OBSERVABLE;

	// Issue #693: only the resolved container size chooses this concurrency limit. Set after forwarding and secrets
	// so even a caller bypassing their reservation cannot replace it with a host or trigger value.
	// env-internal PI_CODEMODE_MAX_WORKERS: written into the job's closed env map here, never read from the worker's environment.
	env.PI_CODEMODE_MAX_WORKERS = String(codemodeWorkersOf(size.memMiB));

	// Issue #865: the job's size, `PI_JOB_SIZE_CPUS` (its CPUs rounded up) and `PI_JOB_SIZE_MEMORY_MIB`, from the same
	// resolved size as the container's flags (`jobSizeEnv`, which the sandbox shell shares). Inside the container a CPU
	// count reads as the host ceiling (`availableParallelism()`) or the whole runtime (`nproc`), never the size, so these
	// are the one place a flow or an image can size a per-CPU worker pool from. Information, not a bound, and read from
	// no payload. Set after forwarding and secrets, for PI_CODEMODE_MAX_WORKERS' reason: both names are reserved in
	// CONTAINER_ENV_NAMES, and this is the backstop if a refusal upstream is ever bypassed.
	Object.assign(env, jobSizeEnv(size));

	// Issue #500: the runner sets these in its own environment, for its child processes, and no value from outside
	// may arrive first. Both lists refuse them upstream (config.mjs for PI_FORWARD_ENV, the triggers loader for
	// run.secrets, through RUNNER_ENV_NAMES); this is the line that holds if either refusal is ever bypassed.
	// env-internal PI_DISPATCH_CHILD_LEDGER: set by the runner inside the container, never by the worker, so removed here.
	delete env.PI_DISPATCH_CHILD_LEDGER;
	// env-internal PI_DISPATCH_RUNNER_PID: set by the runner inside the container, never by the worker, so removed here.
	delete env.PI_DISPATCH_RUNNER_PID;
	// env-internal PI_DISPATCH_PRICE_TABLE: set by the runner inside the container, never by the worker, so removed here.
	delete env.PI_DISPATCH_PRICE_TABLE;

	// Forge-backed jobs, and local cron jobs that opted in via run.github. Other local-folder jobs have
	// no token (CONST-TOKEN-SCOPED-PER-JOB). The mint goes into EVERY one of its forge's variables because
	// each CLI has its own preference -- gh prefers GH_TOKEN over GITHUB_TOKEN, glab prefers GITLAB_TOKEN
	// -- and mirroring forecloses any precedence surprise inside the container.
	//
	// The token goes ONLY into its own forge's names. A GitLab credential exported as GITHUB_TOKEN would
	// be sent by `gh` to github.com on the agent's first tab-complete: a working credential handed to the
	// wrong host, which is how a scoped token stops being scoped.
	//
	// This assignment deliberately sits AFTER the PI_FORWARD_ENV loop so a forwarded name can never
	// override the mint (and loadConfig refuses those names at load anyway).
	// Absent token => absent variable, never an empty one.
	//
	// The forge is looked UP, never fallen back to. This was an `if gitlab / else github`, and the `else`
	// was the whole hazard: a job of any kind the table did not name -- a new forge wired up everywhere but
	// here, a typo that survived validation -- got its credential exported as GITHUB_TOKEN and GH_TOKEN,
	// which is precisely the "working credential handed to the wrong host" the paragraph above describes.
	// A local cron job that opted in via run.github has kind "local" and genuinely wants GitHub's names, so
	// it is mapped explicitly rather than inheriting them from a default.
	if (githubToken) {
		const spec = forgeSpec(forgeKind === "local" ? "github" : forgeKind);
		if (!spec) {
			throw configError(`buildContainerEnv: no token variable names for job kind ${JSON.stringify(forgeKind)} -- add it to FORGES in worker/src/forges.mjs rather than letting it inherit another forge's`);
		}
		for (const name of spec.tokenVars) env[name] = githubToken;
		const host = forgeHosts?.[forgeKind];
		if (host) for (const name of spec.hostVars) env[name] = host;
	}

	// OQ-043: the receiver's own lookup credential (FORGEJO_PERMISSION_TOKEN) is an admin account's token and never a
	// job's. PI_FORWARD_ENV and run.secrets both refuse it upstream; this is the line that holds if either is bypassed.
	for (const name of RECEIVER_ONLY_VARS) delete env[name];

	return { env, mainCredentialSource };
}
