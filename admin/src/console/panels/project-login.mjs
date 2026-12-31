/**
 * Whose plan pays for a project's jobs, on its Settings (issue #1605, the WorkLoginsCalm card's `p-wlg-set`): the login its work runs on for
 * each provider, with the words and the choice an automation's Edit tab has (automation-login.mjs). Each choice is a person's own form with
 * its own preview (`login-choose`, level `project`), which names the automations that change, those that keep a login of their own, the jobs
 * in line and the machine they go to.
 *
 * WITH ONE LOGIN OF EACH PROVIDER AND NO CHOICE THERE IS NO CARD, so a project asks nothing that has one answer. A choice in the file is always
 * shown, also of a login nobody has, so it can be taken away. A viewer reads the ids; an agent token reads no choice, here as on Connections.
 * The credit a login's plan includes is named and never changed here: that is done on Connections and on an automation.
 */
import { groupOf, loginsNamed, planProviderName } from "../../logins-view.mjs";
import { limitsAfter } from "../../login-plans.mjs";
import { choiceParts, choiceWord } from "../../login-words.mjs";
import { projectStartsOf } from "../../skills-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { AUTOMATION_LOGIN_WORDS, choiceFault, choiceFields, choiceNames, choiceOf, providersOf, groupUnread } from "./automation-login.mjs";
import { changesOffered } from "./common.mjs";
import { ofWhat } from "./login-forms.mjs";
import { choiceLink, loginName, loginsOf, stateOf } from "./logins.mjs";
import { creditLine } from "./plan-credit-parts.mjs";
import { card, note, projectOf, props } from "./project-parts.mjs";

export const PROJECT_LOGIN_WORDS = Object.freeze({
  title: "Choose a login",
  sub: "for all of its work",
  help: Object.freeze({ what: "Which login wins", docs: "docs/subscription-auth.md#only-this-login", body: "A login chosen here wins over the default, and an automation's own choice wins over this one. Only this login, or a group, holds its automations too: they can use fewer of those logins and no other. A run at work keeps the login it has." }),
  wins: "An automation's own choice wins over this one.",
  winsElse: "Without a limit, an automation's own choice wins.",
  holds: (label, group) => (group ? `Its automations can use no ${label} login outside the group.` : `Its automations can use no other ${label} login.`),
  lost: (id) => `No machine has ${id}: its jobs wait, and are refused after ten minutes.`,
  gone: (name) => `There is no group ${name} for it: its jobs are refused.`,
});
const W = PROJECT_LOGIN_WORDS;
const only = (map, provider) => (Object.hasOwn(map ?? {}, provider) ? { [provider]: map[provider] } : undefined);
const connections = (anchor, words) => html`<a class="link" href="${hrefOf("connections-subscriptions")}#${anchor}">${words}</a>`;

