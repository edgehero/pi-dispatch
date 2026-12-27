/**
 * The worker's side of the model relay (issue #1311, `INT-MODEL-RELAY`): which of a job's keys go to the relay, whether a job can reach
 * it, and one attempt's grant from its start to its end.
 *
 * The order is what keeps a key out of a job. The environment is built as it always was, with whichever key this job is to use. Then,
 * before anything is started, each key the relay serves is moved into the grant, and the job's variable gets the token instead.
 * A key that stays says why. Nothing here falls back: a relay that is due and does not answer holds the job.
 */

import * as nodeFs from "node:fs";
import { join } from "node:path";
import { get as httpGet, Agent } from "node:http";
import { buildContainerEnv, providerKeyCandidates, roleModelOf } from "./env-allowlist.mjs";
import { jobProviders } from "./job-credentials.mjs";
import { isOAuthTokenValue } from "./provider-key.mjs";
import { KEYLESS_ENV_NAME } from "./reserved-env.mjs";
import { composedCost } from "./model-endpoints.mjs";
import { runWithInput } from "./endpoint-grants.mjs";
import { MODEL_RELAY_VERSION, RELAY_PROVIDERS, emptyRelayCounts, newRelayId } from "./model-relay-contract.mjs";
import { makeRelayFolders, readRelayCounts, relayFolders, relayPlace, relayProven, removeRelayCounts, removeRelayGrant, setRelayProven, sweepRelayFiles, writeRelayGrant } from "./model-relay-files.mjs";
import { relayModel } from "./model-relay-usage.mjs";

/** The name each runtime's proxy knows this machine by (`HOST_ROUTES`), and so the address a job is given. */
export const RELAY_HOSTS = Object.freeze({ docker: "host.docker.internal", podman: "host.containers.internal" });

/** With no time limit a grant is a lease, renewed while its worker lives: a worker that dies leaves a key that ends by itself. */
export const RELAY_LEASE_MS = 24 * 60 * 60_000;
/** Shorter than the five minutes below, so that a time limit somebody extends reaches the grant before it ends. */
export const RELAY_RENEW_MS = 4 * 60_000;
export const RELAY_AFTER_LIMIT_MS = 5 * 60_000;
/** How long the end of a run waits for the relay to finish writing what the last call used. */
export const RELAY_SETTLE_MS = 1_000;

const idsOf = (refs, provider) => refs.filter((ref) => typeof ref === "string" && ref.startsWith(`${provider}/`)).map((ref) => ref.slice(provider.length + 1));
const refOf = (model) => (typeof model?.provider === "string" && typeof model?.model === "string" ? [`${model.provider}/${model.model}`] : []);

/** Whether the overlay's models.json sends any call of this provider somewhere else. */
function ownAddress(models, provider) {
	const entry = models?.providers?.[provider];
	if (entry === null || typeof entry !== "object") return false;
	return entry.baseUrl !== undefined || (Array.isArray(entry.models) && entry.models.some((model) => model?.baseUrl !== undefined));
}

/** The prices the overlay sets for this provider's models, as pi composes them. */
function overlayCosts(models, provider) {
	const entry = models?.providers?.[provider];
	if (entry === null || typeof entry !== "object") return null;
	const ids = [...(Array.isArray(entry.models) ? entry.models.map((model) => model?.id) : []), ...["modelOverrides", "imageModelOverrides", "classifierModelOverrides"].flatMap((map) => Object.keys(entry[map] ?? {}))];
	const costs = {};
	for (const modelId of new Set(ids)) {
		if (typeof modelId !== "string") continue;
		const cost = composedCost({ models, provider, modelId, builtinModel: relayModel });
		if (cost === null || !["input", "output", "cacheRead", "cacheWrite"].every((rate) => Number.isFinite(cost[rate]) && cost[rate] >= 0)) continue;
		// The limits of a model the catalog does not have, or has another limit for: enforce mode bounds a call by them.
		const own = { ...(Array.isArray(entry.models) ? entry.models : []).findLast((model) => model?.id === modelId), ...entry.modelOverrides?.[modelId] };
		costs[modelId] = { ...cost, ...Object.fromEntries(["maxTokens", "contextWindow"].filter((key) => Number.isSafeInteger(own[key]) && own[key] > 0).map((key) => [key, own[key]])) };
	}
	return Object.keys(costs).length > 0 ? costs : null;
}

