/**
 * Whose plan pays for a project's jobs, on its Settings (issue #1605, the WorkLogins card's `p-wlg-set`): the login its work runs on for
 * each provider, with the words and the choice an automation's Edit tab has (automation-login.mjs). Each choice is a person's own form with
 * its own preview (`login-choose`, level `project`), which names the automations that change, those that keep a login of their own, the jobs
 * in line and the machine they go to.
 *
 * WITH ONE LOGIN OF EACH PROVIDER AND NO CHOICE THERE IS NO CARD, so a project asks nothing that has one answer. A choice in the file is always
 * shown, also of a login nobody has, so it can be taken away. A viewer reads the ids; an agent token reads no choice, here as on Connections.
 * The credit a login's plan includes is named and never changed here: that is done on Connections and on an automation.
 */
import { loginsNamed, planProviderName, titleNamed } from "../../logins-view.mjs";
import { projectStartsOf } from "../../skills-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { AUTOMATION_LOGIN_WORDS, choiceOf, providersOf } from "./automation-login.mjs";
import { canAct, changesOffered, noChangeText } from "./common.mjs";
import { ofWhat } from "./login-forms.mjs";
import { choiceLink, loginName, loginsOf, stateOf } from "./logins.mjs";
import { creditLine } from "./plan-credit-parts.mjs";
import { card, note, projectOf, props } from "./project-parts.mjs";

export const PROJECT_LOGIN_WORDS = Object.freeze({
  title: "Choose a login",
  sub: "for all of its work",
  wins: "A login chosen here wins over the default, and an automation's own choice wins over this one. A run at work keeps the login it has.",
  lost: (id) => `No machine has ${id}: its jobs wait, and are refused after ten minutes.`,
});
const W = PROJECT_LOGIN_WORDS;
const connections = (anchor, words) => html`<a class="link" href="${hrefOf("connections")}#${anchor}">${words}</a>`;

/** The logins its jobs of a provider run on where no automation says otherwise: the one it chose, on each machine that keeps it, else the defaults. */
const inUse = (m, provider, id) => (id === "" ? m.providers.find((p) => p.provider === provider)?.defaults ?? [] : loginsNamed(m, provider, id));

/** One of them in a line: whose it is, what stops it, its machine and what is left of its credit. */
function loginLine(m, login) {
  const [status, words, icon] = stateOf(m, login);
  const credit = login.credit !== null ? html` · Included credit: ${creditLine(login.credit, m.now)}` : login.creditUnsaid !== null ? " · Its included credit is not known" : null;
  return html`<p class="lgn__n"><b>${loginName(login)}</b>${status === "ok" ? null : html` ${ui.badge(status, words, { icon })}`} · kept on ${login.host ?? "a machine that is not published"}${credit}</p>`;
}

/** The automations that start its work and chose a login of their own, which this one does not change. Not said where the triggers were not read. */
function ownChoices(view, m, id) {
  const starts = projectStartsOf(view.data?.snapshot ?? null, id);
  const own = m.choices.filter((c) => (c.level === "automation" && starts?.here.includes(c.index)) || (c.level === "resident" && c.project === id));
  return [...new Map(own.map((c) => [`${c.level}:${c.index ?? c.name}`, c])).values()];
}

export function projectLogin(view) {
  const p = projectOf(view);
  if (p === null || view.role === "agent") return null;
  const rows = view.data?.snapshot?.projects?.projects, row = Array.isArray(rows) ? rows.find((one) => one?.id === p.id) ?? null : null;
  // A projects file nobody could read is said once, at the top of the page.
  if (row === null) return null;
  const m = loginsOf(view), chosen = Object.entries(row.logins ?? {});
  const frame = (body) => card({ title: W.title, sub: W.sub, end: connections("p-wce-subs", "Every login"), body });
  if (m.unread) return chosen.length === 0 ? null : frame(html`${props(chosen.map(([provider, id]) => [planProviderName(provider), html`<span class="code">${id}</span>`]))}${note(AUTOMATION_LOGIN_WORDS.unread)}`);
  const providers = providersOf(m, row);
  if (providers.length === 0) return null;
  const may = changesOffered(view);
  const pick = (provider) => {
    const label = planProviderName(provider), { id, options, hint, lost } = choiceOf(m, row, provider), at = `wps-login-${provider}`;
    const lines = lost ? html`<p class="field__err">${W.lost(id)}${may ? " Choose another." : null}</p>` : inUse(m, provider, id).map((login) => loginLine(m, login));
    if (!may) return html`<div>${props([[label, id === "" ? "Same as everyone" : lost ? options.find((o) => o.value === id).label : titleNamed(m, provider, id), hint]])}${lines}</div>`;
    return html`<form class="act" data-action="login-choose" autocomplete="off"><input type="hidden" name="level" value="project"><input type="hidden" name="project" value="${p.id}"><input type="hidden" name="provider" value="${provider}">${ui.field({ label, id: at, hint, control: ui.select({ id: at, name: "login", options, value: id, sendsEmpty: true }) })}${lines}<button class="btn btn--sm" type="submit">${ofWhat("Preview", `the login of ${label}`)}</button></form>`;
  };
  const own = ownChoices(view, m, p.id), unread = m.unreadFiles.filter((file) => file !== "projects");
  const keeps = own.length === 0 ? null : note(html`${own.map((c, i) => html`${i === 0 ? null : i === own.length - 1 ? " and " : ", "}${choiceLink(c, { first: i === 0 })}`)} ${own.length === 1 ? "has a choice of its own and keeps it" : "have choices of their own and keep them"}.`);
  const credit = m.logins.some((l) => l.credit !== null) ? note(html`Who may use an included credit is set on ${connections("p-wpc-each", "Connections")} and on an automation, not here.`) : null;
  return frame(html`<div class="lgn-f">${providers.map(pick)}</div>${note(W.wins)}${keeps}${unread.length === 0 ? null : note(`The ${listed(unread)} could not be read, so which of them chose a login of their own is not known.`)}${credit}${canAct(view) && !may ? note(noChangeText(view, "projects file")) : null}`);
}