/** The logins its jobs of a provider run on where no automation says otherwise: the one it chose, on each machine that keeps it, else the defaults. */
const inUse = (m, provider, c, groups) => (c.group !== null ? (groupOf(groups, c.group, provider)?.logins ?? []).flatMap((id) => loginsNamed(m, provider, id)) : c.id === "" ? m.providers.find((p) => p.provider === provider)?.defaults ?? [] : loginsNamed(m, provider, c.id));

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
  const m = loginsOf(view), chosen = [...new Set([...Object.keys(row.logins ?? {}), ...Object.keys(row.onlyLogins ?? {})])], groups = view.data?.snapshot?.triggers?.loginGroups ?? {}, groupsUnread = m.groupsUnread === true;
  const nameAt = (provider) => choiceNames(m, { logins: only(row.logins, provider), onlyLogins: only(row.onlyLogins, provider) })[0] ?? "Same as everyone";
  const frame = (body) => card({ title: W.title, help: W.help, sub: W.sub, end: connections("p-wlgc-each", "Every login"), body });
  if (m.unread) return chosen.length === 0 ? null : frame(html`${props(chosen.map((provider) => [planProviderName(provider), html`<span class="code">${nameAt(provider)}</span>`]))}${note(AUTOMATION_LOGIN_WORDS.unread)}`);
  const providers = providersOf(m, row);
  if (providers.length === 0) return null;
  const may = changesOffered(view), heldTo = (provider) => { const held = choiceParts(choiceWord(row, provider)); return held.group !== null ? "group" : held.only ? "login" : null; };
  const pick = (provider) => {
    const label = planProviderName(provider), c = choiceOf(m, row, provider, { groups }), { id, options, hint, lost } = c, at = `wps-login-${provider}`;
    const lines = lost ? html`<p class="field__err">${W.lost(id)}${may ? " Choose another." : null}</p>` : c.unread ? note(groupUnread(c.group)) : c.gone ? html`<p class="field__err">${W.gone(c.group)}${may ? " Choose another." : null}</p>` : c.away || c.noFile ? html`<p class="field__err">${choiceFault(c, label)}${may ? " Choose another." : null}</p>` : inUse(m, provider, c, groups).map((login) => loginLine(m, login));
    const holds = heldTo(provider) === null || c.gone || c.noFile ? null : note(W.holds(label, heldTo(provider) === "group"));
    if (!may) return html`<div>${props([[label, lost ? `${c.only ? "only " : ""}${options.find((o) => o.value === id).label}` : nameAt(provider), hint]])}${lines}${holds}</div>`;
    return html`<form class="act" data-action="login-choose" autocomplete="off"><input type="hidden" name="level" value="project"><input type="hidden" name="project" value="${p.id}"><input type="hidden" name="provider" value="${provider}">${choiceFields(c, { at, label })}${lines}${holds}<button class="btn btn--sm" type="submit">${ofWhat("Preview", `the login of ${label}`)}</button></form>`;
  };
  // An own choice that the project now leaves out starts nothing: that one does not "keep" its login.
  // Which of the two it is can't be said where the project's group could not be read.
  const all = ownChoices(view, m, p.id).filter((c) => !groupsUnread || heldTo(c.provider) !== "group"), leaves = (c) => {
    const word = choiceWord(row, c.provider), held = choiceParts(word);
    if ((!held.only && held.group === null) || c.unknown) return false;
    const own = { logins: c.group === null ? { [c.provider]: c.login } : undefined, onlyLogins: c.group !== null ? { [c.provider]: c.group } : c.only ? { [c.provider]: true } : undefined };
    return limitsAfter({ automation: own, project: row, groups, provider: c.provider, whose: "it" }).refusal !== undefined;
  };
  const own = all.filter((c) => !leaves(c)), shut = all.filter(leaves), unread = m.unreadFiles.filter((file) => file !== "projects");
  const keeps = own.length === 0 ? null : note(html`${own.map((c, i) => html`${i === 0 ? null : i === own.length - 1 ? " and " : ", "}${choiceLink(c, { first: i === 0 })}`)} ${own.length === 1 ? "has a choice of its own and keeps it" : "have choices of their own and keep them"}.`);
  const out = shut.length === 0 ? null : html`<p class="field__err">${shut.map((c, i) => html`${i === 0 ? null : i === shut.length - 1 ? " and " : ", "}${choiceLink(c, { first: i === 0 })}`)} chose a login that is left out here: ${shut.length === 1 ? "its" : "their"} jobs are refused before they start.</p>`;
  const credit = m.logins.some((l) => l.credit !== null) ? note(html`Who may use an included credit is set on ${connections("p-wlgc-credit", "Subscriptions")} and on an automation, not here.`) : null;
  // A limit is said at the provider it is of, and what holds where there is none under them all. The whole rule is behind the card's question mark.
  const free = providers.filter((provider) => heldTo(provider) === null).length, wins = free === 0 ? null : note(free === providers.length ? W.wins : W.winsElse);
  return frame(html`<div class="lgn-f">${providers.map(pick)}</div>${wins}${out}${keeps}${unread.length === 0 ? null : note(`The ${listed(unread)} could not be read, so which of them chose a login of their own is not known.`)}${credit}`);
}
