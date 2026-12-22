/**
 * Does this model exist (issue #502)? The worker's answer, asked among the free gates before any token mint,
 * clone or reservation, so a typo in a model id costs nothing instead of a paid container that exits 2.
 *
 * Two sources, the two pi itself reads at the 0.99.1 pin:
 *   - the builtin catalog, every provider's chat, image and classifier models (`getAllBuiltinModels`), so a
 *     classifier or image model on an allowed-model list is found too. `getPricedModel` (pricing.mjs) answers
 *     chat models only, which is why this module does not reuse it;
 *   - the overlay `models.json` (`readOverlayModels`, model-endpoints.mjs), whose `providers.<name>.models[].id`
 *     declares a custom model, under a custom provider or a builtin one (an Ollama model under `openai`).
 *
 * Imports only `@earendil-works/pi-ai/providers/all`, which pi-ai's package.json declares side-effect-free, and the
 * import-free model-ref.mjs. Never the root or `compat`: a lookup must not register providers as a side effect of being
 * asked a question.
 *
 * Matching is EXACT and case-sensitive on both the provider and the id, because that is how pi resolves a model;
 * an id differing only in case is a model pi would not find, and saying "known" would let the job spend a
 * container to learn that.
 *
 * What this cannot see, by design and named in REQ-MODEL-POLICY: a provider an extension registers
 * (`pi.registerProvider`) and a virtual model (`pi.registerVirtualModel`) exist only inside the job. A flow that
 * needs one declares the physical models it routes to in the overlay `models.json`, which this module reads.
 */

