/**
 * Whose plan pays for an automation's jobs, on its Edit tab (issues #1605 and #1606, the cards' `p-wlg-set` and `p-wpc-auto`): the login
 * it runs on for each provider, and whether it may go on with the credit that login's plan includes. A person's page alone, and each
 * choice is a form of its own with its own preview (`login-choose`, `plan-credit-use`), after the one form of the tab: a form holds no
 * other. The Limits part says the credit's state in a line and names this part.
 *
 * WITH ONE LOGIN OF EACH PROVIDER AND NO CREDIT THERE IS NO PART: nothing is asked that has one answer. A choice that is in the file is
 * always shown, also one that names a login nobody has, so it can be taken away.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { creditMarkRefusal } from "../../login-plans.mjs";
import { apartWords, automationOfRow, loginReach, MODELS_UNREAD, pastPlanWords, unsaidWords } from "../../login-reach.mjs";
import { loginsNamed, planProviderName, titleNamed } from "../../logins-view.mjs";
import { capText } from "../../no-limit-words.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { ofWhat } from "./login-forms.mjs";
import { loginName, loginsOf } from "./logins.mjs";
import { creditLine } from "./plan-credit-parts.mjs";

export const AUTOMATION_LOGIN_WORDS = Object.freeze({
  title: "Its login and included credit",
  credit: "Use the included credit when the plan is full",
  unread: "The logins could not be read just now, so none can be chosen here. Reload the page.",
  wins: "A login chosen here wins over its project's and over the default. A run at work keeps the login it has.",
  always: "A login chosen here wins over its project's and over the default, and must be on its own machine. An always-on automation never uses an included credit.",
});
const W = AUTOMATION_LOGIN_WORDS;
const connections = (words) => html`<a class="link" href="${hrefOf("connections")}#p-wpc-each">${words}</a>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;

/** The providers a choice is drawn for: every one with logins once any has two to choose from, and any the file names. */
export function providersOf(m, t) {
  const several = m.providers.some((p) => new Set(p.logins.map((l) => l.id)).size > 1);
  return [...new Set([...(several ? m.providers.map((p) => p.provider) : []), ...Object.keys(t.logins ?? {})])];
}

const defaultLine = (p) => {
  if (p === undefined || p.defaults.length === 0) return "No default: the provider's API key pays";
  return p.logins.length === 1 ? "Only one login" : `The default is ${[...new Set(p.defaults.map((l) => l.title))].join(" or ")}`;
};

/**
 * The credits this automation's jobs can spend, by the worker's own rules (login-reach.mjs), each with its login as this page names it:
 * `set` those a machine has, `open` the ones of them spent whatever the switch says, and `doubt` what could not be told.
 */
function creditsOf(view, m, t) {
  const files = view.data?.snapshot?.projects, projects = Array.isArray(files?.projects) ? files.projects : files?.missing === true || files?.unset === true ? [] : null;
  // What the deployment runs on where the file names no model: only from a `.env` and settings that were read, or it stays not known.
  const editor = view.data?.triggerEditor, d = (editor?.settingsProblem ?? editor?.forgeProblem ?? null) === null ? editor?.defaults : null;
  const deployment = typeof d?.provider === "string" ? { provider: d.provider, model: d.model, allowedModels: Array.isArray(d.models) ? d.models : null } : null;
  const reach = loginReach({ status: view.data?.snapshot?.subscriptionAuth, ...automationOfRow(t), projects, deployment });
  if (reach === null) return null;
  const all = [...reach.credits, ...reach.extra], nameOne = (one) => ({ ...one, login: m.logins.find((l) => l.provider === one.provider && l.id === one.id && l.host === one.host) ?? { id: one.id, name: null, title: one.id }, twice: all.some((other) => other.id === one.id && other.host !== one.host) });
  const named = reach.credits.map(nameOne), extra = reach.extra.map(nameOne);
  const set = named.filter((one) => one.credit !== null), unsaid = named.filter((one) => one.unsaid !== null);
  return { ...reach, extra, never: apartWords(reach), named, set, unsaid, open: set.filter((one) => one.open), doubt: unsaid.length > 0 || reach.lost.length > 0 || reach.projectsUnread || reach.modelsUnread };
}
const nameHtml = ({ login, host, twice }) => html`${loginName(login)}${twice ? ` on ${host}` : null}`;
const nameText = ({ login, host, twice }) => `${login.title}${twice ? ` on ${host}` : ""}`;
/** Whether there is anything to say of a credit: one it can spend, its mark, or a login whose machine is away. */
const saysCredit = (c, t) => c !== null && (c.set.length > 0 || c.extra.some((one) => one.credit !== null) || c.never !== null || t.planCredit === true || c.unsaid.some((one) => one.unsaid === "away"));

