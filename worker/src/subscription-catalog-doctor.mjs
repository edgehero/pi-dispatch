/**
 * Doctor's lines for the models a ChatGPT sign-in does not offer (issue #1252, subscription-catalog.mjs), and since issue
 * #1397 a Google AI Ultra one.
 *
 * For each provider this host binds to a connection whose adapter has a catalog (a ChatGPT sign-in, its Codex catalog; a
 * Google AI Ultra sign-in, the plan's models),
 * every model named for that provider is judged, where the triggers file and the deployment name it, as each is used:
 *   - REFUSED, a failure: the deployment default and `PI_ALLOWED_MODELS`, a trigger's own model and allowed list, a
 *     resident's models, and a role's model when the role lists no candidates. A role's model joins the allowed list of
 *     every job in its scope (`resolveModelRoles`), and the check refuses a job whose allowed list holds a model its
 *     subscription does not offer, so such a role stops every job there, not only the ones that ask for it;
 *   - PASSED OVER, a warning: a role's candidate (the pickup takes the role's next one) and a random pool's candidate (the
 *     pool draws another of its candidates).
 * A model named both ways is a failure, every place named. One line per model, naming up to four places and counting the
 * rest, with the models the sign-in offers in its fix. A provider whose named models are all offered gets one ✓. Pure:
 * it reads only what it is handed.
 */
import { splitModelEntry } from "./model-ref.mjs";
import { SUBSCRIPTION_CATALOG_WORDS, SUBSCRIPTION_MODEL_NOT_OFFERED, adapterHasCatalog, offeredModelsText, subscriptionModelOffered } from "./subscription-catalog.mjs";

const CONNECTION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PLACES_NAMED = 4;

const refOf = (raw) => {
	const split = typeof raw === "string" ? splitModelEntry(raw) : null;
	return split === null || split.model.startsWith("role:") ? null : { provider: split.provider, id: split.model };
};
const placesText = (places) => (places.length <= PLACES_NAMED ? places.join(", ") : `${places.slice(0, PLACES_NAMED).join(", ")} and ${places.length - PLACES_NAMED} more`);
const list = (value) => (Array.isArray(value) ? value : []);

/**
 * `connections`: the connection service's status rows (`{ id, provider, adapter, active }`, `active` the one bound to its
 * provider); `runs`: doctor's model runs (`{ label, provider, model, models, modelSelection }`, as the triggers file says
 * them); `deployment`: `{ provider, model }`; `envList`: `PI_ALLOWED_MODELS` read (null for none); `modelRoles`: the
 * triggers file's `modelRoles` (scope to role to entry), `modelPools` its shared pools (scope to name to pool); `residents`: its residents block (name to entry, `models` a list
 * of refs or `{ ref }`).
 */
