/**
 * The forms that change a machine's logins from Connections (issue #1605, the WorkLogins card): add one, change what people read of it,
 * and the ordered list a job may go on with. Each posts the action of login-actions.mjs, which the login's own machine plans: what it
 * writes, what it refuses and why are that machine's words. Nothing typed here is kept in an address.
 *
 * A machine is offered only where its worker can do it: one of an earlier release is named with its upgrade, and one that takes no
 * requests keeps the command (docs/subscription-auth.md). `loginMachines` is the one list of them, for the credit's forms too.
 */
import { LOGIN_LIST_MAX } from "@edgehero/pi-dispatch/login-contract";
import { loginOn, machineChangesLogins, planProviderName } from "../../logins-view.mjs";
import { GOOGLE_TERMS, SUBSCRIPTION_AUTH_GUIDE } from "../../provider-help.mjs";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, deploymentUnread, hostRowOf, upgradeButton, upgradeOfferOf } from "./common.mjs";
import { authRowState } from "./subscription-auth.mjs";

/** A button that opens its own form under it, one control (bundle.css `.wl-open`). */
export const opens = (label, body, { icon = null } = {}) => html`<details class="wl-open"><summary class="btn btn--sm">${icon === null ? null : ui.icon(icon, { size: "sm" })}${label}</summary>${body}</details>`;

/** A button's words, and of what: said for who hears it alone, among others with the same words. */
export const ofWhat = (words, what) => html`${words}<span class="sr"> ${what}</span>`;

const NAME_MAX = 60;
const PLAN_MAX = 40;
const ID_MAX = 64;
const nameField = (id, value = null) => ui.field({ label: "Its name", id, hint: "What you call it, or leave it empty", control: ui.input({ id, name: "name", value, maxlength: NAME_MAX, autocomplete: "off", sendsEmpty: value !== null }) });
const planField = (id, value = null) => ui.field({ label: "Plan", id, hint: "Your own word for it, or leave it empty. It chooses nothing", control: ui.input({ id, name: "plan", value, maxlength: PLAN_MAX, autocomplete: "off", sendsEmpty: value !== null }) });

/** Edit on a login's card. With the names unread there is no form: it would take away the ones nobody could show. */
export function editLoginForm({ login, index, unread }) {
  const body = unread
    ? html`<p class="lgn__n">Its name and plan could not be read just now. Reload to change them.</p>`
    : ui.actForm({ action: "host-auth-edit", hidden: [["host", login.host], ["connection", login.id]], label: ofWhat("Preview the change", `of ${login.title}`), fields: html`<div class="lgn-f">${nameField(`lgn-name-${index}`, login.name ?? "")}${planField(`lgn-plan-${index}`, login.plan ?? "")}</div>` });
  return opens("Edit", body);
}

/** The machines that run, as `{ can, older, cannot }`: whose worker changes its logins from here, is of an earlier release, takes no requests. */
export function loginMachines(view) {
  const rows = (Array.isArray(view?.data?.snapshot?.hostBudgets) ? view.data.snapshot.hostBudgets : []).filter((row) => typeof row?.name === "string" && row.name !== "");
  const out = { can: [], older: [], cannot: [] };
  for (const { name } of rows) {
    const row = hostRowOf(view, name);
    out[machineChangesLogins(row) === false ? "older" : ["ok", "unknown"].includes(authRowState(view, name)) ? "can" : "cannot"].push(name);
  }
  return out;
}

/** The machines a form leaves out, each with why and what to do. */
export function machinesLeftOut(view, { older, cannot }) {
  return html`${older.map((host) => { const offer = upgradeOfferOf(view, hostRowOf(view, host)); return html`<p class="lgn__n">${host} is not in the list: its worker is of an earlier release.</p>${offer ? upgradeButton(view, host, offer.to, { cls: "lgn__n" }) : null}`; })}${cannot.length === 0 ? null : html`<p class="lgn__n">${listed(cannot)} ${cannot.length === 1 ? "takes" : "take"} no requests from this console: use pi-dispatch auth on that machine.</p>`}`;
}

/** One choice of a few, sent under `key`; with `sent: false` it only picks which part of the form is sent (`data-with`). */
export const choiceOf = (key, label, options, value, { sent = true } = {}) => html`<div class="seg" role="radiogroup" aria-label="${label}">${options.map(([v, words]) => html`<label><input type="radio" name="${key}"${sent ? html` data-key="${key}"` : null} value="${v}"${v === value ? html` checked` : null}>${words}</label>`)}</div>`;
const PROVIDERS = Object.freeze(["anthropic", "openai", "google-ai-ultra"]);

