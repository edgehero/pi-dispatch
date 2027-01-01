/**
 * The credit that comes with a plan, on Spend (issue #1606, the WorkPlanCredit card's `p-wpc-spend` and `p-wpc-order`, since #1716 one part, `p-wspc-credit`), and which login ran
 * on its plan (issue #1605). A third number beside what was paid and what plans carried: never added to either, and one login's never to
 * another's.
 *
 * TWO SOURCES. What is left now is the login's machine's own count (`login.credit`); what a range of days took is the run records'
 * (`numbersOf(v).byCredit`). A deployment with neither draws nothing of it, so Spend is the page it always was there.
 */
import { creditShut } from "@edgehero/pi-dispatch/plan-credit";
import { planPaysOf, unsaidWords } from "../../login-reach.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { plural } from "./common.mjs";
import { loginsOf, planOf } from "./logins.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { creditMeter, spentText } from "./plan-credit-parts.mjs";
import { NOT_KNOWN, card, facts, fold, listText, note, numbersOf, rangeShort, runsWord, say, table, usd } from "./spend-parts.mjs";
import { orderOf, paysRow, usedOf } from "./pays-next.mjs";

const SMALL_CHAINS = 5, METERS = 6;

/** The logins as Spend read them, or null where nobody could: an agent token's page asks for none. */
const loginsRead = (v) => { if (v.role === "agent" || !v.data?.subscriptionAuth) return null; const m = loginsOf(v); return m.auth.unread || m.auth.state !== "ready" ? null : m; };
/** Every login with a credit, the one that work without a choice of its own starts on first. */
const withCredit = (m) => (m === null ? [] : m.logins.filter((l) => l.credit !== null).sort((a, b) => Number(b.defaultOn.length > 0 || b.active === true) - Number(a.defaultOn.length > 0 || a.active === true)));

/** A login that a run record names, as this page calls it: a login still here by its name, any other by its id and, where two have it, its machine. */
function nameOf(m, rows, { login, machine }) {
  if (login === null) return "a login nobody wrote down";
  const at = m?.logins.find((l) => l.id === login && l.host === machine);
  return at !== undefined ? planOf(m, at) : `${login}${rows.some((r) => r.login === login && r.machine !== machine) && machine !== null ? ` on ${machine}` : ""}`;
}

/** What a row's runs took of a credit, or nothing where none did. */
export const creditText = (row) => (row?.creditRuns > 0 ? `${row.creditAtLeast ? "≥" : ""}${usd(row.creditMicros)}` : "");
/** Whether any run of the range was paid by one: only then has a table a column for it. */
export const creditRan = (n) => (n.byCredit ?? []).length > 0;
export const creditRunsWord = (row) => (row?.creditRuns > 0 ? `${row.creditRuns} on included credit` : "");

/** Which logins ran on their plans, a line where there is more than one; null else, since the number above says it all. */
export function loginRuns(v) {
  const n = numbersOf(v), rows = n.byLogin ?? [];
  if (rows.length < 2) return null;
  const m = loginsRead(v), rest = n.paid.planRuns - (n.paid.agentRuns ?? 0) - rows.reduce((sum, r) => sum + r.runs, 0);
  return note(html`On plans: ${rows.map((r, i) => html`${i > 0 ? "; " : null}<b>${nameOf(m, rows, r)}</b> ${runsWord(r.runs)}`)}${rest > 0 ? `; ${plural(rest, "more run")} recorded no login` : null}.`);
}

/** Breakdown's rows by login: how many runs its plan carried and how many its credit paid for. Null with one login and no credit run. */
export function loginRows(v) {
  const n = numbersOf(v), plans = n.byLogin ?? [], credits = n.byCredit ?? [];
  if (plans.length < 2 && credits.length === 0) return null;
  const m = loginsRead(v), same = (a) => (b) => a.login === b.login && a.machine === b.machine;
  const all = [...plans, ...credits.filter((r) => !plans.some(same(r)))];
  return html`<h3 class="wf-h3">By login</h3>${table("By login", ["", "Kept by", ["Runs on its plan", "num"], ["At list price", "num"], ["Runs on its credit", "num"], ["Included credit", "num"]], all.map((r) => {
    const plan = plans.find(same(r)), credit = credits.find(same(r));
    return [nameOf(m, all, r), r.machine ?? NOT_KNOWN, String(plan?.runs ?? 0), plan === undefined ? "" : listText({ ...plan, planRuns: plan.runs }), String(credit?.runs ?? 0), credit === undefined ? "" : creditText({ ...credit, creditRuns: credit.runs })];
  }))}${note("Only runs that say which login they were on.")}`;
}