export function subscriptionCatalogChecks({ connections = [], runs = [], deployment = null, envList = null, modelRoles = {}, modelPools = {}, residents = {} } = {}) {
	const bound = new Map();
	for (const row of Array.isArray(connections) ? connections : []) {
		if (row?.active === true && typeof row.provider === "string" && adapterHasCatalog(row.adapter)) bound.set(row.provider, row);
	}
	if (bound.size === 0) return [];
	const found = new Map();
	const named = new Map([...bound.keys()].map((provider) => [provider, 0]));
	// `how`: "refused", "candidate" (a role's) or "pool" (a random pool's).
	const judge = (ref, place, how) => {
		const row = ref === null ? null : bound.get(ref.provider);
		if (!row) return;
		named.set(ref.provider, named.get(ref.provider) + 1);
		if (subscriptionModelOffered(row.adapter, ref.id) !== false) return;
		const key = `${ref.provider}/${ref.id}`;
		const entry = found.get(key) ?? { ref, row, how: new Set(), places: [] };
		entry.how.add(how);
		if (!entry.places.includes(place)) entry.places.push(place);
		found.set(key, entry);
	};
	const defaultProvider = typeof deployment?.provider === "string" ? deployment.provider : null;
	if (defaultProvider !== null && typeof deployment.model === "string") judge(refOf(`${defaultProvider}/${deployment.model}`), "the deployment default", "refused");
	for (const raw of list(envList)) judge(refOf(raw), "PI_ALLOWED_MODELS", "refused");
	for (const run of Array.isArray(runs) ? runs : []) {
		const label = String(run?.label ?? "a trigger");
		if (run?.modelSelection) {
			for (const raw of list(run.modelSelection.candidates)) judge(refOf(raw), `${label} (its random pool)`, "pool");
			continue;
		}
		const provider = typeof run?.provider === "string" ? run.provider : defaultProvider;
		if (typeof run?.model === "string" && provider !== null) judge(refOf(`${provider}/${run.model}`), label, "refused");
		for (const raw of list(run?.models)) judge(refOf(raw), label, "refused");
	}
	// Issue #1683: a shared pool is judged once, where it is written, and not again for each automation that names it.
	for (const [scope, pools] of Object.entries(modelPools ?? {})) {
		for (const [name, pool] of Object.entries(pools ?? {})) for (const raw of list(pool?.candidates)) judge(refOf(raw), `model pool ${name}${scope === "default" ? "" : ` (project ${scope})`}`, "pool");
	}
	for (const [scope, roles] of Object.entries(modelRoles ?? {})) {
		for (const [role, entry] of Object.entries(roles ?? {})) {
			const place = `model role ${role}${scope === "default" ? "" : ` (project ${scope})`}`;
			if (entry !== null && typeof entry === "object" && Array.isArray(entry.candidates)) {
				for (const raw of entry.candidates) judge(refOf(raw), place, "candidate");
				continue;
			}
			const refs = typeof entry === "string" ? [entry] : entry !== null && typeof entry === "object" ? [entry.model, ...list(entry.fallbackModels)] : [];
			for (const raw of refs) judge(refOf(raw), place, "refused");
		}
	}
	for (const [name, entry] of Object.entries(residents ?? {})) {
		for (const model of list(entry?.models)) judge(refOf(typeof model === "string" ? model : model?.ref), `resident ${name}`, "refused");
	}
	const checks = [];
	for (const [provider, row] of bound) {
		const id = typeof row.id === "string" && CONNECTION_ID_RE.test(row.id) ? row.id : "CONNECTION";
		// The sign-in's and its catalog's names (issue #1397: a Google AI Ultra sign-in reaches the plan's models).
		const words = SUBSCRIPTION_CATALOG_WORDS[row.adapter];
		const mine = [...found.values()].filter((entry) => entry.ref.provider === provider);
		if (mine.length === 0) {
			if (named.get(provider) > 0) checks.push({ ok: true, label: `every model named for ${provider} is one ${words.sign} connection ${id} offers (${words.catalog})` });
			continue;
		}
		const fix = `name a model the sign-in offers (${offeredModelsText(row.adapter)}), or bind ${provider} to an API key instead (docs/subscription-auth.md)`;
		for (const entry of mine) {
			const ref = `${entry.ref.provider}/${entry.ref.id}`;
			const refused = entry.how.has("refused");
			const what = refused
				? `every job whose model or allowed list holds it (a role's model joins the allowed list of each job in its scope), and every resident that names it, is refused ${SUBSCRIPTION_MODEL_NOT_OFFERED} before it starts`
				: entry.how.has("candidate")
					? "the pickup passes it over for the role's next candidate on this host"
					: "the random pool passes it over for another of its candidates";
			checks.push({ ok: false, ...(refused ? {} : { warn: true }), label: `${ref} is not offered by ${words.sign} connection ${id}, which this host binds ${provider} to (${words.catalog}): ${what} (named by ${placesText(entry.places)})`, fix });
		}
	}
	return checks;
}
