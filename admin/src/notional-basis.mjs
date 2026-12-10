/**
 * Issue #1397: the list price a subscription's notional calls are counted at, in the console's words. A route whose own
 * models carry their list price is counted at "list price"; a route with a twin (subscription-routes.mjs `notionalTwin`:
 * the Google AI Ultra plan, whose models pi prices at $0) at its twin's, "the Gemini API list price". The console says the
 * basis only where it already named one (a run's Notional and Subscription allowance rows, a resident's Model login), so
 * a page without a twin route is drawn as it was.
 */
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";

/**
 * Each twin's name as the console says it. Held to the route table by admin/test/notional-basis.test.mjs: a route whose
 * twin has no name here fails there, rather than reading "list price" for a price that is another provider's.
 */
export const NOTIONAL_TWIN_NAMES = Object.freeze({ google: "Gemini API" });

/** The twin's name `provider`'s notional calls are counted at, or null: no twin, or no route at all. */
function twinName(provider) {
  if (typeof provider !== "string" || !SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return null;
  const twin = subscriptionRoute(provider).notionalTwin;
  return twin === null ? null : NOTIONAL_TWIN_NAMES[twin] ?? twin;
}

/**
 * The basis of the notional calls of `providers` (closed-enum provider ids): "list price" when none has a twin, "the
 * <twin> list price" when every one shares one, and "list price (the <twin>'s for <provider>)" for a mix. Fixed words and
 * the providers only.
 */
export function notionalBasisText(providers) {
  const named = [...(providers ?? [])].map((provider) => [provider, twinName(provider)]);
  const twins = named.filter(([, name]) => name !== null);
  if (twins.length === 0) return "list price";
  if (twins.length === named.length && new Set(twins.map(([, name]) => name)).size === 1) return `the ${twins[0][1]} list price`;
  return `list price (${twins.map(([provider, name]) => `the ${name}'s for ${provider}`).join(", ")})`;
}
