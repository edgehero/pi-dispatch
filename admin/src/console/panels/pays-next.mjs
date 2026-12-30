/**
 * What pays for the next job on a login (issue #1751): one row, the same on Subscriptions and on Spend, with the sentence above it that says
 * what goes on. It decides nothing: who pays is `paysOf`'s (admin/src/login-reach.mjs), which walks the worker's own order.
 */
import { creditShut } from "@edgehero/pi-dispatch/plan-credit";
import { pastPlan, paysOf, planPaysOf } from "../../login-reach.mjs";
import { loginOn, planProviderName } from "../../logins-view.mjs";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import { clockHtml } from "../when.mjs";
import { fullestOf, planOf } from "./logins.mjs";
import { creditLine, creditUntilOf, leftText } from "./plan-credit-parts.mjs";
import { familyFull, fullEnds, othersHeld, othersSay } from "./plan-use.mjs";
import { usd } from "./spend-parts.mjs";

const STEPS = Object.freeze({ plan: "Its plan", credit: "Its credit", next: "Next login", extra: "Extra usage", wait: "Wait" });
const STATES = Object.freeze({ now: "now", full: "full", later: "not used" });
/**
 * What pays for the next job, one row on every page and always in the same order (the WorkPlanUse card's `pays_`): exactly one is now, and a full one
 * is struck through. Paid extra usage is a step only where a person turned it on. `steps` is `orderOf`'s.
 */
export function paysRow(steps, label = "What pays for the next job") {
  return html`<ol class="pays${steps.length > 4 ? " pays-5" : ""}" aria-label="${label}">${steps.map(({ step, state, text }) => html`<li${state === "later" ? null : html` class="pays--${state}"`}${state === "now" ? html` aria-current="step"` : null}><b>${STEPS[step]}</b><span class="sr">${STATES[state]}:</span><small>${text}</small></li>`)}</ol>`;
}

/** The fullest of its own limits, or null where nobody read any: a plan that is then not known to be full, never one with room. */
export function usedOf(login, now) {
  const said = fullestOf(login, now);
  return said === null ? null : `${said}${login.quota.fresh ? "" : " when last read"}`;
}
const STOPS = Object.freeze({
  "plan-reauth": ["needs signing in again", "until a person signs in again"], "plan-disconnected": ["signed out", "until a person signs in again"],
  "plan-refresh": ["its sign-in could not be renewed for certain", "until that is put right on Connections"], "plan-adapter": ["its adapter is not there", "until that is put right on Connections"],
});

/**
 * What pays for the next job on a login, `{ by, other, family, steps, title, text }`: exactly one step is now. `by` is `{ id, pays }`, the login the job runs
 * on and what pays there, null for a wait, and `other` the same for a job that may use only the credits that are for every automation. In the worker's
 * one order and by its own rules (`paysOf`): its plan, its credit, each next login by its plan and its credit, paid extra usage of its own, wait.
 * `family` is the one family of models it is about where only that one's limit is full: the others go on with the plan. The job itself may still
 * not fit, which its own page says.
 */
