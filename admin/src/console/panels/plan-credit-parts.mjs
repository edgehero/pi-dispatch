/**
 * The credit that comes with a plan (issue #1606), in the parts every page draws it with: its one line, its bar, and why it is closed.
 * `credit` is what the login's machine published of it (`creditSaid`): its amounts are null where the count is not known, which is said
 * and never drawn as nothing spent. No page is told the name of its key's slot.
 *
 * MONEY IS ROUNDED AGAINST US: what is left goes down to a whole cent and what was spent goes up, so the page never says there is more
 * than there is.
 */
import { DEFER_CREDIT_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { creditShut } from "@edgehero/pi-dispatch/plan-credit";
import { html } from "../html.mjs";
import { clockHtml, dayText } from "../when.mjs";

const CENT = 10_000;
const dollars = (cents) => `$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
/** An amount that was spent, set aside or given: a part of a cent counts as one. */
export const spentText = (micros) => (Number.isSafeInteger(micros) && micros >= 0 ? dollars(Math.ceil(micros / CENT)) : "not known");
/** What is left, never more than there is; below nothing is nothing. */
export const leftText = (micros) => (!Number.isSafeInteger(micros) ? "not known" : micros > 0 && micros < CENT ? "under $0.01" : dollars(Math.floor(Math.max(0, micros) / CENT)));

export { creditShut };

/** The one short line of a credit: what is left of it, or what it waits for. `now` is the page's clock; `whole: false` where the whole amount stands beside it. */
export function creditLine(credit, now, { whole = true } = {}) {
  const why = creditShut(credit), amount = spentText(credit.amount);
  const of = whole ? ` of ${amount}` : "";
  const day = credit.end === null ? null : dayText(credit.end, now);
  if (why === null) return html`${leftText(credit.left)} left${of}`;
  if (why === "count-unknown") return html`${whole ? `not known, of ${amount}` : "what is left is not known"}. Closed until you say what was spent`;
  if (why === "key-missing") return html`${whole ? `${amount}, ` : null}not used until its key is in`;
  if (why === "key-shared") return html`${whole ? `${amount}, ` : null}not used while its key is another one's too`;
  if (why === "key-refused") return html`the provider refused its key. ${leftText(credit.left)} left${of} by our count`;
  if (why === "refused-for-now") return credit.opens !== null && credit.opens > now ? html`refused just now, opens at ${clockHtml(credit.opens, now)}. ${leftText(credit.left)} left${of}` : html`refused a while ago, and one job is trying it. ${leftText(credit.left)} left${of}`;
  if (why === "provider-closed") return html`used up, the provider says, at ${spentText(credit.spent)} by our count. Closed until ${day}`;
  if (why === "renewal-pending") return html`not used yet: the new cycle counts alone from ${clockHtml(credit.sure, now)}`;
  if (why === "used-up") return html`used up until ${day}`;
  return html`${DEFER_CREDIT_WHYS[why] ?? "closed"}`;
}

/** The reasons a moment ends by itself, with what happens then: every other one waits for a person, or for nothing. */
const CREDIT_OPENS = Object.freeze({ "refused-for-now": "opens again at", "renewal-pending": "the new cycle counts alone from", "used-up": "its next cycle begins", "provider-closed": "its next cycle begins", "too-little-left": "its next cycle begins" });
/**
 * Why a full plan's credit did not help, in the one sentence of `DEFER_CREDIT_WHYS` that every page and the Assistant have for it,
 * and when that passes by itself where it is known (`until`), or what is left where that is too little (`left`): `{ words, opens, at, day }`,
 * `at` a moment or, with `day`, the day of one. Null for a word this console does not know, and for no reason.
 */