/**
 * What of a built environment goes to the relay: `{ providers, stays }`. `providers` is a grant's own part, keys and all, and never
 * leaves this process but in the grant. Only the providers the job runs on are looked at: a key the operator forwards for a
 * tool of their own is theirs to forward, and the tool would not know the relay.
 */
export function relayPlan({ env, job, subscriptionAuth = [], overlayModels = null }) {
	const others = [...refOf(roleModelOf(job)), ...(job.auxiliaryModels ?? [])];
	const refs = [`${job.provider}/${job.model}`, ...others];
	const providers = {};
	const stays = {};
	for (const name of jobProviders(job)) {
		if (subscriptionAuth.some((row) => row.provider === name)) {
			stays[name] = "subscription";
			continue;
		}
		const variable = RELAY_PROVIDERS[name]?.variable;
		const key = Object.hasOwn(RELAY_PROVIDERS, name) ? env[variable] : undefined;
		if (name === job.provider && Object.hasOwn(env, KEYLESS_ENV_NAME)) stays[name] = "no-key";
		else if (!Object.hasOwn(RELAY_PROVIDERS, name)) stays[name] = "not-served";
		else if (ownAddress(overlayModels, name)) stays[name] = "own-address";
		else if (typeof key !== "string" || key === "") {
			// A model the job may switch to and holds no key for: there is nothing to move, and nothing it could call.
			if (name === job.provider) stays[name] = "sign-in-token";
		}
		// pi reads a provider's bearer and sign-in variables before its key: with one of them there it is what the calls would carry.
		else if (isOAuthTokenValue(name, key) || providerKeyCandidates(name).some((other) => other !== variable && env[other])) stays[name] = "sign-in-token";
		// Moving one of the two would only make the record say that the key was not in the job.
		else if (Object.entries(env).some(([other, value]) => other !== variable && typeof value === "string" && value.includes(key))) stays[name] = "given-twice";
		else {
			const costs = overlayCosts(overlayModels, name);
			const models = Array.isArray(job.models) && job.models.length > 0 ? [...new Set(idsOf([...refs, ...job.models], name))] : null;
			providers[name] = { key, models, ...(costs !== null ? { costs } : {}) };
		}
	}
	return { providers, stays };
}

/** The names the operator forwards into this job: none for the closed kinds, which run no tool that could want one. */
export const forwardedInto = (job, names) => (job.answerDraft || job.watch || job.questionGrouping || job.modelPoolCheck || job.dispatcherDecision || job.council || job.purpose === "merge-review" || job.taskDraft || job.fixDraft ? [] : names);

/** The bash the proxy's own container runs to ask the relay the way a job does: a tunnel through squid, then one small request. */
const PROBE = `exec 3<>/dev/tcp/127.0.0.1/3128 || exit 7
printf 'CONNECT %s HTTP/1.1\\r\\nHost: %s\\r\\n\\r\\n' "$1" "$1" >&3
IFS= read -r -t 5 line <&3 || exit 8
echo "$line"
case "$line" in *" 200 "*) ;; *) exit 9;; esac
while IFS= read -r -t 5 h <&3 && [ "$h" != $'\\r' ]; do :; done
printf 'GET /health HTTP/1.1\\r\\nHost: relay\\r\\nConnection: close\\r\\n\\r\\n' >&3
timeout 5 head -c 2000 <&3`;

/**
 * Whether a job on this runtime would reach the relay: `{ up: true }`, or `{ up: false, why }`. `why` is `rules` (the proxy refuses the
 * relay's address: its rules were made before the relay), `down` (nothing answers there), `other` (something that is not this relay does,
 * or one that was started in another folder than `place` is the name of, and knows none of this one's grants) or `unread` (the question
 * itself could not be asked).
 */
export async function askRelay({ spawnFn, bin = "docker", proxy, port, place, run = runWithInput, timeoutMs = 15_000 }) {
	const target = `${RELAY_HOSTS[bin] ?? RELAY_HOSTS.docker}:${port}`;
	const { code, stdout } = await run(spawnFn, bin, ["exec", proxy, "bash", "-c", PROBE, "probe", target], "", { timeoutMs });
	const text = String(stdout ?? "");
	const status = /^HTTP\/1\.\d (\d{3})/.exec(text)?.[1];
	if (status === undefined) return { up: false, why: "unread" };
	if (status !== "200") return { up: false, why: status === "403" ? "rules" : "down" };
	try {
		const said = JSON.parse(text.slice(text.lastIndexOf("\r\n\r\n") + 4));
		return code === 0 && said.relay === "pi-dispatch" && said.version === MODEL_RELAY_VERSION && (place === undefined || said.place === place) ? { up: true } : { up: false, why: "other" };
	} catch {
		return { up: false, why: "down" };
	}
}

