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
import { loginOn } from "../../logins-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { clockHtml } from "../when.mjs";
import { plural } from "./common.mjs";
import { fullestOf, loginsOf, planOf } from "./logins.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { creditLine, creditMeter, creditStatus, creditUntilOf, leftText, spentText } from "./plan-credit-parts.mjs";
import { NOT_KNOWN, card, facts, fold, listText, note, numbersOf, rangeShort, runsWord, say, table, usd } from "./spend-parts.mjs";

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
  const m = loginsRead(v), rest = n.paid.planRuns - rows.reduce((sum, r) => sum + r.runs, 0);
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
    return pays === "extra-usage" ? "not needed now, paid extra usage pays" : usedOf(l, now) === null ? "not used before the plan is full" : "not needed now, the plan has room";
  };
  const meter = (l) => creditMeter({ name: planOf(m, l), plan: l.plan, credit: l.credit, now, after: after(l) });
  const live = m === null ? say(v.role === "agent" ? `What is left of it is ${LEFT_OUT_TEXT}.` : "What is left of it could not be read.")
    : own.length === 0 ? say("No login has one now.")
      : html`${own.slice(0, METERS).map(meter)}${own.length > METERS ? fold(`${own.length - METERS} more`, own.slice(METERS).map(meter)) : null}`;
  return card("Included credit, one for each login", html`${live}${unsaid.map((l) => note(`Whether ${planOf(m, l)} has one is not known: ${unsaidWords({ host: l.host, unsaid: l.creditUnsaid })}.`))}${paid}${note("Each plan gives another amount, on its own day. Nothing here is added up, not even one login's credit with another's.")}`, { sub: "by our own count" });
}

// ---- the plan, its credit, wait -------------------------------------------------------------------------------------------------

const STEPS = Object.freeze(["The plan", "Its included credit", "Wait"]);
const DRAWN = Object.freeze({ now: ["now", "running", "running", "now"], full: ["back", "hourglass", "attention", "not now"], later: ["skip", null, "idle", "not used"], wait: ["back", "clock", "attention", "now"] });
const chain = (steps, label, small) => html`<ol class="tc${small ? " tc--sm" : ""} tc--3" aria-label="${label}">${steps.map(([state, text], i) => {
  const [cls, glyph, tone, word] = DRAWN[state];
  return html`<li class="tc__s tc__s--${cls} tone-${tone}"${state === "now" || state === "wait" ? html` aria-current="step"` : null}><span class="tc__m">${glyph === null ? null : ui.icon(glyph, { size: "sm" })}</span><b>${STEPS[i]}</b><span class="sr">${word}:</span><small>${text}</small></li>`;
})}</ol>`;

/** The fullest of its own limits, or null where nobody read any: a plan that is then not known to be full, never one with room. */
function usedOf(login, now) {
  const said = fullestOf(login, now);
  return said === null ? null : `${said}${login.quota.fresh ? "" : " when last read"}`;
}
const STOPS = Object.freeze({
  "plan-reauth": ["needs signing in again", "until a person signs in again"], "plan-disconnected": ["signed out", "until a person signs in again"],
  "plan-refresh": ["its sign-in could not be renewed for certain", "until that is put right on Connections"], "plan-adapter": ["its adapter is not there", "until that is put right on Connections"],
});

/** What the credit of `login` does for the job that would take it, by whom it is open to. */
const takes = (credit) => `The next job ${credit.usedBy === "every" ? "" : "marked for it "}takes`;
/**
 * What pays for the next job on a login that has a credit, `{ by, credits, steps, title, text }`: exactly one step is now. `by` is `{ id, pays }`, the login the
 * job runs on and what pays there, null for a wait, and `credits` the logins whose credit it may take, in their order. In the pickup's own order and by its
 * own rules (login-next.mjs, plan-credit.mjs): the login's plan, its paid extra usage where a person allowed that (`planPaysOf`), every other plan of its
 * list, then the credits, its own first (`creditShut`), then the wait. The job itself may still not fit, which its own page says.
 */
