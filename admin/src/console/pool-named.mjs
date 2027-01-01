/**
 * The one line by which a page that only names a model pool names it (issue #1683, the WorkPoolPick card's "Where a pool is only named"): its
 * name, its mix, and the way to the pool. Read from the rows the page holds already; it asks nothing more of anything.
 */
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { providerPlanOrKey } from "../pool-cost-words.mjs";
import { onlyPlanPays } from "../login-reach.mjs";
import { notionalBoundProviders } from "../subscription-auth-view.mjs";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { mixDrawn, mixLine, mixOfRefs, mixParts, poolTitleOf } from "./pool-mix.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
export const automationPickHref = (index, pick) => `${hrefOf("trigger-edit", { index, pick })}#p-wae-pool`;
const poolHref = ({ name, scope }) => hrefOf("model-pool", { name, scope });

/**
 * Issue #1868: whether the groups of logins that hold a model of an automation's pool could not be read, as the pool's own read says it (`models-view.mjs`), and where a page lacks that by what the automation asks for
 * itself. `part` is the part of it that draws.
 */
function unreadOf(view, t, part) {
  if (t === null || view.data?.snapshot?.triggers?.loginGroupsUnread !== true) return () => ({});
  const row = list(view.data?.models?.randomPools).find((p) => p.index === t.index && (p.part ?? "work") === part);
  return (ref) => {
    const c = list(row?.candidates).find((one) => one.ref === ref), provider = ref.split("/")[0];
    return c !== undefined ? { payerUnread: c.payerUnread === true, loginUnread: c.loginUnread === true } : typeof t.onlyLogins?.[provider] === "string" ? { [onlyPlanPays(provider) ? "loginUnread" : "payerUnread"]: true } : {};
  };
}
/**
 * The mix of a pool a row or a job only names, from what the page holds already: a provider a login pays for is a plan, and no more is asked. `plans` are those providers where the page knows them otherwise, and `of` is the
 * automation whose `part` draws from it.
 */
export function namedParts(view, selection, { plans = notionalBoundProviders(view.data?.snapshot?.subscriptionAuth, { now: view.now }), of = null, part = "work" } = {}) {
  const unread = unreadOf(view, of, part);
  return mixParts({ candidates: list(selection?.candidates).map((ref) => { const provider = ref.split("/")[0]; return { ref, planOrKey: providerPlanOrKey(provider, { notional: plans }), ...unread(ref) }; }), weights: selection?.weights ?? null, agents: selection?.agents }, { known: false });
}
/** A row's pool as a page names it: Strong, or Light of ops where its project has a version of its own; null for a row that names none. */
export const rowPoolTitle = (t) => (typeof t?.modelPool?.name !== "string" ? null : `${poolTitleOf(t.modelPool.name)}${typeof t.modelPool.scope === "string" && t.modelPool.scope !== "default" ? ` of ${t.modelPool.scope}` : ""}`);
const rowPoolHref = (t) => (t.modelPool.missing === true ? null : poolHref({ name: t.modelPool.name, scope: t.modelPool.scope ?? "default" }));

/** One line that names a pool and opens it, with its mix. */
const poolNamedLine = ({ title, small, href, mix }) => ({ mark: "layers", title, small, href, end: mix });

/** The review an automation has, its grant's or its own, `{ flow, maxCostUsd?, pool?, grant }`, or null for none. */
export function reviewOfRow(t) {
  const grant = t?.mergeGrant?.review;
  if (grant && typeof grant.flow === "string") return { ...grant, grant: true };
  return t?.review && typeof t.review.flow === "string" ? { ...t.review, grant: false } : null;
}

/** The pools an automation's page names, each in one line that opens it: the work's, and its review's where that has one. */
export function poolNamedRows(view, t) {
  const work = rowPoolTitle(t), review = reviewOfRow(t), rows = list(view.data?.snapshot?.triggers?.sharedPools);
  const lines = [];
  if (work !== null) lines.push(t.modelPool.missing === true ? { mark: ui.mark("fix"), title: `${work} is gone`, small: "it starts nothing until you choose a pool", href: automationPickHref(t.index, "shared") } : poolNamedLine({ title: work, small: "its work draws from it", href: rowPoolHref(t), mix: mixLine(namedParts(view, t.modelSelection, { of: t })) }));
  if (typeof review?.pool === "string") {
    const found = rows.find((p) => p.name === review.pool && p.scope === (t.modelPool?.scope ?? "default")) ?? rows.find((p) => p.name === review.pool && p.scope === "default") ?? rows.find((p) => p.name === review.pool);
    lines.push(poolNamedLine({ title: poolTitleOf(review.pool), small: "its review draws from it", href: poolHref({ name: review.pool, scope: found?.scope ?? "default" }), mix: found === undefined ? html`<small>not in the file</small>` : mixLine(namedParts(view, found, { of: t, part: "review" })) }));
  }
  return ui.lineList(lines, { say: true, cls: "cl--pool" });
}

/** A pool's name on a run or a job, which opens it as that project meets it now. */
const poolWord = (name, scope) => html`<a class="link" href="${poolHref({ name, ...(scope ? { scope } : {}) })}">${poolTitleOf(name)}</a>`;

/** On a run: the pool as it was at the draw, and the model it drew from it. Null for a run that drew from no shared pool. */
export function poolDrawnHtml(view, r) {
  const said = r?.modelSelection;
  if (typeof said?.pool !== "string") return null;
  return html`${poolWord(said.pool, r.project)} ${mixDrawn(namedParts(view, said, { plans: new Set(list(r.notionalProviders)) }), `${r.provider}/${r.model}`)}`;
}

/** On a job in line or one that goes on: the pool it draws from as that stands now, and what a paid model of it may cost. Null for a job that names none. */
export function poolAheadHtml(view, facts) {
  const pool = facts?.modelPool;
  if (typeof pool?.name !== "string") return null;
  if (pool.missing === true) return html`${ui.mark("fix", { beside: true })} ${poolTitleOf(pool.name)} is gone`;
  if (!Array.isArray(pool.candidates)) return html`${poolTitleOf(pool.name)}, not read just now`;
  // A run's page reads no logins, so who pays for each model is said only where the page holds that.
  const known = view.data?.snapshot?.subscriptionAuth != null, parts = namedParts(view, pool), paid = !known || parts.some((p) => p.kind === "paid"), plan = known && parts.some((p) => p.kind === "plan");
  const cap = isNoLimit(facts.maxCostUsd) ? "no limit" : typeof facts.maxCostUsd === "string" ? `up to $${facts.maxCostUsd}` : "the deployment's limit";
  const cost = !paid ? null : known ? `${cap} on an API key${plan ? ", or a plan" : ""}` : `${cap} where it draws one on an API key`;
  return html`${poolWord(pool.name, pool.scope)} ${known ? mixLine(parts) : mixDrawn(parts, null)}${cost === null ? null : html` <small class="wt-n">${cost}</small>`}`;
}