/** The third number of Spend's top, or null where no login has a credit and none paid for a run. */
export function creditStat(v) {
  const m = loginsRead(v), own = withCredit(m), n = numbersOf(v);
  if (own.length > 0) {
    const [first, ...more] = own;
    const c = first.credit;
    return ["Included credit, this cycle", c.left === null ? NOT_KNOWN : spentText(c.spent), `of ${spentText(c.amount)}, of ${planOf(m, first)}${more.length === 0 ? "" : `. ${more.length} more below`}`];
  }
  if (!creditRan(n)) return null;
  const [first, ...more] = n.byCredit;
  return [`Included credit, ${rangeShort(v)}`, creditText({ ...first, creditRuns: first.runs }), `of ${nameOf(m, n.byCredit, first)}${more.length === 0 ? "" : `. ${more.length} more below`}`];
}

/** `p-wpc-spend`: each login's credit on a line of its own, and what it paid in the range. */
export function spendCredit(v) {
  const m = loginsRead(v), own = withCredit(m), n = numbersOf(v), ran = n.byCredit ?? [];
  if (own.length === 0 && ran.length === 0) return html``;
  const now = v.now;
  const unsaid = m === null ? [] : m.logins.filter((l) => l.creditUnsaid !== null);
  const paid = ran.length === 0 ? null : html`<h3 class="wf-h3">What it paid, ${rangeShort(v)}</h3>${facts(ran.map((r) => [nameOf(m, ran, r), `${creditText({ ...r, creditRuns: r.runs })}, ${runsWord(r.runs)}`]))}`;
  const after = (l) => {
    const { stop, pays } = planPaysOf(l, { now });
    if (creditShut(l.credit) !== null || stop !== null || pays === "trial") return null;
    return usedOf(l, now) === null ? "not used before the plan is full" : "not needed now, the plan has room";
  };
  const meter = (l) => creditMeter({ name: planOf(m, l), plan: l.plan, credit: l.credit, now, after: after(l) });
  const live = m === null ? say(v.role === "agent" ? `What is left of it is ${LEFT_OUT_TEXT}.` : "What is left of it could not be read.")
    : own.length === 0 ? say("No login has one now.")
      : html`${own.slice(0, METERS).map(meter)}${own.length > METERS ? fold(`${own.length - METERS} more`, own.slice(METERS).map(meter)) : null}`;
  return card("Included credit, one for each login", html`${live}${unsaid.map((l) => note(`Whether ${planOf(m, l)} has one is not known: ${unsaidWords({ host: l.host, unsaid: l.creditUnsaid })}.`))}${paid}${note("Each plan gives another amount, on its own day. Nothing here is added up, not even one login's credit with another's.")}`, { sub: "by our own count" });
}

/** `p-wpc-order`: what pays for the next job, for each login that has a credit. */
export function spendOrder(v) {
  const m = loginsRead(v), own = withCredit(m);
  if (own.length === 0) return html``;
  const all = own.map((l) => ({ name: planOf(m, l), ...orderOf(m, l, v.now) })), [first, ...rest] = all;
  const label = (one) => `What pays for the next job on ${one.name}`, more = rest.length - SMALL_CHAINS;
  return card("The plan first, then its credit", html`<p class="pg-say"><b>${first.title}</b> ${first.text}</p>${paysRow(first.steps, label(first))}${rest.slice(0, SMALL_CHAINS).map((one) => html`<h3 class="wf-h3">${one.title}</h3><p class="pg-say">${one.text}</p>${paysRow(one.steps, label(one))}`)}${more > 0 ? note(`${plural(more, "more login")} with a credit, by the same rule.`) : null}${note("The order is for the start of a job. If its plan fills up while it runs, paid extra usage that is on can pay for the rest.")}`, { sub: "decided for each job before it starts" });
}

/** The line of The rest of it, or null where no login has a credit and none paid for a run. */
export function creditShort(v) {
  const own = withCredit(loginsRead(v));
  return own.length > 0 ? `of ${plural(own.length, "login")}, and what pays next` : creditRan(numbersOf(v)) ? "what it paid" : null;
}
/** `p-wspc-credit`: each login's credit in full, and which of its plan, its credit and a wait pays for the next job. */
export const spendCreditAll = (v) => { const all = String(spendCredit(v)); return all === "" ? html`` : html`<div class="wf-stack">${spendCredit(v)}${spendOrder(v)}</div>`; };