export function creditWhyOf(why, { until = null, left = null, now = null } = {}) {
  if (typeof why !== "string" || !Object.hasOwn(DEFER_CREDIT_WHYS, why)) return null;
  const at = CREDIT_OPENS[why] !== undefined && Number.isSafeInteger(until) && (now === null || until > now) ? until : null;
  return { words: `${DEFER_CREDIT_WHYS[why]}${why === "too-little-left" && Number.isSafeInteger(left) ? `: ${leftText(left)}` : ""}`, opens: at === null ? null : CREDIT_OPENS[why], at, day: why !== "refused-for-now" && why !== "renewal-pending" };
}
export const creditWhyHtml = (why, { until = null, left = null, now } = {}) => creditSaidHtml(creditWhyOf(why, { until, left, now }), now);
/** What `creditWhyOf` says, on a page: with the day or the clock a reader compares it by. */
export function creditSaidHtml(said, now) {
  return said === null ? null : html`${said.words}${said.at === null ? null : html`; ${said.opens} ${said.day ? dayText(said.at, now) : clockHtml(said.at, now)}`}.`;
}
/** When what a published credit says no for passes by itself: the moment a refusal ends, a new cycle is certain, or the next one begins; else null. */
export const creditUntilOf = (why, credit) => ({ "refused-for-now": credit?.opens, "renewal-pending": credit?.sure, "used-up": credit?.end, "provider-closed": credit?.end })[why] ?? null;

/** The status a credit reads as: `attention` where a person can do something, `idle` where only time does. */
export const creditStatus = (credit) => ({ "count-unknown": "attention", "key-missing": "attention", "key-shared": "attention", "key-refused": "attention", "provider-closed": "attention" })[creditShut(credit)] ?? (creditShut(credit) === null ? "ok" : "idle");

/** How often it comes and when next: "every month, 3 Jan". */
export const creditRenews = (credit, now) => `every ${credit.renews === "yearly" ? "year" : "month"}${credit.end === null ? "" : `, ${dayText(credit.end, now)}`}`;

/**
 * A credit's bar: what was spent, and what runs at work set aside behind it, of the whole amount. With a count nobody knows there is no
 * level to draw, so the bar is empty and says so. `name` is the login's, `plan` what a person calls it or null, `after` what follows its line.
 */
export function creditMeter({ name, plan = null, credit, now, after = null }) {
  const known = credit.left !== null;
  const part = (micros) => `${Math.min(100, (100 * micros) / credit.amount).toFixed(1)}%`;
  const label = known ? `${name}: ${spentText(credit.spent)} of ${spentText(credit.amount)} spent, ${spentText(credit.reserved)} set aside` : `${name}: what was spent of ${spentText(credit.amount)} is not known`;
  const bar = known
    ? html`<svg class="pbar tone-${creditStatus(credit) === "attention" ? "attention" : "ok"}" height="10" role="meter" aria-valuenow="${Math.min(100, Math.round((100 * credit.spent) / credit.amount))}" aria-valuemin="0" aria-valuemax="100" aria-label="${label}"><rect class="pbar__bed" width="100%" height="10" rx="5"/>${credit.reserved > 0 ? html`<rect class="pbar__aside" width="${part(credit.spent + credit.reserved)}" height="10" rx="5"/>` : null}${credit.spent > 0 ? html`<rect class="pbar__fill" width="${part(credit.spent)}" height="10" rx="5"/>` : null}</svg>`
    : html`<svg class="pbar tone-idle" height="10" role="img" aria-label="${label}"><rect class="pbar__bed" width="100%" height="10" rx="5"/></svg>`;
  return html`<div class="crm"><p><span><b>${name}</b>${plan === null ? null : html` <small>${plan}</small>`}</span><span>${known ? html`<b>${spentText(credit.spent)}</b> of ${spentText(credit.amount)}` : "not known"}</span></p>${bar}<p><small>${creditLine(credit, now)}${known && credit.reserved > 0 ? `, ${spentText(credit.reserved)} set aside for runs at work` : null}${after === null ? null : `, ${after}`}</small><small>${credit.end === null ? null : `renews ${dayText(credit.end, now)}`}</small></p></div>`;
}

/** The first two days of a cycle, where the last one's spending counts too; null outside them. */
export const creditEdge = (credit, now) => (credit.before > 0 && credit.sure !== null && credit.sure > now ? html`Until ${dayText(credit.sure, now)} the ${spentText(credit.before)} of the last cycle counts too, since the new credit may not be there yet.` : null);
