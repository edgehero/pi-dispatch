/**
 * "How full each plan is", for Models, Change models and Spend (issue #1746): every plan of this page's logins, the last number of a machine that
 * is off, and a key's budget in dollars. Each stands apart: a percent and a dollar are never one sum. An agent's
 * page has the limits its closed read holds, and neither what ran on a plan nor a machine that is off.
 */
import { NO_PLAN_REPORTED, PLAN_MAY_BE_MISSING } from "../../pool-cost-words.mjs";
import { planProviderName } from "../../logins-view.mjs";
import { listed } from "../../words.mjs";
import { usd } from "@edgehero/pi-dispatch/model-pool-checks";
import { hrefOf } from "../addresses.mjs";
import { dayText } from "./common.mjs";
import { html } from "../html.mjs";
import { loginsDrawn, loginsOf, planOf } from "./logins.mjs";
import { spentText } from "./plan-credit-parts.mjs";
import { agentHeight, agentItem, keyItem, planHeight, planItem, planLine, planList } from "./plan-use.mjs";

/** A plan by its name: the plan a person said it is, the name of its login where one provider has more, else its provider's. */
export const planTitle = (m, login) => (m.logins.some((other) => other !== login && other.provider === login.provider) ? planOf(m, login) : login.plan ?? login.label);
const creditLine = (login, now, who) => {
  const has = login.credit ?? null;
  if (has === null) return null;
  const renews = has.end === null ? null : `renews ${dayText(has.end, now)}`;
  if (has.left === null) return html`<div class="plu-l"><span class="plu-n">Included credit</span><small class="plu-g">what was spent is not known</small></div>`;
  const usedPercent = Math.min(100, (100 * has.spent) / Math.max(1, has.amount));
  return planLine({ name: "Included credit", who, usedPercent, level: usedPercent >= 100 ? "full" : usedPercent >= 80 ? "high" : "ok", value: spentText(has.spent), of: ` of ${spentText(has.amount)}`, resets: renews });
};

/** That Antigravity is on a machine and its limits are not shown yet (issue #1841), with the way to where that is turned on. Nothing where every one of them is asked, or none is there. */
export function agentsOffNote(view) {
  const off = loginsOf(view).auth.agentsOff ?? [];
  return off.length === 0 ? null : html`<p class="plu-q">Antigravity is on ${listed(off.map((at) => at.host))}. Its limits are not shown yet. <a class="link" href="${hrefOf("connections-subscriptions")}#p-wlgc-agent">Subscriptions</a> says how to show them.</p>`;
}

/**
 * `{ list, more, bare, none, partial }`: the plans drawn (`most` of them), how many are not, whether there is no plan and no key among them, why, and whether one may be missing; null where nobody read them.
 * `bare` is apart from the list: an agent of a machine is no plan a job runs on, so it never takes the place of the sentence that there is none.
 */
export function plansPart(view, { wide = true, credit = false, keys = [], most = Infinity } = {}) {
  const m = loginsOf(view);
  const unread = m.auth.unread === true || m.auth.state !== "ready", now = m.now, link = view.role === "operator";
  const items = loginsDrawn(m).map((login) => { const name = planTitle(m, login); return { lines: planHeight(login, now) + (credit && login.credit ? 1 : 0), html: planItem({ login, name, now, link, hold: login.reservePercent, more: credit ? creditLine(login, now, name) : null }) }; });
  for (const login of m.auth.away ?? []) items.push({ lines: planHeight(login, now), html: planItem({ login, name: `${planProviderName(login.provider)}, ${login.id} on ${login.ownerHost}`, now }) });
  for (const at of m.auth.agents ?? []) items.push({ lines: agentHeight(at, now), html: agentItem(at, now) });
  for (const k of keys) if (Number.isSafeInteger(k.limitMicros) && k.limitMicros > 0 && Number.isSafeInteger(k.remainingMicros)) items.push({ lines: 2, html: keyItem({ name: `${k.provider === "openrouter" ? "OpenRouter" : k.provider} key`, usedMicros: Math.max(0, k.limitMicros - k.remainingMicros), limitMicros: k.limitMicros, usd, readAt: Number.isSafeInteger(k.at) ? k.at : null, old: k.stale === true, resetsAt: k.resetsAt, now }) });
  if (unread && items.length === 0) return null;
  const bare = items.length === (m.auth.agents ?? []).length;
  return { list: items.length === 0 ? null : planList(items.slice(0, most), { wide }), more: Math.max(0, items.length - most), unread, bare, none: !bare ? null : m.auth.partial ? PLAN_MAY_BE_MISSING : m.auth.silent ? NO_PLAN_REPORTED : null, partial: m.auth.partial === true && !bare };
}