/**
 * Add a login: which provider and which machine, an id for good, and what you call it. It is added signed out; its card then has Sign in,
 * and says whether it is an account that is here already. Google's needs a client and a person's word on its terms.
 */
export function addLoginForm(view, m) {
  if (!canAct(view) || deploymentUnread(view)) return null;
  const machines = loginMachines(view);
  if (machines.can.length === 0) return machines.older.length + machines.cannot.length === 0 ? null : opens("Add a login", html`<div>${machinesLeftOut(view, machines)}</div>`, { icon: "plus" });
  const google = m.logins.filter((login) => login.provider === "google-ai-ultra" && login.host !== null);
  const picked = m.providers[0]?.provider ?? "anthropic";
  const only = (provider, body) => html`<div data-with="${provider}" data-shown-with="${provider}"${provider === picked ? null : html` hidden`}>${body}</div>`;
  const fields = html`<p class="wf-sys__l">Its provider</p>${choiceOf("provider", "Its provider", PROVIDERS.map((p) => [p, planProviderName(p)]), picked)}<div class="lgn-f lgn-c">${ui.field({ label: "The machine that keeps it", id: "lgn-add-host", hint: "Its jobs run there", control: ui.select({ id: "lgn-add-host", name: "host", options: machines.can, value: machines.can.includes(view.data?.snapshot?.doctorSelf) ? view.data.snapshot.doctorSelf : machines.can[0] }) })}${ui.field({ label: "Its id", id: "lgn-add-id", hint: "Short, such as claude-own. Everybody reads it, and it stays", control: ui.input({ id: "lgn-add-id", name: "connection", maxlength: ID_MAX, autocomplete: "off", spellcheck: false, required: true }) })}${nameField("lgn-add-name")}${planField("lgn-add-plan")}</div>${only("google-ai-ultra", html`<div class="lgn-f">${ui.field({ label: "Which client signs it in", id: "lgn-add-client", hint: "pi says Google approved its client for pi only", control: ui.select({ id: "lgn-add-client", name: "client", options: [{ value: "", label: "Choose one" }, { value: "pi", label: "pi's client" }, ...google.map((login) => ({ value: login.id, label: `the client of ${login.title}, on ${login.host}` }))] }) })}</div><p class="lgn__n">${GOOGLE_TERMS.text} ${ui.outLink({ href: GOOGLE_TERMS.url, label: GOOGLE_TERMS.label })}</p><label class="wf-check lgn-c"><input type="checkbox" name="terms"> I read these terms, and I accept them</label>`)}`;
  return opens("Add a login", html`<div class="lgn-new" data-slot-here>${ui.actForm({ action: "host-auth-add", label: "Preview the login", fields })}${machinesLeftOut(view, machines)}<p class="lgn__n">It is added signed out, and no work uses it yet. Sign in is then on its card.</p></div>`, { icon: "plus" });
}

// ---- going on with the next login ----------------------------------------------------------------------------------------------

/** What each provider's own page says of several accounts, and the link to it. A person reads that page, not this line. */
export const NEXT_TERMS = Object.freeze({
  anthropic: Object.freeze({ text: "Anthropic's usage policy forbids making several accounts to get around its guardrails.", links: [["https://www.anthropic.com/legal/aup", "Usage policy"], ["https://www.anthropic.com/legal/consumer-terms", "Consumer terms"]] }),
  openai: Object.freeze({ text: "OpenAI's terms forbid getting around rate limits.", links: [["https://openai.com/policies/terms-of-use/", "Terms of use"]] }),
  "google-ai-ultra": Object.freeze({ text: "Read what Google's terms say of more than one account.", links: [[GOOGLE_TERMS.url, GOOGLE_TERMS.label]] }),
});
export const NEXT_WORDS = Object.freeze({
  title: "Go on with the next login",
  sub: "its own second step, off from the start",
  help: Object.freeze({ what: "The next login", body: "When a login is at its plan's limit, new jobs can go on with another login of the same provider, in an order you give. It is off until a person turns it on for a machine.", docs: "docs/subscription-auth.md#going-on-with-the-next-login" }),
  takes: "a job that has not started.",
  keeps: "a run at work, a run that goes on after an answer, and one that recovers.",
});

/** How full a login is, in the few words of an ordered list. */
function shortState(m, login) {
  if (login === undefined) return "its state is not known";
  if (login.state !== "connected") return login.state === "disconnected" ? "signed out" : login.state === "other-host" ? `kept on ${login.host}` : "needs a look on its card";
  if (login.quota.state === "exhausted") return login.quota.until === null ? "full, reset not known" : login.quota.until > m.now ? html`full until ${clockHtml(login.quota.until, m.now)}` : "signed in, and its limit has passed";
  const five = login.quota.windows.find((w) => w.window === "five-hour" && w.scope === "account");
  return five?.usedPercent == null ? "its use is not known" : `${five.usedPercent}% of its 5 hours`;
}

