/**
 * Whether a login can carry a draft at this moment (issue #1840): what a preview of one asks before it offers the confirm. The pages ask the same of the snapshot they were
 * drawn from (`draftStopSaid`); this reads the machines and the logins now, so a login that ended since the page was drawn is not paid for with a refused job.
 *
 * A read that fails or is late says nothing against it: the worker decides, and no refusal here may rest on what was not read.
 */
import { draftLoginSaid } from "../draft-login.mjs";

const WAIT_MS = 2500;

/** The refusal of a preview, or null. `terms` are `{ provider, noun? }`. */
export async function draftLoginLive(ctx, terms) {
  if (typeof ctx.a.readSubscriptionStatus !== "function" || typeof ctx.a.rm?.readHosts !== "function") return null;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ctx.a.subscriptionStatusMs ?? WAIT_MS, null); });
  const asked = (fn) => Promise.race([Promise.resolve().then(fn).catch(() => null), late]);
  try {
    const [subscriptionAuth, registry] = await Promise.all([asked(() => ctx.a.readSubscriptionStatus()), asked(() => ctx.a.rm.readHosts({ url: ctx.a.paths?.valkeyUrl, prune: false }))]);
    if (subscriptionAuth === null || !Array.isArray(registry?.hosts) || registry.incomplete) return null;
    const said = draftLoginSaid(terms, { subscriptionAuth, hosts: registry.hosts, now: typeof ctx.now === "function" ? ctx.now() : Date.now() });
    return said === null ? null : { refusal: `${said.why} ${said.way} Nothing was asked` };
  } finally {
    clearTimeout(timer);
  }
}