export function orderOf(m, login, now) {
  const name = planOf(m, login), { credit } = login, { stop, pays, upTo } = planPaysOf(login, { now });
  const kept = creditLine(credit, now, { whole: false }), free = "not needed", used = usedOf(login, now);
  const until = Number.isSafeInteger(login.quota.until) && login.quota.state === "exhausted" ? login.quota.until : null;
  const said = (by, rest, credits = []) => ({ by, credits, ...rest }), here = (what) => ({ id: login.id, pays: what });
  const full = until === null ? "full, its reset is not known" : html`full until ${clockHtml(until, now)}`;
  const bill = upTo === null ? null : html`on your bill, up to ${usd(upTo)} a job. A job that may spend more is refused`;
  if (pays === "extra-usage") return said(here("extra-usage"), { steps: [["now", html`${full}, and paid extra usage pays`], ["later", "not used while extra usage is on"], ["later", free]], title: `${name} is full, and paid extra usage pays.`, text: html`The next job goes on past the plan, ${bill}.` });
  if (pays === "trial") return said(here("trial"), { steps: [["now", html`${full}, and one job tries it`], ["later", kept], ["later", free]], title: `${name} is full, and one job tries it.`, text: `The next job starts on the plan, to see whether it has room again. ${creditShut(credit) === null ? "Any other goes by its credit" : "Any other waits"} until that is known.` });
  if (stop === null && until !== null) return said(here("plan"), { steps: [["now", html`reset at ${clockHtml(until, now)}`], ["later", kept], ["later", free]], title: `${name} has reset.`, text: "The next job is on the plan again." });
  if (stop === null) return said(here("plan"), { steps: [["now", used ?? "how much is used is not known"], ["later", kept], ["later", free]], title: used === null ? `${name} is not known to be full.` : `${name} has room.`, text: used === null ? "The next job goes on the plan, and its credit is kept." : "Its credit is kept." });
  if (stop.code === "plan-reserve") {
    const ends = Number.isSafeInteger(stop.until) ? html` until ${clockHtml(stop.until, now)}` : null;
    return said(null, { steps: [["now", `at its reserve of ${login.reservePercent}%`], ["later", bill === null ? kept : "not used while extra usage is on"], ["later", free]], title: `${name} is at its reserve.`, text: html`Only work that may use the reserve starts${bill === null ? null : html`, past the full plan and ${bill}`}, and other jobs wait${ends}.${bill === null ? " The credit is kept until the plan is full." : null}` });
  }
  if (stop.code === "plan-extra-usage") return said(null, { steps: [["full", "extra usage is not known to be off"], ["later", "not used for it"], ["wait", "until that is put right"]], title: `${name} can't be used now.`, text: `${stop.text}, so its jobs are refused and nothing is billed. Its credit does not take the place of that.` });
  if (stop.code !== "plan-window-full") {
    const [why, end] = STOPS[stop.code];
    return said(null, { steps: [["full", why], ["later", "not used for a plan that is not signed in"], ["wait", end]], title: `${name} can't be used now.`, text: "Its credit does not take the place of a sign-in." });
  }
  const list = m.next.find((n) => n.host === login.host && n.provider === login.provider && n.ids.includes(login.id));
  const others = [...new Set(list?.ids.map((id) => loginOn(m, list.host, list.provider, id)))].filter((l) => l !== undefined && l !== login && l.state === "connected").map((l) => ({ l, at: planPaysOf(l, { now, next: true }) }));
  const next = others.find(({ at }) => at.stop === null && at.pays === "plan")?.l;
  if (next !== undefined) return said({ id: next.id, pays: "plan" }, { steps: [["now", html`${full}, so ${planOf(m, next)} is next`], ["later", kept], ["later", free]], title: `${name} is full, and its list goes on with ${planOf(m, next)}.`, text: "Every plan in the list goes first, then their credits." });
  // Every plan is full, so the credits, its own first and then the others' in the list's order.
  const listed = [login, ...others.filter(({ at }) => at.stop?.code === "plan-window-full").map(({ l }) => l)];
  const [first, ...more] = listed.filter((l) => l.credit !== null && creditShut(l.credit) === null);
  const credits = first === undefined ? [] : [first, ...more], paid = { id: first?.id, pays: "credit" };
  const rest = more.length === 0 ? "Any other waits for the plan." : `Any other goes on with the credit of ${more.map((l) => planOf(m, l)).join(" or ")}, where it may, or waits.`;
  if (first === login) return said(paid, { steps: [["full", full], ["now", html`${leftText(credit.left)} left, on the same model`], ["later", free]], title: `${name} is full, and work goes on.`,
    text: `${takes(credit)} the credit the plan came with, where its own dollar limit fits in what is left. ${rest}` }, credits);
  if (first !== undefined) return said(paid, { steps: [["full", full], ["now", html`${planOf(m, first)}'s: ${leftText(first.credit.left)} left, on the same model`], ["later", free]], title: `${name} is full, and work goes on with the credit of ${planOf(m, first)}.`,
    text: html`Its own credit: ${kept}. ${takes(first.credit)} the credit of the next login in its list, where its own dollar limit fits in what is left. ${rest}` }, credits);
  // What opens first: a plan of the list, or a credit where its machine says when it is tried again or counts anew.
  const ends = listed.flatMap((l) => [l.quota.until, l.credit === null ? null : creditUntilOf(creditShut(l.credit), l.credit)]).filter((at) => Number.isSafeInteger(at) && at > now).sort((a, b) => a - b)[0];
  return said(null, { steps: [["full", full], ["full", kept], ["wait", ends === undefined ? "until the plan resets" : html`until ${clockHtml(ends, now)}`]], title: `${name} is full, and ${listed.length > 1 ? "no credit of its list" : "its credit"} can${listed.length > 1 ? "" : "'t"} be used.`, text: "Its jobs wait, and nothing is billed." });
}