/** The credit's state in one line, or null where there is nothing to say of one; what goes past the plan before it is said first. */
export function automationCreditLine(view, t) {
  if (view?.role !== "operator") return null;
  const c = creditsOf(view, loginsOf(view), t);
  if (!saysCredit(c, t)) return null;
  if (c.extra.length > 0) {
    const past = `goes past a full plan on paid extra usage of ${listed(c.extra.map(nameText))}, up to $${formatMicros(Math.max(...c.extra.map((one) => one.upTo)))} a job`;
    return c.set.length + c.unsaid.length === 0 ? past : `${past}, and else ${creditWords(c, t) ?? "waits for the plan"}`;
  }
  return creditWords(c, t);
}
function creditWords(c, t) {
  if (creditMarkRefusal({ type: t.type }, t) !== null) return "can't use the included credit without dollars a run";
  if (c.never !== null && c.set.length === 0) return "can't use the included credit with models of more than one provider";
  if (c.open.length > 0 && c.open.length === c.set.length && !c.doubt && c.never === null) return "goes on with the included credit when the plan is full, as every automation may";
  if (t.planCredit === true) return c.set.length > 0 ? `goes on with the included credit${c.doubt || c.never !== null ? ` of ${listed(c.set.map(nameText))}` : ""} when the plan is full` : c.doubt ? "may use an included credit, which is not known now" : "may use an included credit, and its logins have none";
  return c.open.length > 0 ? `goes on with the included credit of ${listed(c.open.map(nameText))} when the plan is full` : null;
}

/** In which order it goes on where a list of next logins is on for it, over the credits it uses now. */
const orderNotes = (c, used) => c.lists.map((list) => {
  const paid = [{ id: list.from, host: list.host }, ...list.to].flatMap((at) => used.filter((one) => one.provider === list.provider && one.id === at.id && one.host === at.host));
  return paid.length === 0 ? null : note(html`A list of next logins is on for ${planProviderName(list.provider)} on ${list.host}: every plan in it goes first, then the ${paid.length === 1 ? "credit" : "credits"} of ${listed(paid.map(nameText))}${paid.length > 1 ? ", in this order" : null}.`);
});

function creditRow(view, m, t, form) {
  const c = creditsOf(view, m, t);
  if (!saysCredit(c, t)) return null;
  const why = creditMarkRefusal({ type: t.type }, t), on = t.planCredit === true;
  const past = c.extra.map((one) => note(html`<b>${nameHtml(one)}</b>: ${pastPlanWords(one)}.`));
  const row = (says, control) => html`${past}<ul class="setl"><li class="setr"><span><b>${W.credit}</b><small>${says}</small></span>${control}</li></ul>`;
  const still = (is) => ui.switchHtml({ on: is, label: W.credit });
  // Without dollars a run nothing is set aside, so no credit is spent, whoever it is open to.
  if (why !== null) return row(why, still(false));
  // Nothing it may call is one provider's alone, so no credit pays: a mark that is there can be taken off.
  const mark = form("plan-credit-use", html`<input type="hidden" name="on" value="${on ? "false" : "true"}" data-sends-empty><button class="wf-sw${on ? " wf-sw--on" : ""}" type="submit" role="switch" aria-checked="${on ? "true" : "false"}" aria-label="${W.credit}"></button>`);
  if (c.never !== null && c.set.length === 0) return row(`${c.never}.`, on ? mark : still(false));
  const most = `At most ${capText(t.maxCostUsd)} a run, its own limit`;
  const line = (one, more = null) => html`<p class="wf-sys__l">${nameHtml(one)}: ${creditLine(one.credit, m.now)}${more}</p>`;
  if (c.open.length > 0 && c.open.length === c.set.length && !c.doubt && c.never === null) return html`${row(html`${most}. ${c.set.length === 1 ? "This credit is" : "These credits are"} open to every automation, so it is no choice here. ${connections("Change who may use it")}`, still(true))}${c.set.map((one) => line(one))}${orderNotes(c, c.set)}`;
  // What each credit does whatever the switch says stands with it, so an off switch never reads as "nothing is spent".
  const each = c.set.map((one) => line(one, c.open.length === 0 ? null : one.open ? ". Used with this off too: it is open to every automation" : ". Used only with this on"));
  const unknown = [...c.unsaid.map((one) => note(html`${nameHtml(one)}: not known, ${unsaidWords(one)}`)), ...c.lost.map(({ id }) => note(html`<span class="code">${id}</span>: not known, since not every machine could be read`)), ...(c.modelsUnread ? [note(`${MODELS_UNREAD}.`)] : []), ...(c.projectsUnread ? [note("Its project may have chosen another login: the projects could not be read.")] : [])];
  const change = c.open.length === 0 ? null : note(connections("Change who may use a credit"));
  const none = c.set.length > 0 || c.doubt || c.extra.length > 0 ? null : note(html`No login it can run on has an included credit, so there is none to use. ${connections("Included credit")}`);
  return html`${row(most, mark)}${each}${c.never === null ? null : note(`${c.never}.`)}${unknown}${orderNotes(c, on ? c.set : c.open)}${change}${none}`;
}

