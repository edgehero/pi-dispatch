/**
 * A model-side resident's models at each container start (issue #1136, `DES-RESIDENT-SUPERVISOR` "Decision models" and
 * "Credentials", `INT-RESIDENT-RUNTIME-CONTRACT`):
 *
 *   `residentModelAdmission`     before a start, each listed model against the catalog and the operator's overlay: a
 *                                model either knows (`checkModelsKnown`), a classifier held to the question-grouping
 *                                model's rule, a chat model the runner's bound can price (`failoverModelStatus`). Radius's
 *                                `pi-decision` models are refused first as unknown: the built-in catalog lists none. The
 *                                session model is the first listed chat model (none for a classifier-only entry).
 *   `resolveResidentModelKeys`   the provider keys, resolved again at every start from the entry's `secrets` and
 *                                `secretsProfile` through the path a watch rule's `decide` model and an answer rule's
 *                                `decisionModel` take (`declaredKeyFields`, then the secondary-provider rule of
 *                                `buildContainerEnv`): a declared key is that provider's credential exclusively, and a
 *                                provider with none takes the worker's own credential, as a decision model on another
 *                                provider does. Never a subscription login. Passed as bare `-e NAME` (issue #1114).
 *   `residentModelsJson`         the per-resident copy of the overlay's `models.json`: the listed models' providers only,
 *                                each with its listed models' definitions and overrides, and no `apiKey`, rebuilt at each
 *                                start and mounted read-only where a job's overlay puts it (`/opt/pi-global/models.json`),
 *                                never the host-wide overlay folder.
 *
 * Every refusal is a closed word of `RESIDENT_REFUSAL_REASONS`; a log line names variables and closed words, never a
 * value or a reference.
 */

import * as nodeFs from "node:fs";
import { join } from "node:path";
import { declaredKeyFields } from "./answerer-runtime.mjs";
import { declaredProviderKey, providerKeyCandidates, resolveProviderCredential } from "./env-allowlist.mjs";
import { builtinClassifier, builtinModel, checkModelsKnown, isBuiltinModel, isOverlayModel } from "./model-catalog.mjs";
import { baseUrlTarget, endpointsAt } from "./model-endpoints.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { decisionModelIn, failoverModelStatus, runnerPricesApi } from "./model-status.mjs";
import { isOAuthTokenValue, nonApiKeyKind } from "./provider-key.mjs";
import { residentPaths } from "./residents.mjs";

