/**
 * What an attempt's container was handed, for its record (issue #1311, INT-RUN-HISTORY-FILE-CONTRACT `credentials`): for each provider
 * whether it got the key itself or something that ends, whose forge token it held, and the NAMES of the variables with its
 * automation's own secrets and the ones the operator forwards. It answers one question after a run: what could its agent have read?
 *
 * Closed words and variable names. No value, no reference and no length of one goes in, and the record rebuilds it from the same
 * lists (`recordedCredentials`), so a source that held more could still not write it.
 */
import { providerKeyCandidates } from "./env-allowlist.mjs";
import { jobProviders } from "./job-providers.mjs";
import { KEYLESS_ENV_NAME } from "./reserved-env.mjs";
import { FORGE_TOKEN_SOURCES } from "./job-credentials-record.mjs";
import { RELAY_PROVIDERS } from "./model-relay-contract.mjs";

const has = (env, name) => typeof env?.[name] === "string" && env[name] !== "";

/** The facts of one attempt, from the environment its container is about to get. `relayed` are the providers whose key went to the relay. */
export function jobCredentials({ env = {}, job = {}, relayed = [], subscriptionAuth = [], secrets = {}, forwardEnv = [], forge = null, mcpGrants = [], agent = null } = {}) {
	const model = jobProviders(job).flatMap((provider) => {
		if (agent !== null && provider === job.provider) return [{ provider, held: "apart" }];
		if (relayed.includes(provider)) return [{ provider, held: "relay" }];
		if (subscriptionAuth.some((row) => row?.provider === provider)) return [{ provider, held: "lease" }];
		if (provider === job.provider && Object.hasOwn(env, KEYLESS_ENV_NAME)) return [{ provider, held: "keyless" }];
		// A model it may switch to and holds no key for is one it cannot call, so there is nothing to say.
		return providerKeyCandidates(provider).some((name) => has(env, name)) ? [{ provider, held: "key" }] : [];
	});
	// A key that went to the relay is not in the job, whichever way it came: its variable holds the token `model` already names.
	const moved = relayed.map((provider) => RELAY_PROVIDERS[provider]?.variable);
	const secret = Object.keys(secrets ?? {}).filter((name) => !moved.includes(name));
	return { model, ...(FORGE_TOKEN_SOURCES.includes(forge) ? { forge } : {}), ...(mcpGrants.length > 0 ? { mcp: mcpGrants.map((grant) => grant.server) } : {}), secrets: secret, forwarded: forwardEnv.filter((name) => has(env, name) && !secret.includes(name) && !moved.includes(name)) };
}