/**
 * The choice of one provider's login, as a select has it: `{ id, options, hint, lost }`, `id` the one the file names or "", `lost` the word that
 * no machine has it. One id is one choice, whichever machines keep a login of it: work that chooses it runs on any of them.
 */
export function choiceOf(m, t, provider) {
  const p = m.providers.find((one) => one.provider === provider), id = t.logins?.[provider] ?? "", known = p?.logins.some((l) => l.id === id) === true;
  const ids = [...new Set((p?.logins ?? []).map((l) => l.id))];
  const optionOf = (one) => { const title = titleNamed(m, provider, one), hosts = loginsNamed(m, provider, one).map((l) => l.host); return { value: one, label: `${title === one ? one : `${title}, ${one}`}${hosts.length > 1 ? `, on ${listed(hosts)}` : ""}` }; };
  const options = [{ value: "", label: "Same as everyone" }, ...ids.map(optionOf), ...(id !== "" && !known ? [{ value: id, label: `${id}, which ${m.partial ? "could not be read" : "no machine has"}` }] : [])];
  return { id, options, hint: defaultLine(p), lost: id !== "" && !known && !m.partial };
}
/**
 * The login of an always-on automation (issue #1605), for its one form: a row for each provider there is a choice of, `[label, select]`, and
 * the words under them; null with one login of each provider and none chosen. It has no included credit: an always-on automation spends none.
 */
export function residentLoginRows(view, entry, selectOf) {
  const m = loginsOf(view);
  if (m.unread) return Object.keys(entry.logins ?? {}).length === 0 ? null : { rows: [], says: `on ${listed(Object.values(entry.logins))}`, note: W.unread };
  const providers = providersOf(m, entry);
  if (providers.length === 0) return null;
  const chosen = Object.entries(entry.logins ?? {});
  // It runs on the one machine its entry names, so a login another machine keeps pays for none of its calls.
  const away = (provider, id) => id !== "" && !m.partial && !loginsNamed(m, provider, id).some((l) => l.host === entry.worker);
  return {
    rows: providers.map((provider) => { const c = choiceOf(m, entry, provider); return [planProviderName(provider), html`${selectOf(provider, c)}${c.lost ? html`<p class="field__err">No machine has ${c.id}: its models do not start. Choose another.</p>` : away(provider, c.id) ? html`<p class="field__err">${entry.worker}, its machine, does not have ${c.id}: its models do not start there. Choose another.</p>` : html`<small class="ae-why">${c.hint}</small>`}`]; }),
    says: chosen.length === 0 ? null : `on ${listed(chosen.map(([provider, id]) => titleNamed(m, provider, id)))}`, note: W.always,
  };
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
    const label = planProviderName(provider), at = `wae-login-${provider}`, { id, options, hint, lost: gone } = choiceOf(m, t, provider);
    const lost = gone ? html`<p class="field__err">No machine has ${id}: its jobs wait, and are refused after ten minutes. Choose another.</p>` : null;
    return form("login-choose", html`${ui.field({ label, id: at, hint, control: ui.select({ id: at, name: "login", options, value: id, sendsEmpty: true }) })}${lost}<button class="btn btn--sm" type="submit">${ofWhat("Preview", `the login of ${label}`)}</button>`, html`<input type="hidden" name="level" value="automation"><input type="hidden" name="provider" value="${provider}">`);
  };
  const names = chosen.map(([provider, id]) => titleNamed(m, provider, id));
  const says = [names.length === 0 ? "the same login as everyone" : `runs on ${listed(names)}`, automationCreditLine(view, t)].filter(Boolean).join(", ");
  return { says, body: html`${providers.length === 0 ? null : html`<div class="lgn-f">${providers.map(pick)}</div>${note(W.wins)}`}${credit}` };
}