export function orderOf(m, login, now) {
  const name = planOf(m, login), { credit } = login, plan = planPaysOf(login, { now }), { stop, pays, past } = plan;
  const kept = credit === null ? "none" : creditLine(credit, now, { whole: false }), used = usedOf(login, now), free = "not needed";
  const opens = fullEnds(login, now), until = Number.isSafeInteger(opens.until) && login.quota.state === "exhausted" ? opens.until : null;
  const list = m.next.find((n) => n.host === login.host && n.provider === login.provider && n.ids.includes(login.id));
  const others = [...new Set(list?.ids.map((id) => loginOn(m, list.host, list.provider, id)))].filter((l) => l !== undefined && l !== login && l.state === "connected").map((l) => ({ next: true, login: l, plan: planPaysOf(l, { now, next: true }) }));
  const named = others.length === 0 ? "off" : listed(others.map((one) => planOf(m, one.login)));
  const upTo = pastPlan(login), usable = (l) => l.credit !== null && creditShut(l.credit) === null;
  const stepsOf = (at) => ["plan", "credit", "next", ...(upTo === null ? [] : ["extra"]), "wait"].map((step) => { const [state, text] = at[step] ?? ["later", { credit: kept, next: named, extra: "last of all", wait: free }[step]]; return { step, state, text }; });
  const said = (by, at, title, text, more = {}) => ({ by, other: by, family: null, ...more, steps: stepsOf(at), title, text }), here = (what) => ({ id: login.id, pays: what });
  const full = until === null ? "its reset is not known" : html`until ${clockHtml(until, now)}`;
  if (pays === "trial") return said(here("trial"), { plan: ["now", "full, and one job tries it"] }, `${name} is full, and one job tries it.`, `The next job starts on the plan, to see whether it has room again. ${usable(login) ? "Any other goes by its credit" : others.length > 0 ? "Any other goes by the next login" : "Any other waits"} until that is known.`);
  if (stop === null && until !== null) return said(here("plan"), { plan: ["now", html`reset at ${clockHtml(until, now)}`] }, `${name} has reset.`, "The next job is on the plan again.");
  if (stop === null) return said(here("plan"), { plan: ["now", used ?? "how much is used is not known"] }, used === null ? `${name} is not known to be full.` : `${name} has room.`, credit === null ? "The next job goes on the plan." : used === null ? "The next job goes on the plan, and its credit is kept." : "Its credit is kept.");
  if (stop.code === "plan-reserve") return said(null, { plan: ["now", `at its reserve of ${login.reservePercent}%`] }, `${name} is at its reserve.`, html`Only work that may use the reserve starts, and other jobs wait${Number.isSafeInteger(stop.until) ? html` until ${clockHtml(stop.until, now)}` : null}. ${credit === null ? null : "The credit is kept until the plan is full."}`);
  if (stop.code === "plan-extra-usage") return said(null, { plan: ["full", "extra usage is not known to be off"], credit: ["later", "not used for it"], wait: ["now", "until that is put right"] }, `${name} can't be used now.`, `${stop.text}, so its jobs are refused and nothing is billed. Its credit does not take the place of that.`);
  if (stop.code !== "plan-window-full") {
    const [why, end] = STOPS[stop.code];
    return said(null, { plan: ["full", why], credit: ["later", "not used for a plan that is not signed in"], wait: ["now", end] }, `${name} can't be used now.`, "Its credit does not take the place of a sign-in.");
  }
  // The plan is full. What pays then may differ for a job that no credit for marked work is open to.
  const rows = [{ next: false, login, plan }, ...others], walk = (marked) => paysOf(rows.map((one) => ({ ...one, credit: usable(one.login) && (marked || one.login.credit.usedBy === "every") })));
  const first = walk(true), second = walk(false), byOf = (got) => (got === null ? null : { id: got.at.login.id, pays: got.pays });
  const by = byOf(first), other = byOf(second), family = familyFull(login, now), split = JSON.stringify(by) !== JSON.stringify(other);
  const extra = past === null ? null : past.held === null ? html`at most ${usd(past.upTo)} a job` : `at its reserve of ${login.reservePercent}%, for marked work only`;
  // What opens first: a plan of the list, or a credit where its machine says when it is tried again or counts anew.
  const ends = rows.filter((one) => one.plan.stop?.code === "plan-window-full").flatMap(({ login: l }) => [fullEnds(l, now).until, l.credit === null ? null : creditUntilOf(creditShut(l.credit), l.credit)]).filter((at) => Number.isSafeInteger(at) && at > now).sort((a, b) => a - b)[0];
  const at = {
    plan: ["full", full],
    credit: by?.pays === "credit" && by.id === login.id ? ["now", `${leftText(credit.left)} left`] : [credit === null || usable(login) ? "later" : "full", kept],
    next: first?.by === "next" ? ["now", first.pays === "credit" ? `${planOf(m, first.at.login)}, on its credit: ${leftText(first.at.login.credit.left)} left` : planOf(m, first.at.login)] : [others.length === 0 || first?.by === "credit" ? "later" : "full", named],
    extra: [first?.by === "extra" ? "now" : "later", extra ?? "off now"],
    wait: first === null ? ["now", ends === undefined ? "until the plan resets" : html`until ${clockHtml(ends, now)}`] : ["later", free],
  };
  const words = (got) => (got === null ? "waits" : got.by === "extra" ? `goes on past the plan, on your bill, up to ${usd(got.upTo)} a job` : got.pays === "credit" ? (got.at.login === login ? "goes on with its credit" : `goes on with the credit of ${planOf(m, got.at.login)}`) : `goes on with ${planOf(m, got.at.login)}`);
  const rest = split ? ` Any other ${words(second)}.` : "", who = split ? "The next job marked for it" : "The next job";
  const title = family !== null ? html`${family} is full${until === null ? null : html` until ${clockHtml(until, now)}`}, and the other ${planProviderName(login.provider)} models ${othersSay(login, now)}.` : null;
  // The two things the row does not show: a family that opens later than the rest, and what holds the others while one is full.
  const beside = opens.family !== null ? html` Its ${opens.family} models are full ${opens.familyUntil === null ? "for longer" : html`until ${clockHtml(opens.familyUntil, now)}`}.` : othersHeld(login, now) ? " On those only work you marked for the reserve starts." : null;
  const done = (sentence, text) => said(by, at, title ?? sentence, html`${text}${beside}`, { other, family, more: split || beside !== null ? html`${rest.trim()}${beside}` : null });
  if (first === null) return done(others.length > 0 ? `${name} is full, and nothing in its list can pay.` : credit === null ? `${name} is full.` : `${name} is full, and its credit can't pay.`, past?.held ? `Only work that may use the reserve goes on past the plan, on your bill. Other jobs wait.` : "Its jobs wait, and nothing is billed.");
  if (first.by === "credit") return done(`${name} is full, and ${split ? "marked work" : "work"} goes on.`, `${who} takes the credit the plan came with, where its own dollar limit fits in what is left. It costs nothing more.${rest}`);
  if (first.by === "next") return done(`${name} is full, and its list goes on with ${first.pays === "credit" ? "the credit of " : ""}${planOf(m, first.at.login)}${split && first.pays === "credit" ? " for marked work" : ""}.`, html`Its own credit: ${kept}. ${first.pays === "credit" ? `${who} takes it, where its own dollar limit fits in what is left.` : "Each login's credit goes before the plan of the next."}${rest}`);
  return done(`${name} is full, and paid extra usage pays.`, html`Nothing else can carry the next job, so it goes on past the plan, on your bill, up to ${usd(first.upTo)} a job. A job that may spend more is refused.`);
}
