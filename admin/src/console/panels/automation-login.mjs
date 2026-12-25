/**
 * Whose plan pays for an automation's jobs, on its Edit tab (issues #1605 and #1606, the cards' `p-wlg-set` and `p-wpc-auto`): the login
 * it runs on for each provider, and whether it may go on with the credit that login's plan includes. A person's page alone, and each
 * choice is a form of its own with its own preview (`login-choose`, `plan-credit-use`), after the one form of the tab: a form holds no
 * other. The Limits part says the credit's state in a line and names this part.
 *
 * WITH ONE LOGIN OF EACH PROVIDER AND NO CREDIT THERE IS NO PART: nothing is asked that has one answer. A choice that is in the file is
 * always shown, also one that names a login nobody has, so it can be taken away.
 */
import { CREDIT_PROVIDERS } from "@edgehero/pi-dispatch/plan-credit";
import { creditMarkRefusal } from "../../login-plans.mjs";
import { planProviderName } from "../../logins-view.mjs";
import { capText } from "../../no-limit-words.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { loginName, loginsOf } from "./logins.mjs";
import { creditLine } from "./plan-credit-parts.mjs";

export const AUTOMATION_LOGIN_WORDS = Object.freeze({
  title: "Its login and included credit",
  credit: "Use the included credit when the plan is full",
  unread: "The logins could not be read just now, so none can be chosen here. Reload the page.",
  wins: "A login chosen here wins over its project's and over the default. A run at work keeps the login it has.",
});
const W = AUTOMATION_LOGIN_WORDS;
const connections = (words) => html`<a class="link" href="${hrefOf("connections")}#p-wpc-each">${words}</a>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;

/** The providers a choice is drawn for: every one with logins once any has two, and any the file names. */
function providersOf(m, t) {
  const several = m.providers.some((p) => p.logins.length > 1);
  return [...new Set([...(several ? m.providers.map((p) => p.provider) : []), ...Object.keys(t.logins ?? {})])];
}

/** The credits this automation's jobs can meet: of the login it chose, else of any login of the provider, since its project may choose. */
const creditsOf = (m, t) => m.logins.filter((l) => l.credit !== null && CREDIT_PROVIDERS.includes(l.provider) && (t.logins?.[l.provider] === undefined || t.logins[l.provider] === l.id));

const defaultLine = (p) => {
  if (p === undefined || p.defaults.length === 0) return "No default: the provider's API key pays";
  return p.logins.length === 1 ? "Only one login" : `The default is ${p.defaults.map((l) => l.title).join(" or ")}`;
};

/** The credit's state in one line, or null where there is nothing to say of one. */
export function automationCreditLine(view, t) {
  if (view?.role !== "operator") return null;
  const credits = creditsOf(loginsOf(view), t);
  if (credits.length === 0 && t.planCredit !== true) return null;
  const why = creditMarkRefusal({ type: t.type }, t);
  if (why !== null) return "can't use the included credit without dollars a run";
  return credits.length > 0 && credits.every((l) => l.credit.usedBy === "every") ? "goes on with the included credit when the plan is full, as every automation may" : t.planCredit === true ? "goes on with the included credit when the plan is full" : null;
}

function creditRow(view, m, t, form) {
  const credits = creditsOf(m, t);
  if (credits.length === 0 && t.planCredit !== true) return null;
  const why = creditMarkRefusal({ type: t.type }, t);
  const every = credits.length > 0 && credits.every((l) => l.credit.usedBy === "every");
  const row = (says, control) => html`<ul class="setl"><li class="setr"><span><b>${W.credit}</b><small>${says}</small></span>${control}</li></ul>`;
  const lines = (list) => list.map((l) => html`<p class="wf-sys__l">${loginName(l)}: ${creditLine(l.credit, m.now)}</p>`);
  const still = (on) => ui.switchHtml({ on, label: W.credit });
  if (every) return html`${row(why ?? html`At most ${capText(t.maxCostUsd)} a run, its own limit. ${credits.length === 1 ? "This credit is" : "These credits are"} open to every automation, so it is no choice here. ${connections("Change who may use it")}`, still(why === null))}${lines(credits)}`;
  if (why !== null) return row(why, still(false));
  const on = t.planCredit === true;
  const left = credits.length === 0 ? note(html`No login it can run on has an included credit, so its jobs wait for the plan. ${connections("Included credit")}`) : html`${lines(credits)}`;
  return html`${row(`At most ${capText(t.maxCostUsd)} a run, its own limit`, form("plan-credit-use", html`<input type="hidden" name="on" value="${on ? "false" : "true"}" data-sends-empty><button class="wf-sw${on ? " wf-sw--on" : ""}" type="submit" role="switch" aria-checked="${on ? "true" : "false"}" aria-label="${W.credit}"></button>`))}${left}`;
}

/** The part, as `{ says, body }`, or null where nothing is asked. `slot` is where the tab opens a preview. */
export function automationLoginPart(view, t, { index, pageDigest, slot }) {
  if (view?.role !== "operator" || typeof t.command === "string" || t.type === "watch") return null;
  const m = loginsOf(view);
  const chosen = Object.entries(t.logins ?? {});
  if (m.unread) return chosen.length === 0 && t.planCredit !== true ? null : { says: chosen.length === 0 ? "its included credit" : listed(chosen.map(([, id]) => id)), body: note(W.unread) };
  const providers = providersOf(m, t);
  const form = (action, fields, extra = null) => html`<form class="act" data-action="${action}" data-slot-to="${slot}" autocomplete="off"><input type="hidden" name="index" value="${String(index)}" data-type="int"><input type="hidden" name="pageDigest" value="${pageDigest}">${extra}${fields}</form>`;
  const credit = creditRow(view, m, t, form);
  if (providers.length === 0 && credit === null) return null;
  const pick = (provider) => {
    const p = m.providers.find((one) => one.provider === provider), id = t.logins?.[provider] ?? "", known = p?.logins.some((l) => l.id === id) === true, label = planProviderName(provider), at = `wae-login-${provider}`;
    const options = [{ value: "", label: "Same as everyone" }, ...(p?.logins ?? []).map((l) => ({ value: l.id, label: l.title === l.id ? l.id : `${l.title}, ${l.id}` })), ...(id !== "" && !known ? [{ value: id, label: `${id}, which ${m.partial ? "could not be read" : "no machine has"}` }] : [])];
    const lost = id !== "" && !known && !m.partial ? html`<p class="field__err">No machine has ${id}: its jobs wait, and are refused after ten minutes. Choose another.</p>` : null;
    return form("login-choose", html`${ui.field({ label, id: at, hint: defaultLine(p), control: ui.select({ id: at, name: "login", options, value: id, sendsEmpty: true }) })}${lost}<button class="btn btn--sm" type="submit">Preview</button>`, html`<input type="hidden" name="level" value="automation"><input type="hidden" name="provider" value="${provider}">`);
  };
  const names = chosen.map(([provider, id]) => m.logins.find((l) => l.provider === provider && l.id === id)?.title ?? id);
  const says = [names.length === 0 ? "the same login as everyone" : `runs on ${listed(names)}`, automationCreditLine(view, t)].filter(Boolean).join(", ");
  return { says, body: html`${providers.length === 0 ? null : html`<div class="lgn-f">${providers.map(pick)}</div>${note(W.wins)}`}${credit}` };
}