/**
 * Whether this job's keys go through the relay: `{ relay: true, mode }`, `{ relay: false, why }` or `{ wait: why }`.
 *
 * `why` a job is not relayed: `off` (this machine), `project` (its project opted out), `venue` (OpenShell keeps the key out of the
 * box itself), `no-egress` (PI_EGRESS=0: a job that reaches everything gains nothing by it) or `not-set-up`: the machine
 * is on `auto` and no job ever reached a relay here, so an upgrade alone changes nothing. A machine that says `count` or `enforce` has
 * asked for it, and waits from the first job.
 */
export async function relayForJob({ setting, optedOut = false, bin, armed, cwd, ask, enforced = () => false, fs = nodeFs }) {
	if (setting === "off") return { relay: false, why: "off" };
	if (optedOut) return { relay: false, why: "project" };
	if (!Object.hasOwn(RELAY_HOSTS, bin ?? "")) return { relay: false, why: "venue" };
	if (!armed) return { relay: false, why: "no-egress" };
	const proven = relayProven(cwd, { fs });
	const answer = await ask();
	if (answer.up) {
		if (!proven) setRelayProven(cwd, true, { fs });
		return { relay: true, mode: setting === "auto" ? (enforced() ? "enforce" : "count") : setting };
	}
	return setting === "auto" && !proven ? { relay: false, why: "not-set-up" } : { wait: answer.why };
}

/**
 * One attempt's grant. `open` writes it, moves the keys out of `env` and puts the token in; it changes nothing in `env` until the grant
 * is written. The handle's `withdraw` (the sandbox waits, or the end), `reissue` (it goes on: a new token, the same counts) and
 * `close`, which gives back what the relay counted, or null where it could not be read.
 */
