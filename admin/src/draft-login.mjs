/**
 * Whether the deployment's own model can write a draft or look at the goals on the login that pays for it (issue #1840), said before anybody asks for one.
 *
 * SAID ONLY WHERE NO MACHINE CAN. A look goes to whichever machine takes it, on that machine's login, and a project may name another. So one login that can, or one
 * machine that does not say, and nothing is said: the job itself then ends with its reason.
 *
 * A machine that is away is not one of them: its job image is not known here and it takes no job. One that has no default login for this provider pays with its key, so
 * where it holds one, or does not say, a draft can be made there.
 */
import { LOGIN_ALONE_CAPABILITY } from "@edgehero/pi-dispatch/image-preflight";
import { subscriptionAuthView } from "./subscription-auth-view.mjs";
import { listed } from "./words.mjs";

/** Whether a machine's job image makes a small job on a login, `true`, `false`, or null where the machine does not say what its image can do. */
export const smallJobsOnLogin = (host) => (typeof host?.loginAlone === "boolean" ? host.loginAlone : Array.isArray(host?.imageCaps) ? host.imageCaps.includes(LOGIN_ALONE_CAPABILITY) : null);

const OUT = Object.freeze({
  "reauth-required": "needs signing in again", disconnected: "is disconnected", "refresh-uncertain": "needs connecting again", "adapter-unavailable": "misses the package that signs in with it",
});

/** `{ why, way, open }`, two sentences and the page where it is mended, where no login of `provider` can carry a `noun`, else null. `hosts` are the machines that are there, `subscriptionAuth` what they published. */
export function draftLoginSaid({ provider, noun = "draft" }, { subscriptionAuth = null, hosts = null, now = Date.now() } = {}) {
  if (!Array.isArray(hosts)) return null;
  let view;
  try { view = subscriptionAuthView(subscriptionAuth, { now }); } catch { return null; }
  if (view.state !== "ready" || view.partial) return null;
  const here = new Map(hosts.map((host) => [host?.name, host]));
  const logins = view.connections.filter((row) => row.provider === provider && here.has(row.ownerHost));
  const byKey = (host) => subscriptionAuth?.hosts?.[host?.name]?.bound?.[provider] === undefined && (!Array.isArray(host?.credProviders) || host.credProviders.includes(provider));
  if (logins.length === 0 || hosts.some(byKey)) return null;
  const out = logins.filter((row) => Object.hasOwn(OUT, row.state));
  const old = logins.filter((row) => !out.includes(row) && smallJobsOnLogin(here.get(row.ownerHost)) === false);
  if (out.length + old.length < logins.length) return null;
  const other = "or choose another default model on Settings.";
  if (old.length === 0) return { why: `The login ${out[0].id} on ${out[0].ownerHost} ${OUT[out[0].state]}, so it carries no ${noun}.`, way: `Look at Connections, ${other}`, open: { page: "connections", label: "Open Connections" } };
  const machines = [...new Set(old.map((row) => row.ownerHost))].sort();
  return { why: `The job image on ${listed(machines)} is too old for a ${noun} on a login of a plan.`, way: `Rebuild it, ${other}`, open: { page: "fleet", label: "Open Fleet" } };
}