/** Every machine and provider with something to say of a list: two logins in its file, a list, or one login while others keep more. */
const listsOf = (m) => Object.entries(m.machines).flatMap(([host, machine]) => m.providers.filter((p) => p.logins.length > 1 || Object.hasOwn(machine?.next ?? {}, p.provider)).flatMap((p) => {
  const here = Object.entries(machine?.logins ?? {}).filter(([, login]) => login.provider === p.provider).map(([id]) => id);
  return here.length === 0 ? [] : [{ host, provider: p.provider, label: p.label, here, on: m.next.find((n) => n.host === host && n.provider === p.provider)?.ids ?? null, missing: p.logins.filter((login) => !here.includes(login.id)) }];
}));

export function nextLogins(view, m) {
  if (m.agent || m.unread) return null;
  // A machine that can have no list yet is a person's to change, so only an operator is told what it takes.
  const lists = listsOf(m).filter((l) => l.on !== null || l.here.length > 1 || view?.role === "operator");
  if (lists.length === 0) return null;
  const act = canAct(view) && !deploymentUnread(view), can = loginMachines(view).can;
  const one = ({ host, provider, label, here, on, missing }, at) => {
    const order = [...(on ?? []), ...here.filter((id) => !(on ?? []).includes(id))].slice(0, LOGIN_LIST_MAX);
    const at_ = (id) => loginOn(m, host, provider, id), named = (id) => at_(id)?.title ?? id;
    const state = html`<ul class="setl"><li class="setr"><span><b>${label} on ${host}</b><small>${on === null ? "Off. A job whose login is full goes on with no other" : html`On: ${on.map(named).join(", then ")}`}</small></span><div>${on === null ? ui.badge("idle", "Off") : ui.badge("ok", "On")}</div></li></ul>`;
    const by = missing.length === 0 || view?.role !== "operator" ? null : html`<p class="wf-sys__l">${host}'s file does not name ${missing.length === 1 ? missing[0].title : `${missing.length} other logins of ${label}`}, so it can't go on with ${missing.length === 1 ? "it" : "them"}. ${ui.outLink({ href: `${SUBSCRIPTION_AUTH_GUIDE.split("#")[0]}#going-on-with-the-next-login`, label: "How to add it" })}</p>`;
    if (here.length < 2 || !act || !can.includes(host)) return html`<div>${state}${by}${act && here.length >= 2 && !can.includes(host) ? html`<p class="wf-sys__l">${host}'s worker takes no change of this from here.</p>` : null}</div>`;
    const rows = order.map((id, i) => html`<li><span class="lgw__n">${i + 1}</span><span><label class="wf-check"><input type="checkbox" name="logins" data-in-list="logins" value="${id}"${on === null || on.includes(id) ? html` checked` : null}> ${named(id)}</label><small>${shortState(m, at_(id))}</small></span><button type="button" class="btn btn--ghost btn--sm" data-order-move="up">Move up<span class="sr"> ${named(id)}</span></button></li>`);
    const terms = NEXT_TERMS[provider];
    return html`<div class="lgn2"><div>${state}${on === null ? null : ui.actForm({ action: "host-auth-next", hidden: [["host", host], ["provider", provider]], label: ofWhat("Take the list away", `of ${label} on ${host}`), kind: ["sm"], fields: html`<input type="hidden" name="logins" value="" data-sends-empty>` })}<ul class="lgn-list"><li><b>Takes the next login:</b> ${NEXT_WORDS.takes}</li><li><b>Keeps its login:</b> ${NEXT_WORDS.keeps}</li></ul>${by}</div><div>${ui.banner({ status: "attention", sm: true, title: "Read this plan's terms first", body: html`${terms.text} A provider may close accounts for it. ${terms.links.map(([href, words], i) => html`${i === 0 ? null : " "}${ui.outLink({ href, label: words })}`)}` })}${ui.actForm({ action: "host-auth-next", hidden: [["host", host], ["provider", provider]], label: ofWhat("Preview the change", `of the list of ${label} on ${host}`), icon: "eye", fields: html`<ol class="lgo" data-order="${at}">${rows}</ol><label class="wf-check lgn-c"><input type="checkbox" name="terms"> I read the terms of these plans, and they allow this</label>` })}</div></div>`;
  };
  return wfCard({ title: NEXT_WORDS.title, help: NEXT_WORDS.help, sub: m.next.length === 0 ? NEXT_WORDS.sub : `on for ${listed(m.next.map((n) => `${planProviderName(n.provider)} on ${n.host}`))}`, body: html`${lists.map(one)}` });
}