/** `p-wpc-order`: which of the three pays for the next job, for each login that has a credit. */
export function spendOrder(v) {
  const m = loginsRead(v), own = withCredit(m);
  if (own.length === 0) return html``;
  const all = own.map((l) => ({ name: planOf(m, l), ...orderOf(m, l, v.now) })), [first, ...rest] = all;
  const more = rest.length - SMALL_CHAINS;
  return card("The plan first, then its credit, then wait", html`${chain(first.steps, `What pays for the next job on ${first.name}`, false)}<p class="tc-why"><b>${first.title}</b> ${first.text}</p>${rest.length === 0 ? null : html`<ul class="tcs">${rest.slice(0, SMALL_CHAINS).map((one) => html`<li><div><b>${one.title}</b><p>${one.text}</p></div>${chain(one.steps, `What pays for the next job on ${one.name}`, true)}</li>`)}</ul>`}${more > 0 ? note(`${plural(more, "more login")} with a credit, by the same rule.`) : null}`, { sub: "decided for each job before it starts" });
}

/** The first screen's row of each login's credit (the WorkSpendCalm card's Included credit), the one work starts on first; the rest open with it. */
export function creditRowsShort(v) {
  const m = loginsRead(v), own = withCredit(m);
  if (own.length === 0) return creditRan(numbersOf(v)) ? html`<a class="cl-more" href="#p-wspc-credit">What included credit paid</a>` : null;
  return html`${own.slice(0, 1).map((l) => {
    const { credit } = l, known = credit.left !== null, name = planOf(m, l);
    const label = known ? `Included credit of ${name}: ${spentText(credit.spent)} of ${spentText(credit.amount)} spent` : `Included credit of ${name}: what was spent is not known`;
    return html`<div class="meterrow"><span class="meterrow__l">Included credit<small>came with ${name}</small></span>${ui.meter({ value: known ? credit.spent : 0, max: Math.max(1, credit.amount), label, status: creditStatus(credit), height: 10 })}<span class="meterrow__v">${known ? spentText(credit.spent) : NOT_KNOWN} <span>/ ${spentText(credit.amount)}</span></span></div>`;
  })}<a class="cl-more" href="#p-wspc-credit">${own.length > 1 ? `${own.length - 1} more, and what pays next` : "What pays for the next job"}</a>`;
}
/** The line of The rest of it, or null where no login has a credit and none paid for a run. */
export function creditShort(v) {
  const own = withCredit(loginsRead(v));
  return own.length > 0 ? `of ${plural(own.length, "login")}, and what pays next` : creditRan(numbersOf(v)) ? "what it paid" : null;
}
/** `p-wspc-credit`: each login's credit in full, and which of its plan, its credit and a wait pays for the next job. */
export const spendCreditAll = (v) => { const all = String(spendCredit(v)); return all === "" ? html`` : html`<div class="wf-stack">${spendCredit(v)}${spendOrder(v)}</div>`; };
