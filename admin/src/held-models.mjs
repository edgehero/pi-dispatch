/**
 * What the person holds, for setup and the fleet chat to suggest role candidates from (issue #1193): the console host's
 * provider inventory (`readProviderInventory`: a provider whose key is set is held as a key, one bound to a ChatGPT or
 * Claude sign-in as a subscription) and the overlay's local models (a provider whose `apiKey` is the keyless variable,
 * served by a server the person runs). Pure: it reads only what it is handed.
 *
 * The console's own host, not every worker's: setup runs on one machine, and a fleet whose hosts hold different keys
 * still gets each role resolved per host at the pickup (`resolveRoleCandidates`), whatever the suggestion said.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { KEYLESS_API_KEY } from "@edgehero/pi-dispatch/model-endpoints";
import { roleEntriesFor } from "@edgehero/pi-dispatch/model-roles";
import { readProviderInventory } from "./provider-inventory.mjs";
import { STARTER_ROLES, suggestRoleCandidates } from "@edgehero/pi-dispatch/role-suggestions";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { SUBSCRIPTION_CATALOG_PROVIDERS, SUBSCRIPTION_CATALOG_WORDS, SUBSCRIPTION_MODEL_NOT_OFFERED, offeredModels, offeredModelsText, subscriptionModelOffered } from "@edgehero/pi-dispatch/subscription-catalog";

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
 * Issue #1252: the adapter whose catalog limits a provider held as a subscription (a ChatGPT sign-in binds `openai`, and
 * no other adapter does), or null.
 */
export function catalogAdapterOf(provider) {
  return Object.entries(SUBSCRIPTION_CATALOG_PROVIDERS).find(([, bound]) => bound === provider)?.[0] ?? null;
}

/** Issue #1252: each held subscription provider with a catalog, and the `provider/model` refs its sign-in offers. */
export function offeredOf(held) {
  const out = {};
  for (const h of Array.isArray(held) ? held : []) {
    const adapter = h?.kind === "subscription" ? catalogAdapterOf(h.provider) : null;
    if (adapter !== null) out[h.provider] = (offeredModels(adapter) ?? []).map((id) => `${h.provider}/${id}`);
  }
  return out;
}

/**
 * Issue #1252: a preview's lines for the models a change names that this console's host binds to a ChatGPT sign-in, whose
 * Codex catalog does not offer them. Bindings are per host, so these are lines, never a refusal: a host that binds the
 * provider so refuses such a job or resident before it starts (`auth-model-not-offered`). `candidates` are a role's, which
 * the pickup passes over instead; `scopeWide` a role's own model, which joins the allowed list of every job in its scope,
 * so it stops each of them there, not only the ones that ask for the role.
 */
export function catalogNotes(refs, { held = [], candidates = [], scopeWide = [], resident = null } = {}) {
  const lines = [];
  const seen = new Set();
  for (const [raw, how] of [...(refs ?? []).map((r) => [r, "named"]), ...(scopeWide ?? []).map((r) => [r, "scope"]), ...(candidates ?? []).map((r) => [r, "candidate"])]) {
    const split = typeof raw === "string" ? splitModelEntry(raw) : null;
    if (split === null || seen.has(raw)) continue;
    seen.add(raw);
    const adapter = held.some((h) => h?.provider === split.provider && h.kind === "subscription") ? catalogAdapterOf(split.provider) : null;
    if (adapter === null || subscriptionModelOffered(adapter, split.model) !== false) continue;
    const what = how === "candidate" ? "a role passes it over for its next candidate" : how === "scope" ? `every job in this role's scope is refused (${SUBSCRIPTION_MODEL_NOT_OFFERED}), since a role's model joins each job's allowed list` : `a job or resident naming it is refused (${SUBSCRIPTION_MODEL_NOT_OFFERED})`;
    // The sign-in's and its catalog's names are the adapter's (issue #1397: a Google AI Ultra sign-in, the plan's models).
    const words = SUBSCRIPTION_CATALOG_WORDS[adapter];
    // Issue #1359 (the WorkResidentEditCalm card): an always-on automation's preview names it, the refusal its start would give, and that
    // its Confirm still works, since the machine it runs on may hold a key for the model in place of a sign-in.
    if (resident !== null && how === "named") lines.push(`${resident} would be refused as ${SUBSCRIPTION_MODEL_NOT_OFFERED} on this console's host: ${raw} is not offered by the ${words.sign} sign-in ${split.provider} is bound to there (${words.catalog}). It offers ${offeredModelsText(adapter)}. The preview says this, and Confirm still works: another machine may use a key for it.`);
    else lines.push(`${raw} is not offered by the ${words.sign} sign-in ${split.provider} is bound to on this console's host (${words.catalog}): there, ${what}. It offers ${offeredModelsText(adapter)}.`);
  }
  return lines;
}

/**
 * Issue #1359: the models among `refs` that no sign-in's catalog offers, for the refusal a start gave (`auth-model-not-offered`) to
 * name: a provider that some sign-in binds (`catalogAdapterOf`) and a model its catalog does not list. Which machine binds it is the
 * refusal's to know; that this is the model it was about is the catalog's.
 */
export function notOfferedRefs(refs) {
  return (Array.isArray(refs) ? refs : []).filter((raw) => {
    const split = typeof raw === "string" ? splitModelEntry(raw) : null;
    const adapter = split === null ? null : catalogAdapterOf(split.provider);
    return adapter !== null && subscriptionModelOffered(adapter, split.model) === false;
  });
}

/** Issue #1252: what this console's host holds, for `catalogNotes`; nothing when its inventory cannot be read. */
export function heldForNotes({ deploymentDir, env = {}, fs = nodeFs, readInventory = readProviderInventory } = {}) {
  try {
    return heldProvidersOf(readInventory({ deploymentDir, env, fs }));
  } catch {
    return [];
  }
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

/**
 * Issue #1193: what the fleet chat's `dispatch_models` reads: the console host's inventory, the overlay's local models,
 * each role's suggestions, and the default scope's roles mapped now (their models, never a key). Never throws: a read
 * that fails is said.
 */
export function readHeldModels({ deploymentDir, env = {}, paths = {}, fs = nodeFs, readInventory = readProviderInventory } = {}) {
  let inventory = null;
  try {
    inventory = readInventory({ deploymentDir, env, paths, fs });
  } catch {
    inventory = null;
  }
  let overlay = null;
  try {
    if (paths.globalPiDir) overlay = JSON.parse(fs.readFileSync(join(paths.globalPiDir, "models.json"), "utf8"));
  } catch {
    overlay = null;
  }
  let mapped = {};
  try {
    const doc = JSON.parse(fs.readFileSync(paths.triggersPath, "utf8"));
    const entries = roleEntriesFor(doc.modelRoles, null);
    mapped = Object.fromEntries(Object.keys(STARTER_ROLES).map((role) => [role, entries[role] === undefined ? null : typeof entries[role] === "string" ? entries[role] : entries[role]?.model ?? entries[role]?.candidates ?? null]));
  } catch {
    mapped = { unread: "the triggers file could not be read" };
  }
  const view = heldModelsView({ inventory, overlay });
  // Issue #1252: a ChatGPT sign-in reaches only its Codex catalog, so the chat proposes no model it does not offer.
  const offered = offeredOf(view.held);
  return { held: view.held, local: view.local, suggested: view.roles, mapped, ...(Object.keys(offered).length > 0 ? { offered } : {}), ...(inventory === null ? { inventoryUnread: true } : {}) };
}
