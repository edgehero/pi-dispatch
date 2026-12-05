/**
 * What the person holds, for setup and the fleet chat to suggest role candidates from (issue #1193): the console host's
 * provider inventory (`readProviderInventory`: a provider whose key is set is held as a key, one bound to a ChatGPT or
 * Claude sign-in as a subscription) and the overlay's local models (a provider whose `apiKey` is the keyless variable,
 * served by a server the person runs). Pure: it reads only what it is handed.
 *
 * The console's own host, not every worker's: setup runs on one machine, and a fleet whose hosts hold different keys
 * still gets each role resolved per host at the pickup (`resolveRoleCandidates`), whatever the suggestion said.
 */
import { KEYLESS_API_KEY } from "@edgehero/pi-dispatch/model-endpoints";
import { STARTER_ROLES, suggestRoleCandidates } from "@edgehero/pi-dispatch/role-suggestions";

/** The providers held, as `[{ provider, kind }]`: `subscription` for a managed one, `key` for one configured with a key. */
export function heldProvidersOf(inventory) {
  const held = [];
  for (const row of Array.isArray(inventory?.rows) ? inventory.rows : []) {
    if (typeof row?.provider !== "string") continue;
    if (row.status === "managed") held.push({ provider: row.provider, kind: "subscription" });
    else if (row.status === "configured" && row.present === true) held.push({ provider: row.provider, kind: "key" });
  }
  return [...new Map(held.map((h) => [h.provider, h])).values()];
}

/** The overlay's local models: `provider/model` for each model of a provider whose apiKey is the keyless variable. */
export function localModelsOf(overlay) {
  const providers = overlay?.providers;
  if (providers === null || typeof providers !== "object") return [];
  const out = [];
  for (const [provider, entry] of Object.entries(providers)) {
    if (entry?.apiKey !== KEYLESS_API_KEY || !Array.isArray(entry.models)) continue;
    for (const model of entry.models) if (typeof model?.id === "string" && model.id !== "") out.push(`${provider}/${model.id}`);
  }
  return out.slice(0, 16);
}

/**
 * What setup shows for "which models": what is held, and each starter role's suggested candidates in order, which the
 * person can change before the one Confirm. `{ held, local, roles: { strong, cheap, explorer } }`.
 */
export function heldModelsView({ inventory = null, overlay = null } = {}) {
  const held = heldProvidersOf(inventory);
  const local = localModelsOf(overlay);
  const roles = Object.fromEntries(Object.keys(STARTER_ROLES).map((role) => [role, suggestRoleCandidates(role, { held, local })]));
  return { held, local, roles };
}