import { getAllBuiltinModels, getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { modelListProblem, modelOnList, splitModelEntry } from "./model-ref.mjs";
import { overlayModelType } from "./models-json.mjs";

let builtinIndex = null;

/**
 * Two `provider -> Set(id)` maps over the builtin catalog, built ONCE per process: `any` (chat, image and classifier
 * models, `getAllBuiltinModels`) and `chat` (`getBuiltinModels`). The catalog is generated data inside the pinned
 * package, so it cannot change while the worker runs; walking ~1,600 ids per job would be work with no answer it
 * could change. `Map`s of own entries, so `__proto__` or `constructor` is never a provider.
 */
function builtins() {
	if (builtinIndex !== null) return builtinIndex;
	const any = new Map();
	const chat = new Map();
	for (const provider of getBuiltinProviders()) {
		any.set(provider, new Set(getAllBuiltinModels(provider).map((m) => m?.id).filter((id) => typeof id === "string")));
		chat.set(provider, new Set(getBuiltinModels(provider).map((m) => m?.id).filter((id) => typeof id === "string")));
	}
	builtinIndex = { any, chat };
	return builtinIndex;
}

/**
 * Is `provider`/`id` a builtin model at the pin? `chatOnly` for a job's MAIN model (PR #536's review): the runner
 * resolves it with `modelRuntime.getModel`, which answers chat models only, so an image or classifier model as the
 * main model passes a catalog-wide check and then exits 2 in a paid container. A LIST entry may be any kind, since a
 * flow may call a classifier or an image model through the registry.
 */
export function isBuiltinModel(provider, id, { chatOnly = false } = {}) {
	if (typeof provider !== "string" || typeof id !== "string") return false;
	return builtins()[chatOnly ? "chat" : "any"].get(provider)?.has(id) === true;
}

/**
 * The builtin catalog's model object for `provider`/`id` (chat, image or classifier), or null (issue #503 part 7). The
 * zero-rated check (`zeroRatedVerdict`, model-endpoints.mjs) reads its `cost` and `type` for a model the overlay does
 * not redefine; that module never imports pi, so this is handed to it. Own entries only, exact match, like the rest.
 */
export function builtinModel(provider, id) {
	if (typeof provider !== "string" || typeof id !== "string") return null;
	if (!getBuiltinProviders().includes(provider)) return null;
	return getAllBuiltinModels(provider).find((m) => m?.id === id) ?? null;
}

/**
 * The builtin catalog's CLASSIFIER `provider`/`id`, or null. Not `builtinModel`: an id can name a chat model and a
 * decision model of one provider (`openai/gpt-6-luna` is both since pi 1.1.0), and `builtinModel` answers whichever the
 * catalog lists first, the chat one there, so a decision model looked up by it was refused as "not a classifier". The
 * runner looks a decision model up by its type (`getModelsOfType("classifier", provider)`), and this answers the same.
 */
export function builtinClassifier(provider, id) {
	if (typeof provider !== "string" || typeof id !== "string") return null;
	if (!getBuiltinProviders().includes(provider)) return null;
	return getAllBuiltinModels(provider).find((m) => m?.type === "classifier" && m.id === id) ?? null;
}

/** Every decision model of the builtin catalog, `provider/id`, for a form that offers them (issue #1242). */
export function builtinClassifierRefs() {
	return getBuiltinProviders().flatMap((provider) => getAllBuiltinModels(provider).filter((m) => m?.type === "classifier").map((m) => `${provider}/${m.id}`));
}

/**
 * The builtin catalog's CHAT models of `provider` (the ones pi applies an overlay's provider `compat` and `modelOverrides`
 * to), or [] for a provider the catalog does not know (issue #571: doctor's no-usage check reads their api, compat and
 * cost). Copies of the list, never the catalog's own array.
 */
export function builtinChatModels(provider) {
	if (typeof provider !== "string" || !getBuiltinProviders().includes(provider)) return [];
	return [...getBuiltinModels(provider)];
}

let providerHostRules = null;

/**
 * Whether `host` (a lower-case DNS name) is where a builtin provider's models are served at the pin (issue #1136): the
 * host of any builtin model's `baseUrl`, chat, image or classifier. A writer-side resident holds a forge credential and
 * no model key, so its entry may not name such a host in its egress (`INT-RESIDENTS-BLOCK`): a writer that could reach a
 * provider would be the one container holding both halves the either/or rule keeps apart. A templated host
 * (`{location}-aiplatform.googleapis.com`) matches any label in place of its template. A provider whose models carry no
 * `baseUrl` at the pin (Azure's, which the operator configures) has no host here. Built once per process, like the index above.
 */
export function isBuiltinProviderHost(host) {
	if (typeof host !== "string" || host === "") return false;
	if (providerHostRules === null) {
		const exact = new Set();
		const templated = [];
		for (const provider of getBuiltinProviders()) {
			for (const model of getAllBuiltinModels(provider)) {
				let name;
				try {
					name = new URL(model?.baseUrl).hostname.toLowerCase();
				} catch {
					continue;
				}
				if (!name.includes("{")) exact.add(name);
				else templated.push(new RegExp(`^${name.split(/\{[^}]*\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[a-z0-9-]+")}$`));
			}
		}
		providerHostRules = { exact, templated };
	}
	const name = host.toLowerCase();
	return providerHostRules.exact.has(name) || providerHostRules.templated.some((rule) => rule.test(name));
}

/**
 * Does the overlay `models.json` (already parsed, or null) declare `provider`/`id`, and would pi compose it? Own keys only.
 * `type` ("chat", "image" or "classifier") asks for a model of that type: since pi 1.11.0 a models entry is one of the
 * three (`type`, absent for chat), and a chat model's lookup (`getModel`) never answers an image or decision model of the
 * same id. Without `type`, an entry of any type answers.
 */
export function isOverlayModel(overlay, provider, id, { type } = {}) {
	return overlayDeclares(overlay, provider, id, type) && overlayProviderProblem(overlay.providers[provider], provider) === null;
}

/** Does the overlay's entry for `provider` list `id` (of `type`, when given), whether or not pi would compose it? */
function overlayDeclares(overlay, provider, id, type) {
	const providers = overlay?.providers;
	if (providers === null || typeof providers !== "object" || Array.isArray(providers)) return false;
	if (!Object.hasOwn(providers, provider)) return false;
	const models = providers[provider]?.models;
	return Array.isArray(models) && models.some((m) => m !== null && typeof m === "object" && m.id === id && (type === undefined || overlayModelType(m) === type));
}

/**
 * pi-ai's built-in api implementations by model type at the pin: the chat apis compat.js registers (`BUILTIN_APIS`), and
 * the image and decision apis its `providers/images` and `providers/classifiers` register-builtins.js register. pi 1.11.0's
 * composer refuses a models entry whose api is a built-in api of ANOTHER type and not of its own (`checkApiType`: a chat
 * entry on `typesafe-system-one` "is a classifier API"), and pi then drops the whole provider entry. Copied, because a
 * lookup must not import compat (it registers providers); worker/test/models-json.test.mjs holds it to pi-ai's registries.
 * An api no registry knows is no one's, and is not refused here, as pi does not refuse it either.
 */
export const PI_BUILTIN_APIS = Object.freeze({
	chat: Object.freeze(["anthropic-messages", "openai-completions", "openai-responses", "openai-codex-responses", "azure-openai-responses", "google-generative-ai", "google-vertex", "google-interactions", "mistral-conversations", "bedrock-converse-stream", "pi-messages"]),
	image: Object.freeze(["openrouter-chat-images", "openrouter-images", "pi-image"]),
	classifier: Object.freeze(["typesafe-system-one", "cloudflare-workers-ai-system-one", "llama-cpp-classify", "openai-decisions", "pi-decision"]),
});

/** pi's `checkApiType` for an overlay entry (no extension implements anything there): is `api` another type's alone? */
function apiOfAnotherType(api, type) {
	if (PI_BUILTIN_APIS[type]?.includes(api)) return false;
	return Object.entries(PI_BUILTIN_APIS).some(([other, apis]) => other !== type && apis.includes(api));
}

/**
 * Would pi COMPOSE this overlay provider (PR #536's review)? A file that passes pi's schema can still lose a provider
 * at the next step: the pinned pi's `applyModelsJson` and `modelFromJson` (`pi-coding-agent/dist/core/provider-composer.js`)
 * throw for `oauth` with no `baseUrl`, and per model no resolvable `api` or `baseUrl`, an api that is a built-in api of
 * another model type (pi 1.11.0's `checkApiType`, `PI_BUILTIN_APIS`), or a `contextWindow` or `maxTokens` at or below
 * zero. pi then keeps the provider's BUILTIN models (`ModelRuntime.composeProvider` falls back to the base) and drops every
 * model the overlay added, so such a model does not exist in the job. Mirrored here, the defaults search included, by the
 * entry's type (pi 1.11.0: chat, image or classifier, `type` absent for chat). A CHAT entry's missing `api` or `baseUrl`
 * comes from its own, else the provider's, else a chat model already in the provider's list (the same id, else the same
 * api, else an `openai-completions` one, else the first). An IMAGE or DECISION entry takes neither the provider's `api`
 * (which describes its chat models) nor another model's: its `api` is its own, else that of the model of its type and id
 * it replaces, and its `baseUrl` its own, else the provider's, else that model's. The list starts as the provider's builtin
 * models of every type and grows with each overlay entry in order, an entry replacing the model of its type and id. A null
 * return is "composes"; a string names the first rule broken. Held to pi by the differential test in
 * `models-json.test.mjs`, which asks pi's own `ModelRuntime` for every model in its corpus.
 */
export function overlayProviderProblem(config, providerId) {
	if (config === null || typeof config !== "object" || Array.isArray(config)) return null;
	if (config.oauth && !config.baseUrl) return "oauth-without-baseUrl";
	// NOT mirrored: pi's "must specify baseUrl, headers, compat, modelOverrides or models" throw. An entry that sets none
	// of those carries nothing pi could drop (no model, no endpoint, no header), so the provider pi falls back to is the
	// one the entry describes, and refusing its builtin models would be a false refusal. Mirroring it changed no verdict
	// while only overlay models counted (PR #536's review, round 3, mutant H6), and would now refuse wrongly.
	// With `oauth` set, pi's defaults search sees no base models at the pin (measured: a `radius` entry with `oauth` and
	// no `api` loses its custom models to "no api specified" though radius has builtin chat models). Mirrored. Radius
	// itself, pi's OAuth gateway, is otherwise not modelled: its models need an OAuth login, which a job never has.
	const builtin = !config.oauth && getBuiltinProviders().includes(providerId) ? getAllBuiltinModels(providerId) : [];
	// pi keeps a builtin model's own baseUrl under `oauth: "radius"`; that branch is not mirrored, because with `oauth`
	// set the list above is empty (mutant H5 found it dead).
	const models = builtin.map((m) => ({ type: m.type ?? "chat", id: m.id, api: m.api, baseUrl: config.baseUrl ?? m.baseUrl }));
	for (const def of config.models ?? []) {
		const type = overlayModelType(def);
		let api;
		let baseUrl;
		if (type === "chat") {
			// Kept for fidelity to pi's defaults search, though at the pin it cannot change a verdict (mutant H8): every
			// builtin chat model has an api and a baseUrl, so whichever default is found supplies both, and only WHICH
			// default is found depends on `wantApi`. It decides once pi gains a builtin model lacking one of them.
			const chat = models.filter((m) => m.type === "chat");
			const wantApi = def.api ?? config.api;
			const defaults = chat.find((m) => m.id === def.id) ?? (wantApi ? chat.find((m) => m.api === wantApi) : undefined) ?? chat.find((m) => m.api === "openai-completions") ?? chat[0];
			api = def.api ?? config.api ?? defaults?.api;
			if (!api) return "no-api";
			if (apiOfAnotherType(api, type)) return "api-type";
			baseUrl = def.baseUrl ?? config.baseUrl ?? defaults?.baseUrl;
			if (!baseUrl) return "no-baseUrl";
			// pi 1.2.0's schema refuses both first (a token count must be above zero), so a file reaching here holds none; kept
			// because provider-composer.js still checks them, and the mirror follows that file, not the schema in front of it.
			if (def.contextWindow !== undefined && def.contextWindow <= 0) return "contextWindow";
			if (def.maxTokens !== undefined && def.maxTokens <= 0) return "maxTokens";
		} else {
			const replaced = models.find((m) => m.type === type && m.id === def.id);
			api = def.api ?? replaced?.api;
			if (!api) return "no-api";
			if (apiOfAnotherType(api, type)) return "api-type";
			baseUrl = def.baseUrl ?? config.baseUrl ?? replaced?.baseUrl;
			if (!baseUrl) return "no-baseUrl";
		}
		const composed = { type, id: def.id, api, baseUrl };
		const at = models.findIndex((m) => m.type === type && m.id === def.id);
		if (at >= 0) models[at] = composed;
		else models.push(composed);
	}
	return null;
}

/**
 * Is this model in the catalog or the overlay? `overlay` is the parsed overlay `models.json` or null. (The job gate,
 * `checkModelsKnown`, also refuses a builtin model whose provider entry pi would not compose.)
 */
export function knownModel({ provider, id, overlay = null, chatOnly = false }) {
	return isBuiltinModel(provider, id, { chatOnly }) || isOverlayModel(overlay, provider, id, chatOnly ? { type: "chat" } : {});
}

/**
 * The errnos a read of the overlay `models.json` may fail with and then succeed a moment later (issue #552): a disk or
 * network filesystem error (EIO), a busy resource (EAGAIN), and the process or system out of file handles (EMFILE,
 * ENFILE). An ALLOW-LIST, the other way round from `transient.mjs`: here the harmful direction is the false
 * transient. An errno `readOverlayModels` does not read as absence and this list does not name is a file the operator
 * wrote that pi in the job loads none of (the existence check in image/runner/run-job.mjs, or pi's own
 * read, fails), and a builtin provider the file routes would then go to its public endpoint. So the model gate
 * refuses every job on it.
 */
export const OVERLAY_TRANSIENT_READ_CODES = new Set(["EIO", "EAGAIN", "EMFILE", "ENFILE"]);

/** True when a failed read of the overlay `models.json` with this errno may succeed if asked again. */
export function isTransientOverlayRead(code) {
	return OVERLAY_TRANSIENT_READ_CODES.has(code);
}

/**
 * The gate's question for one job (issue #502): are its main model and every model on its list known? `refs` is
 * `[{ provider, id, main? }]`, main first. `readOverlay` is called AT MOST ONCE per job.
 *
 * A BUILTIN model is judged by the overlay too (PR #536's review, round 3): when its provider has an overlay entry pi
 * would not compose (`overlayProviderProblem`), pi drops that WHOLE entry, its `baseUrl`, `headers`, `apiKey` and
 * `compat` included, and the builtin model then runs against the provider's public endpoint while the operator's
 * file reads as though it routed it. Refused as `overlay-provider-invalid`.
 *
 * A file pi drops WHOLE refuses EVERY job (issue #539, PR #546's review, the simpler rule after its third round). pi
 * drops an overlay that exists and fails to load for any reason (a schema error under one provider, a block comment,
 * a truncated write, a UTF-16 save, an empty file, a directory: all measured against pi 0.99.1's `ModelConfig.load`),
 * and every provider entry goes with it, so `openai: { baseUrl: <proxy> }` stops applying and `openai/gpt-4o` runs
 * against `api.openai.com`. Which providers the broken file meant to route cannot be read from a file that does not
 * load, and three rounds of reading it anyway kept finding cases, so the gate does not try: every main and listed
 * ref, builtin or overlay, is refused (`overlay-unparseable`, or `overlay-is-a-directory`) until the operator fixes
 * the file. Louder than needed for a job whose provider the file never mentions, and safe in direction. An absent
 * file is no overlay, as for pi.
 *
 * A file the worker cannot READ is judged by its errno (issue #552). The job reads it through the same read-only
 * mount, as the worker's own uid on native Linux, and pi in the job loads none of the file (the runner's existence
 * check in image/runner/run-job.mjs, or pi's own read, fails). `readOverlayModels` reads what the job reads as no
 * file as absence (ENOENT, and ELOOP, ENOTDIR or ENAMETOOLONG on the folder's path: no content is lost). Any other errno (EACCES or
 * EPERM on the file or its folder, and any errno nobody listed) is a file the operator wrote and the job loses, so
 * every job is refused (`overlay-unreadable`) until the worker's user can read it. Only the errnos
 * `isTransientOverlayRead` names are retried, and then for EVERY job, builtin ones included: whether the file routes
 * the job's provider cannot be known without reading it. A retried job gets the queue's second attempt, then fails.
 *
 * A `models.json` that is a link of any kind, dangling included (PR #553's review), refuses every job (`overlay-link`):
 * the job's read-only mount does not resolve a link the way the host does, so the host may read the routing while the
 * job runs with no overlay. The file itself is read; the overlay folder may be a link. A `models.json` that is a named
 * pipe, a socket or a device (issue #556) refuses every job too (`overlay-not-a-file`), never opened: a FIFO with no
 * writer would block the read on every pickup.
 *
 * Returns one of:
 *   - `{ ok: true }`;
 *   - `{ unknown: { provider, id }, why }`: the first unknown ref. `why` is `"not-in-catalog"`,
 *     `"overlay-unparseable"` for every ref when pi would not load the overlay, `"overlay-is-a-directory"` for every
 *     ref when it is a directory (pi fails the same way), `"overlay-unreadable"` for every ref when it cannot be read
 *     for a reason no retry changes, `"overlay-link"` for every ref when `models.json` is a link, `"overlay-not-a-file"` for every ref when it is a named pipe,
 *     socket or device (issue #556), or `"overlay-provider-invalid"` when the ref's provider has an overlay entry pi
 *     would not compose, so the operator learns the file is the problem rather than the id;
 *   - `{ fallbackUnlisted: { provider, id }, why: "fallback-unlisted" }`: the job has a list, every ref is known, and
 *     a listed model declares a server-side fallback (`declaredFallbacks`) that is not on the list under its provider;
 *   - `{ unavailable: code }`: the overlay could not be READ for a transient reason (`isTransientOverlayRead`). The
 *     caller retries rather than refusing, because a refusal is permanent and public and the next attempt may read
 *     the file.
 */
export function checkModelsKnown(refs, { readOverlay = () => null } = {}) {
	let overlay = null;
	let overlayRead = false;
	let unavailable = null; // the errno of a transient read, else null
	let unparseable = null; // the `why` when the overlay could not be used, else null
	const load = () => {
		if (overlayRead) return;
		overlayRead = true;
		try {
			overlay = readOverlay();
		} catch (err) {
			// A configError (pi would not load the text, or `models.json` is a link) is the file itself, which no
			// retry changes. An errno is judged by what the job then loads (issue #552): EISDIR is named as a directory
			// (PR #536's review), the few errnos a moment can clear are retried, and every other one, EACCES and any
			// errno nobody listed, is a file the job loads none of, so every job is refused. Fail closed: an unknown
			// errno never lets a job run.
			if (err?.overlayLink === true) unparseable = "overlay-link";
			else if (err?.overlayNotAFile === true) unparseable = "overlay-not-a-file";
			else if (err?.code === "EISDIR") unparseable = "overlay-is-a-directory";
			else if (isTransientOverlayRead(err?.code)) unavailable = err.code;
			else if (typeof err?.code === "string") unparseable = "overlay-unreadable";
			else if (err?.piDispatchConfig !== true) throw err; // a defect, not a state: never a permanent refusal
			else unparseable = "overlay-unparseable";
			overlay = null;
		}
	};
	for (const ref of refs) {
		load();
		// pi drops the whole file, every provider entry with it: no job runs until it is fixed (see above).
		if (unparseable !== null) return { unknown: { provider: ref.provider, id: ref.id }, why: unparseable };
		// A transient read retries every job (issue #552): the file may route this ref's provider, builtin or not.
		if (unavailable !== null) return { unavailable };
		// The provider's overlay entry, when the file was read and has one: pi drops all of it if it cannot compose it.
		const providers = overlay?.providers;
		const entry = providers !== null && typeof providers === "object" && Object.hasOwn(providers, ref.provider) ? providers[ref.provider] : undefined;
		if (entry !== undefined && overlayProviderProblem(entry, ref.provider) !== null) return { unknown: { provider: ref.provider, id: ref.id }, why: "overlay-provider-invalid" };
		// `main: true` marks the job's main model, which must be a CHAT model (see `isBuiltinModel`), whether the catalog or
		// the overlay defines it: since pi 1.11.0 a models.json entry may be an image or decision model (`type`), which the
		// runner's `getModel` never answers, so as a main model it is refused here as a catalog one is. A LIST entry may
		// be of any type, as a catalog one may: a flow calls a decision or image model through the registry.
		if (isBuiltinModel(ref.provider, ref.id, { chatOnly: ref.main === true })) continue;
		if (!isOverlayModel(overlay, ref.provider, ref.id, ref.main === true ? { type: "chat" } : {})) return { unknown: { provider: ref.provider, id: ref.id }, why: "not-in-catalog" };
	}
	// A job WITH a list (any ref beyond the main one): every listed model's server-side fallbacks must be listed too.
	const listed = refs.filter((ref) => ref.main !== true);
	if (listed.length > 0) {
		const allowed = new Set(listed.map((ref) => `${ref.provider}\u0000${ref.id}`));
		for (const ref of listed) {
			for (const fallback of declaredFallbacks(ref.provider, ref.id, overlay)) {
				if (!allowed.has(`${ref.provider}\u0000${fallback}`)) return { fallbackUnlisted: { provider: ref.provider, id: ref.id }, why: "fallback-unlisted" };
			}
		}
	}
	return { ok: true };
}

/**
 * The pickup's free model gates on the job's models (issue #502), in the processor's order, ONE function for the processor
 * (runJob, before the credential gate) and the console's model role edit preview (issue #1150), which asks them about
 * each job in line on the job the model role step resolved under the role map as it stands and as proposed: a role edit
 * moves the role-expanded allowed-model list they read, so the jobs the preview names are the ones the worker refuses, by
 * the reason and why it records. `job` is the effective job the processor is handed; `checkModelsKnown(refs)` the
 * caller's (`checkModelsKnown` above, over the overlay it reads). The gates, first answer wins:
 *   - a list that is PRESENT but not a valid list: `model-unknown`, why `list-malformed`, and the catalog is not asked;
 *   - the catalog asked about the main model, then every listed one: `{ unavailable }` where it could not read the overlay
 *     just now (the processor retries), `model-unknown` with its `why` where one is unknown;
 *   - the main model not on the list (`modelOnList`): `model-not-allowed`, no why;
 *   - a listed model whose declared fallbacks the list does not name: `model-not-allowed`, why `fallback-unlisted`.
 * Answers `{ pass: true }`, `{ refused, why, known? }` or `{ unavailable }`. `known` is the catalog's answer where the
 * catalog refused (the processor logs the model it names), absent where the job's own list did. A catalog that throws
 * throws here, as it did in the processor.
 */
export async function pickupModelGates(job, { checkModelsKnown: check }) {
	if (job.models !== undefined && job.models !== null && modelListProblem(job.models) !== null) return { refused: "model-unknown", why: "list-malformed" };
	const refs = [{ provider: job.provider, id: job.model, main: true }];
	for (const entry of Array.isArray(job.models) ? job.models : []) {
		const ref = splitModelEntry(entry);
		refs.push({ provider: ref.provider, id: ref.model });
	}
	const known = await check(refs);
	if (known?.unavailable) return { unavailable: known.unavailable };
	if (known?.unknown) return { refused: "model-unknown", why: typeof known.why === "string" ? known.why : null, known };
	if (Array.isArray(job.models) && !modelOnList(job.models, job.provider, job.model)) return { refused: "model-not-allowed", why: null };
	if (known?.fallbackUnlisted) return { refused: "model-not-allowed", why: "fallback-unlisted", known };
	return { pass: true };
}

/**
 * The server-side fallback ids a model declares (`compat.allowedFallbackModels`), as pi 0.99.1 composes them
 * (provider-composer.js): the builtin model's own compat, then the overlay provider entry's `compat`, then an
 * overlay model definition's (which replaces the builtin model of that id, with the provider's compat beneath it),
 * then `modelOverrides[id].compat`; each later layer that sets the key replaces it (`mergeCompat` is shallow for it).
 *
 * Why the worker asks (issue #502, PR #538's review): pi sends these ids with EVERY call on the model
 * (anthropic-messages `params.fallbacks`) and the provider may answer with any of them, so the runner's model guard
 * refuses a listed model whose fallbacks are not listed under its provider. In pi's builtin catalog exactly one model
 * declares any, anthropic/claude-fable-5 (claude-opus-4-8 and claude-opus-5). A list naming it alone would pass every
 * free gate and then have every call refused inside a paid container; refused here instead, before any spend. Read
 * for every api, which is stricter than the runner: only anthropic-messages sends fallbacks, and the runner judges them
 * there only. Accepted (PR #538's review, round 3): a list is the operator saying which models may be named, and the
 * refusal says only that the model declares fallbacks not on the list, which is true on every api.
 */
export function declaredFallbacks(provider, id, overlay = null) {
	const fallbackIds = (compat) => (Array.isArray(compat?.allowedFallbackModels) ? compat.allowedFallbackModels.map((entry) => entry?.model) : undefined);
	const has = (compat) => compat !== null && typeof compat === "object" && Object.hasOwn(compat, "allowedFallbackModels");
	let found;
	if (getBuiltinProviders().includes(provider)) {
		const model = getAllBuiltinModels(provider).find((m) => m?.id === id);
		if (model) found = fallbackIds(model.compat);
	}
	const providers = overlay?.providers;
	const entry = providers !== null && typeof providers === "object" && !Array.isArray(providers) && Object.hasOwn(providers, provider) ? providers[provider] : null;
	if (entry !== null && typeof entry === "object") {
		if (has(entry.compat)) found = fallbackIds(entry.compat);
		// A chat definition alone (pi 1.11.0: an image or decision entry of the same id is another model, and sends none), the
		// last of its id, which replaces the ones before it.
		const definition = Array.isArray(entry.models) ? entry.models.findLast((m) => m !== null && typeof m === "object" && m.id === id && overlayModelType(m) === "chat") : undefined;
		if (definition !== undefined) found = has(definition.compat) ? fallbackIds(definition.compat) : has(entry.compat) ? fallbackIds(entry.compat) : undefined;
		const override = entry.modelOverrides !== null && typeof entry.modelOverrides === "object" && Object.hasOwn(entry.modelOverrides, id) ? entry.modelOverrides[id] : null;
		if (has(override?.compat)) found = fallbackIds(override.compat);
	}
	return found ?? [];
}

/**
 * The runner's own input overhead (`BOUND_OVERHEAD_TOKENS`, image/runner/src/usage-meter.mjs), which its bound adds to
 * every call. Copied, because the worker package does not ship the runner; `fleet-dollars.test.mjs` holds the two equal.
 */
export const FIRST_CALL_OVERHEAD_TOKENS = 8192;
/**
 * The least a job's FIRST call carries before its task, in bytes: at the pin, pi's default system prompt, which names pi's install
 * path, and the schemas of its four default tools serialise to about 5 KB, and a short task's first request is 10,667 bytes. 4,096
 * is below both, so the bound below stays a lower bound for a job that adds nothing. `worker/test/first-call-bytes.pinned.test.mjs`
 * computes that against the pinned pi, and holds the order.
 */
export const FIRST_CALL_MIN_CONTEXT_BYTES = 4096;
/**
 * 10,667 bytes, a short task's first request. A cap at the floor above admits a request nobody sends: the same default prompt
 * and tools alone come to about 5 KB, and a one-line task adds little. So this, not the floor, is the least a person can be told to set. A repository's context files, which go in the system prompt before any task
 * does, and a longer task, need more still.
 */
export const FIRST_CALL_SHORT_TASK_BYTES = 10_667;

/**
 * A LOWER BOUND, in integer micro-dollars, on what the runner's cost guard (`callCostBound`) reserves for a job's
 * first call on `model`, or null when this cannot say. The guard refuses a call when its bound would pass the cap, so
 * a per-job cap below this number can never admit a call on the model: with the main model, the job makes no call at
 * all (the default model's first call has been bounded at $1.03 under a $1 cap).
 *
 * The guard's bound is (request bytes + 8,192) x the dearest input rate + the output limit x the dearest output rate,
 * times a service-tier multiplier, over the model's table, its tiers and its fallbacks. This takes the parts of that
 * which cannot be smaller: the model's own table (not its tiers or fallbacks, which only raise the bound), the output
 * limit `model.maxTokens` (pi sends none of its own, so the guard uses the model's), an input of the overhead plus
 * `FIRST_CALL_MIN_CONTEXT_BYTES`, and the runner's own service-tier multiplier (`serviceTierMultiplier`). The input
 * rate is the guard's: the highest of input, cache read and cache write (not the 1h write, which needs long
 * retention). The output rate is the guard's too: the higher of output and pi 1.7.0's `imageOutput`, which pi prices
 * image tokens at, and every output token when the provider reports no split (issue #1119). Null for a table or limit
 * it cannot read, an `imageOutput` that is present and not a finite number of 0 or more included (the guard cannot
 * bound it either).
 */
export function firstCallFloorMicros(model) {
	return firstCallBoundMicros(model, FIRST_CALL_MIN_CONTEXT_BYTES);
}

/**
 * The bound `firstCallFloorMicros` describes, for a request of `contextBytes` serialised, or null when this cannot say. At
 * `FIRST_CALL_SHORT_TASK_BYTES` it is what a short task's first call needs from the guard. Held equal to the runner's own bound
 * at that size, for every builtin chat model, by `fleet-dollars.test.mjs`.
 */
export function firstCallBoundMicros(model, contextBytes) {
	const cost = model?.cost;
	const usable = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
	if (!cost || !["input", "output", "cacheRead", "cacheWrite"].every((field) => usable(cost[field]))) return null;
	if (cost.imageOutput !== undefined && !usable(cost.imageOutput)) return null;
	const maxTokens = model.maxTokens;
	if (!(typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0)) return null;
	const inputRate = Math.max(cost.input, cost.cacheRead, cost.cacheWrite);
	const outputRate = Math.max(cost.output, cost.imageOutput ?? 0);
	return Math.ceil(((FIRST_CALL_OVERHEAD_TOKENS + contextBytes) * inputRate + maxTokens * outputRate) * serviceTierMultiplier(model));
}

/**
 * The runner's service-tier multiplier (`callCostBound` step 7, image/runner/src/usage-meter.mjs), copied like the
 * overhead above: pi multiplies a settled cost by the tier the RESPONSE reports on these two apis, which can be the
 * account's default rather than the request's, so the runner always bounds at the dearest tier. Leaving it out
 * (PR #551's review) let doctor stay silent on a cap the runner refuses every call under: openai/gpt-5.5 under $5.
 * `fleet-dollars.test.mjs` derives the runner's multiplier from its own bound for every priced api and holds this
 * equal to it.
 */
export function serviceTierMultiplier(model) {
	if (model?.api !== "openai-responses" && model?.api !== "openai-codex-responses") return 1;
	return model.id === "gpt-5.5" ? 2.5 : 2;
}

/**
 * A model pool check's one call (issue #1108, model-pool-check-runtime.mjs): its output cap and the most its request
 * serialises to. The runner sends `MODEL_POOL_CHECK_MAX_TOKENS` as the call's `maxTokens`, so its bound holds that instead
 * of the model's whole output limit, where the api sends it.
 */
export const MODEL_POOL_CHECK_MAX_TOKENS = 16;
/** At least the bytes of the check's context and of the request it is shaped into: a fixed one-line prompt, under 1 KB. */
export const MODEL_POOL_CHECK_CONTEXT_BYTES = 2048;
/**
 * The apis whose request does not carry a caller's `maxTokens` (the runner's `MAX_TOKENS_UNSENT_APIS`, copied as the
 * overhead above is, and held equal by `model-pool-checks.test.mjs`): there the bound holds the model's own limit.
 */
export const MAX_TOKENS_UNSENT_APIS = Object.freeze(["openai-codex-responses", "cloudflare-workers-ai-system-one", "openai-decisions", "typesafe-system-one"]);

/**
 * The most the runner's cost guard (`callCostBound`) can bound a model pool check's call at, in integer micro-dollars,
 * or null where it cannot say (a table or limit it cannot read): an UPPER bound, so a cap of this amount always admits
 * the call. The guard's rule for one `stream` call: (request bytes + 8,192) x the dearest input rate over the model's
 * table, its fallbacks' and its tiers', plus the output cap x the dearest output rate, times the service-tier
 * multiplier. The output cap is the check's 16 where the request carries it, else the model's whole limit: an api in
 * `MAX_TOKENS_UNSENT_APIS`, `openai-responses` with `supportsMaxOutputTokens: false` or on OpenAI's own address (a
 * ChatGPT sign-in drops the field, and the guard cannot know the key), and `openai-completions` without
 * `maxTokensField: "max_tokens"` (an operator's own server only bounds by that field; a catalog host does either way).
 * Every rate 0 is 0.
 */
export function checkCallBoundMicros(model) {
	const usable = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
	const fields = ["input", "output", "cacheRead", "cacheWrite"];
	const fallbacks = Array.isArray(model?.compat?.allowedFallbackModels) ? model.compat.allowedFallbackModels.map((f) => f?.cost) : [];
	const bases = [model?.cost, ...fallbacks];
	for (const table of bases) {
		if (!table || !fields.every((f) => usable(table[f]))) return null;
		if (table.imageOutput !== undefined && !usable(table.imageOutput)) return null;
		for (const tier of Array.isArray(table.tiers) ? table.tiers : []) if (!tier || !fields.every((f) => usable(tier[f]))) return null;
	}
	const tables = bases.flatMap((table) => [table, ...(Array.isArray(table.tiers) ? table.tiers : [])]);
	if (tables.every((t) => fields.every((f) => t[f] === 0)) && bases.every((t) => (t.imageOutput ?? 0) === 0)) return 0;
	const modelMax = typeof model.maxTokens === "number" && Number.isFinite(model.maxTokens) && model.maxTokens > 0 ? model.maxTokens : null;
	// An overlay definition that names no api is judged as one that may not send the cap.
	const unsent = typeof model.api !== "string" || MAX_TOKENS_UNSENT_APIS.includes(model.api)
		|| (model.api === "openai-responses" && (model.compat?.supportsMaxOutputTokens === false || (model.provider === "openai" && model.baseUrl === "https://api.openai.com/v1")))
		|| (model.api === "openai-completions" && model.compat?.maxTokensField !== "max_tokens");
	const output = unsent ? modelMax : MODEL_POOL_CHECK_MAX_TOKENS;
	if (output === null) return null;
	const input = FIRST_CALL_OVERHEAD_TOKENS + MODEL_POOL_CHECK_CONTEXT_BYTES;
	let dearest = 0;
	for (const table of bases) {
		const image = table.imageOutput ?? 0;
		for (const rates of [table, ...(Array.isArray(table.tiers) ? table.tiers : [])]) dearest = Math.max(dearest, input * Math.max(rates.input, rates.cacheRead, rates.cacheWrite) + output * Math.max(rates.output, image));
	}
	return Math.ceil(dearest * serviceTierMultiplier(model));
}

/**
 * The model object the floor above is computed from: the builtin catalog's (`builtinModel`), or a
 * CUSTOM model the overlay `models.json` defines (its own `cost` and `maxTokens`). Null, so the model is not judged,
 * when the overlay redefines or overrides a builtin model: pi composes the two, and this does not copy that rule.
 */
export function boundModelOf({ provider, id }, { builtinModel, overlay = null }) {
	const providers = overlay?.providers;
	const entry = providers !== null && typeof providers === "object" && !Array.isArray(providers) && Object.hasOwn(providers, provider) ? providers[provider] : null;
	const builtin = builtinModel(provider, id);
	if (entry !== null && typeof entry === "object") {
		const overrides = entry.modelOverrides;
		if (overrides !== null && typeof overrides === "object" && Object.hasOwn(overrides, id)) return null;
		// The chat definition (pi 1.11.0: an image or decision entry of the same id is another model, not this one), the last of
		// its id, which replaces the ones before it.
		const definition = Array.isArray(entry.models) ? entry.models.findLast((m) => m !== null && typeof m === "object" && m.id === id && overlayModelType(m) === "chat") : undefined;
		if (definition !== undefined) return builtin ? null : definition;
	}
	return builtin;
}