export function openRelayGrant({ cwd, env, plan, job, attempt = 0, bin = "docker", port, mode, capMicros = null, leftMs = () => null, now = () => Date.now(), timers = { setInterval, clearInterval }, log = () => {}, fs = nodeFs }) {
	const names = Object.keys(plan.providers);
	if (names.length === 0) return null;
	const folders = makeRelayFolders(cwd, { fs });
	const id = newRelayId();
	const secrets = [];
	let token = null;
	let closed = null;
	const write = (same) => {
		const left = leftMs();
		const expiresAt = now() + (Number.isFinite(left) && left > 0 ? Math.ceil(left) + RELAY_AFTER_LIMIT_MS : RELAY_LEASE_MS);
		const written = writeRelayGrant(folders, { id, job, attempt, expiresAt, capMicros: mode === "enforce" ? capMicros : null, providers: plan.providers }, { fs, ...(same ? { token } : {}) });
		if (!secrets.includes(written)) secrets.push(written);
		return written;
	};
	const removeCounts = () => {
		try {
			removeRelayCounts(folders, id, { fs });
		} catch (error) {
			log("model_relay_counts_stay", { code: error?.code ?? null });
		}
	};
	const withdraw = () => {
		if (token === null) return true;
		try {
			removeRelayGrant(folders, token, { fs });
			token = null;
			return true;
		} catch (error) {
			log("model_relay_grant_stays", { code: error?.code ?? null });
			return false;
		}
	};
	token = write(false);
	for (const name of names) env[RELAY_PROVIDERS[name].variable] = token;
	// env-internal PI_JOB_MODEL_RELAY: written into the job's own environment, for its runner to read.
	env.PI_JOB_MODEL_RELAY = JSON.stringify({ url: `http://${RELAY_HOSTS[bin]}:${port}`, providers: names });
	const renew = timers.setInterval(() => {
		try {
			if (token !== null) write(true);
		} catch (error) {
			log("model_relay_grant_unrenewed", { code: error?.code ?? null });
		}
	}, RELAY_RENEW_MS);
	renew?.unref?.();
	return {
		id,
		mode,
		providers: names,
		stays: plan.stays,
		/** Every token this attempt had: what a job's output is cleared of. */
		tokens: () => [...secrets],
		withdraw,
		reissue() {
			if (!withdraw()) throw new Error("the last token of the model relay could not be withdrawn");
			token = write(false);
			return token;
		},
		/** Whether the relay that answers here reads this very grant: one started in another folder would refuse every call. */
		known: ({ get = httpGet, timeoutMs = 5_000 } = {}) => new Promise((resolve) => {
			const req = get({ host: "127.0.0.1", port, path: "/grant", agent: new Agent(), timeout: timeoutMs, headers: { authorization: `Bearer ${token}` } }, (res) => {
				let text = "";
				res.setEncoding("utf8");
				res.on("data", (part) => (text = `${text}${part}`.slice(0, 4_096)));
				res.on("error", () => resolve(false));
				res.on("end", () => {
					try {
						resolve(res.statusCode === 200 && JSON.parse(text).id === id);
					} catch {
						resolve(false);
					}
				});
			});
			req.on("timeout", () => req.destroy(new Error("no answer")));
			req.on("error", () => resolve(false));
		}),
		/** The end of the token, at once and for good. What was counted stays for `close`. */
		end() {
			timers.clearInterval(renew);
			withdraw();
		},
		/** The end of the attempt, whatever way it ends. Asked again it gives the same answer. */
		close(options) {
			closed ??= this.count(options);
			return closed;
		},
		async count({ settleMs = RELAY_SETTLE_MS, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
			this.end();
			let counts = readRelayCounts(folders, id, { fs });
			for (let waited = 0; counts !== null && counts.open > 0 && waited < settleMs; waited += 50) {
				await sleep(50);
				counts = readRelayCounts(folders, id, { fs }) ?? counts;
			}
			const there = counts !== null || !fs.existsSync(join(folders.counts, `${id}.json`));
			removeCounts();
			// A call that never ended, or whose end could not be written, was sent all the same.
			return counts !== null ? { ...counts, unread: counts.unread + counts.open, open: 0 } : there ? emptyRelayCounts(id) : null;
		},
	};
}

/** What a worker that died left behind. Asked at a worker's start, before it takes a job. */
export function clearRelayFiles(cwd, { fs = nodeFs, log = () => {}, identity } = {}) {
	const swept = sweepRelayFiles(relayFolders(cwd), { fs, ...(identity ? { identity } : {}) });
	if (swept.removed > 0 || swept.failed > 0) log("model_relay_grants_cleared", swept);
	return swept;
}

/**
 * The worker's question before a job costs anything (`modelRelay` of `runJob`): whether this job's keys go through the relay,
 * `relayForJob`'s answers and `{ relay: false, why: "keys", stays }` for one with no key the relay serves, which never waits for it.
 * The environment it reads is the one the job would get, from the same builder; where that refuses, the job's own start says why.
 */
export function makeModelRelayGate({ cwd, setting, port, egress, proxy, hostEnv, forwardEnv = [], authFromPi = false, binOf, optedOut = () => false, enforced = () => false, spawnFn, fs = nodeFs, ask = askRelay, build = buildContainerEnv }) {
	return async function modelRelayOf(job, { secrets = {}, subscriptionAuth = [], modelEndpoints = null, mainCredential = null, secondaryCredential = null } = {}) {
		if (setting === "off") return { relay: false, why: "off" };
		const env = (() => {
			try {
				return build({ provider: job.provider, secondaryProvider: roleModelOf(job)?.provider ?? null, model: job.model, hostEnv, forwardEnv: forwardedInto(job, forwardEnv), authFromPi, secrets, subscriptionAuth, modelEndpoints, mainCredential, secondaryCredential, auxiliaryModels: job.auxiliaryModels ?? null });
			} catch {
				return {};
			}
		})();
		const { providers, stays } = relayPlan({ env, job, subscriptionAuth, overlayModels: modelEndpoints?.models ?? null });
		if (Object.keys(providers).length === 0) return { relay: false, why: "keys", stays };
		const bin = binOf(job);
		return relayForJob({ setting, optedOut: optedOut(job) === true, bin, armed: egress === true, cwd, enforced, fs, ask: () => ask({ spawnFn, bin, proxy, port, place: relayPlace(relayFolders(cwd), { fs }) }) });
	};
}