/** The per-resident models file's name in `<residentsDir>/<name>/`, and where the container reads it. */
export const RESIDENT_MODELS_FILE = "models.json";
export const RESIDENT_MODELS_CONTAINER_PATH = "/opt/pi-global/models.json";
/** The one `apiKey` the copy keeps: a keyless endpoint's fixed, non-secret reference, whose value the worker writes. */
const KEYLESS_API_KEY = "$PI_DISPATCH_KEYLESS";

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** The override maps a models.json provider entry carries since pi 1.11.0 (chat, image and decision models'). */
const OVERRIDE_MAPS = Object.freeze(["modelOverrides", "imageModelOverrides", "classifierModelOverrides"]);
const refused = (reason) => ({ refused: reason });

/** `<residentsDir>/<name>/models.json`. */
export function residentModelsPath(residentsDir, name) {
	return join(residentPaths(residentsDir, name).dir, RESIDENT_MODELS_FILE);
}

/** The overlay read once, its error kept, so `checkModelsKnown` and the rules below judge one read. */
function overlayOnce(readOverlay) {
	let read = null;
	return () => {
		read ??= (() => {
			try {
				return { value: readOverlay() };
			} catch (error) {
				return { error };
			}
		})();
		if (read.error) throw read.error;
		return read.value;
	};
}

/**
 * Whether the decision model `ref` names passes the question-grouping model's rule (`worker/src/question-group-runtime.mjs`),
 * composed as the grouping model's lookup composes it (`decisionModelIn`): the catalog's classifier or, since pi 1.11.0,
 * the overlay's own decision entry (`"type": "classifier"`), with the overlay's `classifierModelOverrides` over it; its api
 * one the runner's bound prices, its input rate finite, its output rate 0 and its context window known, which makes the
 * input-only ceiling. A chat entry of the same id is another model, and so is `modelOverrides`, which pi applies to chat
 * models alone.
 */
function classifierAdmitted({ provider, model }, overlay, classifierOf) {
	const selected = decisionModelIn(overlay, { provider, id: model }, { classifierOf });
	return selected !== null && selected.type === "classifier" && runnerPricesApi(selected.api) && Number.isFinite(selected.cost?.input) && selected.cost.input >= 0 && selected.cost.output === 0 && Number.isSafeInteger(selected.contextWindow) && selected.contextWindow > 0;
}

/**
 * Whether `entry`'s models may run, and its session model. PURE over `readOverlay` (the overlay's `models.json`,
 * `readOverlayModels`; it may throw as that does) and the catalog lookups. Returns `{ ok: true, sessionModel }`, with
 * `sessionModel` `{ provider, model }` or null, or `{ refused: reason }`:
 *   - `model-unknown`: a model neither the catalog nor the overlay knows (Radius's `pi-decision` models among them), or
 *     an overlay pi would not load;
 *   - `model-overlay-unreadable`: the overlay could not be read for a reason a later read may clear;
 *   - `model-fallback-unlisted`: a listed model declares a server-side fallback the list does not name;
 *   - `model-unpriced`: a classifier outside the rule above, a chat model the runner's bound cannot price, or a model
 *     that is neither (an image model, whose call is refused under any cap).
 * A reference the catalog files as both a classifier and a chat model is held to both rules.
 */
export function residentModelAdmission(entry, { readOverlay = () => null, lookup = builtinModel, classifierOf = builtinClassifier } = {}) {
	const refs = (entry?.models ?? []).map((ref) => ({ ref, ...splitModelEntry(ref) }));
	if (refs.length === 0 || refs.some((r) => typeof r.provider !== "string")) return refused("model-unknown");
	const read = overlayOnce(readOverlay);
	const known = checkModelsKnown(refs.map((r) => ({ provider: r.provider, id: r.model })), { readOverlay: read });
	if (known.unavailable) return refused("model-overlay-unreadable");
	if (known.unknown) return refused("model-unknown");
	if (known.fallbackUnlisted) return refused("model-fallback-unlisted");
	const overlay = read();
	let sessionModel = null;
	for (const r of refs) {
		// pi 1.11.0: an overlay entry is the model of its type (`type`, absent for chat), and replaces only the model of its
		// type and id, so a decision model and a chat model of one id are two models, held each to its own rule.
		const classifier = classifierOf(r.provider, r.model) !== null || isOverlayModel(overlay, r.provider, r.model, { type: "classifier" });
		const chat = isBuiltinModel(r.provider, r.model, { chatOnly: true }) || isOverlayModel(overlay, r.provider, r.model, { type: "chat" });
		if (!classifier && !chat) return refused("model-unpriced");
		if (classifier && !classifierAdmitted(r, overlay, classifierOf)) return refused("model-unpriced");
		if (chat) {
			const status = failoverModelStatus(r.ref, { models: overlay, lookup });
			if (status.reason === "model-unknown") return refused("model-unknown");
			if (status.reason === "model-not-allowed") return refused("model-fallback-unlisted");
			if (status.reason !== null) return refused("model-unpriced");
			sessionModel ??= { provider: r.provider, model: r.model };
		}
	}
	return { ok: true, sessionModel };
}

/**
 * What each of `entry`'s models dials through the overlay (issue #1219): `[{ ref, host, port, modelEndpoint, privateEndpoint }]`
 * for every listed model whose effective baseUrl the overlay's `models.json` sets (its own, else its provider's), each with
 * the declared model endpoint at that host and port (`endpointsAt`, the one match the job path and doctor use) or null,
 * and the id of a private endpoint the ENTRY names at that host and port or null. A model with no overlay baseUrl dials
 * its provider's built-in host on 443, which the entry's `egress` covers, and is left out.
 */
export function residentModelDials(entry, { overlay = null, modelEndpoints = [], privateEndpoints = [] } = {}) {
	const out = [];
	const named = new Set(entry?.privateEndpoints ?? []);
	for (const ref of entry?.models ?? []) {
		const { provider, model } = splitModelEntry(ref);
		if (typeof provider !== "string") continue;
		const providers = overlay?.providers;
		const prov = providers !== null && typeof providers === "object" && Object.hasOwn(providers, provider) ? providers[provider] : null;
		if (prov === null || typeof prov !== "object") continue;
		const own = Array.isArray(prov.models) ? prov.models.find((m) => m?.id === model) : null;
		const baseUrl = typeof own?.baseUrl === "string" ? own.baseUrl : prov.baseUrl;
		const target = baseUrlTarget(baseUrl);
		if (target === null) continue;
		const modelEndpoint = endpointsAt(baseUrl, modelEndpoints)[0]?.id ?? null;
		const privateEndpoint = (privateEndpoints ?? []).find((e) => named.has(e.id) && e.host === target.host && e.port === target.port)?.id ?? null;
		out.push({ ref, host: target.host, port: target.port, modelEndpoint, privateEndpoint });
	}
	return out;
}

/** The model endpoint ids a resident's grant lists (issue #1219): those its models dial, each once, sorted. */
export function residentModelEndpointIds(dials) {
	return [...new Set((dials ?? []).map((d) => d.modelEndpoint).filter((id) => typeof id === "string"))].sort();
}

/**
 * The provider keys of `entry`'s models, resolved now: `{ ok: true, keys, names }` (`keys` variable -> value, `names`
 * the variables, sorted) or `{ refused: reason }`. Arguments:
 *
 *   resolveSecrets   the deployment's resolver (`makeSecretsResolver`), asked once with the entry's declared keys of its
 *                    own providers and its profile; never asked when the entry declares none
 *   overlayProfiles  the settings overlay's secret profiles, as a job's resolve is handed them
 *   hostEnv, authFromPi, agentDir, readFile, forwardEnv, modelEndpoints  the host credential's inputs, a job's
 *   keyNames         pi's variable list for a provider (`providerKeyCandidates`)
 *
 * Refusals: the resolver's own answers by the job's words (`secret-profile-unknown`, `secret-profile-ambiguous`,
 * `secret-name-reserved`, `secret-unresolved`, `secret-resolver-unreachable`); `provider-unconfigured` for a provider
 * with no declared key and no credential on the host, or a declared key that holds a subscription token; and
 * `model-overlay-unreadable` when a custom provider's keyless endpoint could not be judged on this read. A host
 * credential is never a subscription login: an OAuth token variable is left out, and with nothing else the provider is
 * unconfigured.
 *
 * Issue #1218: `bound` lists the providers this host binds to a ChatGPT or Claude subscription connection. Such a provider
 * resolves no key here: its credential is the connection's leased snapshot, which the supervisor prepares after this,
 * and the binding is authoritative, as for a job: a key the entry declares for it is held back (`declared_key_withheld`),
 * and the host's API key never stands in for the subscription.
 */
export async function resolveResidentModelKeys({ entry, resolveSecrets, overlayProfiles = {}, hostEnv = {}, authFromPi = false, agentDir, readFile, forwardEnv = [], modelEndpoints = null, keyNames = providerKeyCandidates, bound = [], log = () => {} }) {
	const all = [...new Set((entry?.models ?? []).map((ref) => splitModelEntry(ref)?.provider).filter((p) => typeof p === "string"))];
	const boundHere = all.filter((p) => bound.includes(p));
	if (boundHere.length > 0) {
		const named = Object.keys(entry?.secrets ?? {}).filter((name) => boundHere.some((provider) => keyNames(provider).includes(name)));
		if (named.length > 0) log("declared_key_withheld", { resident: entry.name, names: named.sort(), why: "subscription-bound" });
	}
	const providers = all.filter((p) => !boundHere.includes(p));
	if (providers.length === 0) return { ok: true, keys: {}, names: [] };
	const declared = declaredKeyFields(entry, providers, keyNames);
	if (declared.withheld.length > 0) log("declared_key_withheld", { resident: entry.name, names: declared.withheld });
	let secrets = {};
	if (declared.fields.secrets !== undefined) {
		const resolved = await resolveSecrets({ secrets: declared.fields.secrets, ...(declared.fields.secretsProfile ? { secretsProfile: declared.fields.secretsProfile } : {}) }, { overlayProfiles });
		if (resolved?.profileUnknown) return refused("secret-profile-unknown");
		if (resolved?.ambiguous) return refused("secret-profile-ambiguous");
		if (resolved?.reserved !== undefined) return refused("secret-name-reserved");
		if (resolved?.unresolved) return refused("secret-unresolved");
		if (resolved?.unreachable) return refused("secret-resolver-unreachable");
		if (resolved?.ok !== true) return refused("secret-unresolved");
		secrets = resolved.secrets ?? {};
	}
	const keys = {};
	for (const provider of providers) {
		const name = declaredProviderKey({ provider, secrets: declared.fields.secrets ?? {} }, { forwardEnv });
		if (name !== null) {
			const value = Object.hasOwn(secrets, name) ? secrets[name] : undefined;
			if (typeof value !== "string" || value === "") return refused("secret-unresolved");
			if (isOAuthTokenValue(provider, value)) {
				log("resident_key_refused", { resident: entry.name, provider, name, why: "subscription-token" });
				return refused("provider-unconfigured");
			}
			keys[name] = value;
			continue;
		}
		let env;
		try {
			env = resolveProviderCredential({ provider, hostEnv, authFromPi, agentDir, ...(readFile ? { readFile } : {}), forwardEnv: [], modelEndpoints });
		} catch (error) {
			if (error?.piDispatchTransient === true) return refused("model-overlay-unreadable");
			if (error?.piDispatchConfig !== true) throw error;
			log("resident_key_refused", { resident: entry.name, provider, why: "no-credential" });
			return refused("provider-unconfigured");
		}
		const usable = Object.entries(env).filter(([variable]) => nonApiKeyKind(variable) !== "oauth");
		if (usable.length === 0) {
			log("resident_key_refused", { resident: entry.name, provider, why: "subscription-login" });
			return refused("provider-unconfigured");
		}
		for (const [variable, value] of usable) keys[variable] = value;
	}
	return { ok: true, keys, names: Object.keys(keys).sort() };
}

/**
 * The per-resident `models.json`, from the overlay's (`readOverlayModels`' value), PURE: an object of the listed models'
 * providers only, each provider entry with every field but `apiKey`, its `models` narrowed to the listed ids and its
 * `modelOverrides`, `imageModelOverrides` and `classifierModelOverrides` to the listed ids, or null when the overlay has no entry for any listed model's provider. The one
 * `apiKey` kept is a keyless endpoint's fixed reference (`$PI_DISPATCH_KEYLESS`), which names no secret; every other
 * is left out, since the keys reach the container by env.
 */
export function residentModelsJson(entry, overlay) {
	const providers = overlay?.providers;
	if (!isPlainObject(providers)) return null;
	const listed = new Map();
	for (const ref of entry?.models ?? []) {
		const split = splitModelEntry(ref);
		if (!split) continue;
		if (!listed.has(split.provider)) listed.set(split.provider, new Set());
		listed.get(split.provider).add(split.model);
	}
	const out = {};
	for (const [provider, ids] of listed) {
		if (!Object.hasOwn(providers, provider) || !isPlainObject(providers[provider])) continue;
		const source = providers[provider];
		const copy = {};
		for (const [field, value] of Object.entries(source)) {
			if (field === "apiKey") {
				if (value === KEYLESS_API_KEY) copy.apiKey = value;
				continue;
			}
			if (field === "models" && Array.isArray(value)) copy.models = value.filter((m) => isPlainObject(m) && ids.has(m.id));
			// The three override maps (the image and decision ones pi 1.11.0's), each narrowed to the listed ids.
			else if (OVERRIDE_MAPS.includes(field) && isPlainObject(value)) copy[field] = Object.fromEntries(Object.entries(value).filter(([id]) => ids.has(id)));
			else copy[field] = value;
		}
		Object.defineProperty(out, provider, { value: copy, enumerable: true });
	}
	return Object.keys(out).length === 0 ? null : { providers: out };
}

/**
 * Write the per-resident copy (`residentModelsJson`'s value) to `<residentsDir>/<name>/models.json`, 0600, by a temp
 * file and a rename, and answer its host path; with `json` null, remove a copy an earlier start left and answer null.
 * Throws on a failure of the disk: a start whose models cannot be written does not happen.
 */
export function writeResidentModelsFile({ residentsDir, name, json, fs = nodeFs }) {
	const path = residentModelsPath(residentsDir, name);
	if (json === null) {
		fs.rmSync(path, { force: true });
		return null;
	}
	fs.mkdirSync(residentPaths(residentsDir, name).dir, { recursive: true, mode: 0o700 });
	const tmp = `${path}.${process.pid}.tmp`;
	fs.writeFileSync(tmp, `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600 });
	fs.renameSync(tmp, path);
	return path;
}

/**
 * The supervisor's model seam: `prepare(entry, { keys })`, asked at every start of a model-side resident, before its
 * reservation. Answers `{ keys, names, sessionModel, modelsFile }` (`modelsFile` the host path of the copy, null
 * without one) or `{ refused: reason }`. With `keys: false` (a keyless start after a spent hold) no key is resolved and
 * none is answered, while the admission and the copy are as for any start. `readOverlay` reads the overlay's
 * `models.json` at each call, so a rotated key and an edited overlay both reach the next container.
 */
export function makeResidentModelStart({ residentsDir, readOverlay = () => null, resolveSecrets, overlayProfiles = () => ({}), hostEnv = {}, authFromPi = false, agentDir, readFile, forwardEnv = [], endpoints = () => [], bound = async () => [], fs = nodeFs, log = () => {} }) {
	return {
		async prepare(entry, { keys: withKeys = true } = {}) {
			const read = overlayOnce(readOverlay);
			const admitted = residentModelAdmission(entry, { readOverlay: read });
			if (admitted.refused) return admitted;
			const overlay = read();
			// Issue #1218: the providers this host binds to a subscription, asked at each start (a binding can change).
			let boundNow = [];
			try {
				boundNow = withKeys ? ((await bound(entry)) ?? []) : [];
			} catch {
				return refused("auth-store-unavailable");
			}
			const resolved = withKeys ? await resolveResidentModelKeys({ entry, resolveSecrets, overlayProfiles: overlayProfiles() ?? {}, hostEnv, authFromPi, agentDir, readFile, forwardEnv, modelEndpoints: { endpoints: endpoints() ?? [], models: overlay }, bound: boundNow, log }) : { keys: {}, names: [] };
			if (resolved.refused) return resolved;
			let modelsFile;
			try {
				modelsFile = writeResidentModelsFile({ residentsDir, name: entry.name, json: residentModelsJson(entry, overlay), fs });
			} catch (error) {
				log("resident_models_unwritable", { resident: entry.name, code: typeof error?.code === "string" ? error.code : "error" });
				return refused("residents-dir-unwritable");
			}
			return { keys: resolved.keys, names: resolved.names, sessionModel: admitted.sessionModel, modelsFile };
		},
	};
}
