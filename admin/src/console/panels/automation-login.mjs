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
import { projectsOfEntry } from "../../login-holds.mjs";
import { groupNames } from "../../login-how.mjs";
import { creditMarkRefusal, leftOutLine, limitsAfter } from "../../login-plans.mjs";
import { choiceParts, choiceWord, groupChoice } from "../../login-words.mjs";
import { apartWords, automationOfRow, creditsUsed, groupsRead, loginReach, mayCall, MODELS_UNREAD, pastPlanWords, runsNoModel, unsaidWords } from "../../login-reach.mjs";
import { groupOf, loginsNamed, planProviderName, titleNamed } from "../../logins-view.mjs";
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
  credit: "Go on with the plan's credit when the plan is full",
  unread: "The logins could not be read just now, so none can be chosen here. Reload the page.",
  wins: "A login chosen here wins over the default and over its project's, unless the project allows only some. A run at work keeps the login it has.",
  only: "Only this login",
  onlyWhy: "When its plan is full, the work waits. No other login pays for it.",
  always: "A login chosen here wins over the default, and over its project's where the project allows it. It must be on its own machine, and no included credit pays.",
});
const W = AUTOMATION_LOGIN_WORDS;
const connections = (words) => html`<a class="link" href="${hrefOf("connections-subscriptions")}#p-wlgc-credit">${words}</a>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;

/** The providers a choice is drawn for: every one with logins once any has two to choose from, and any the file names. */
export function providersOf(m, t) {
  const several = m.providers.some((p) => new Set(p.logins.map((l) => l.id)).size > 1);
  return [...new Set([...(several ? m.providers.map((p) => p.provider) : []), ...Object.keys(t.logins ?? {}), ...Object.keys(t.onlyLogins ?? {})])];
}

const defaultLine = (p) => {
  if (p === undefined || p.defaults.length === 0) return "No default: the provider's API key pays";
  return p.logins.length === 1 ? "Only one login" : `The default is ${[...new Set(p.defaults.map((l) => l.title))].join(" or ")}`;
};

/** What every question about an automation's logins is asked with, as this page read it: its row in the file's shape, the projects (null where they were not read), the deployment's own models and the groups. */
export function askedOfLogins(view, t) {
  const files = view.data?.snapshot?.projects, projects = Array.isArray(files?.projects) ? files.projects : files?.missing === true || files?.unset === true ? [] : null;
  // What the deployment runs on where the file names no model: only from a `.env` and settings that were read, or it stays not known.
  const editor = view.data?.triggerEditor, d = (editor?.settingsProblem ?? editor?.forgeProblem ?? null) === null ? editor?.defaults : null;
  const deployment = typeof d?.provider === "string" ? { provider: d.provider, model: d.model, allowedModels: Array.isArray(d.models) ? d.models : null, ...(editor.capUsd === undefined ? {} : { maxCostUsd: editor.capUsd }) } : null;
  return { status: view.data?.snapshot?.subscriptionAuth, ...automationOfRow(t), projects, deployment, groups: groupsRead(view.data?.snapshot?.triggers) };
}
/**
 * The credits this automation's jobs can spend, by the worker's own rules (login-reach.mjs), each with its login as this page names it:
 * `set` those a machine has, `open` the ones of them spent whatever the switch says, and `doubt` what could not be told.
 */
function creditsOf(view, m, t) {
  const asked = askedOfLogins(view, t), reach = loginReach(asked), { projects } = asked;
  if (reach === null) return null;
  const all = [...reach.credits, ...reach.extra], nameOne = (one) => ({ ...one, login: m.logins.find((l) => l.provider === one.provider && l.id === one.id && l.host === one.host) ?? { id: one.id, name: null, title: one.id }, twice: all.some((other) => other.id === one.id && other.host !== one.host) });
  const named = reach.credits.map(nameOne), extra = reach.extra.map(nameOne);
  // Held to a group nobody could read, which login it runs on is not known, so neither is whose credit it can spend. A group of a provider that no job of it calls holds none of its credits (issue #1844).
  const held = [t, ...projectsOfEntry(automationOfRow(t), projects ?? [])], groupsUnread = m.groupsUnread === true && held.some((level) => Object.entries(level?.onlyLogins ?? {}).some(([provider, only]) => typeof only === "string" && mayCall(asked.run, asked.deployment, provider)));
  const set = named.filter((one) => one.credit !== null), unsaid = named.filter((one) => one.unsaid !== null);
  return { ...reach, groupsUnread, extra, never: apartWords(reach), named, set, unsaid, open: set.filter((one) => one.open), doubt: unsaid.length > 0 || reach.lost.length > 0 || reach.projectsUnread || reach.modelsUnread || groupsUnread };
}
const nameHtml = ({ login, host, twice }) => html`${loginName(login)}${twice ? ` on ${host}` : null}`;
const nameText = ({ login, host, twice }) => `${login.title}${twice ? ` on ${host}` : ""}`;
/** Whether there is anything to say of a credit: one it can spend, its own word, or a login whose machine is away. */
const saysCredit = (c, t) => c !== null && (c.set.length > 0 || c.extra.length > 0 || c.never !== null || typeof t.planCredit === "boolean" || c.unsaid.some((one) => one.unsaid === "away"));
const wordOf = (t) => (typeof t.planCredit === "boolean" ? t.planCredit : null);
/** The credits of `c` its jobs spend now (`creditsUsed`), by the worker's rule: none without dollars a run, and none where it turned them off. */
const usedNow = (c, t) => creditsUsed({ credits: c.named }, wordOf(t), { limited: creditMarkRefusal({ type: t.type }, t) === null });

/** What pays after its plan in one line, or null where there is nothing to say: its credit, and paid extra usage after everything else. */
export function automationCreditLine(view, t) {
  if (view?.role !== "operator") return null;
  const c = creditsOf(view, loginsOf(view), t);
  if (!saysCredit(c, t)) return null;
  const past = c.extra.length === 0 ? null : `paid extra usage of ${listed(c.extra.map(nameText))} last of all, up to $${formatMicros(Math.max(...c.extra.map((one) => one.upTo)))} a job`;
  const words = c.set.length + c.unsaid.length + c.lost.length === 0 && c.never === null && typeof t.planCredit !== "boolean" ? null : creditWords(c, t);
  return [words, past].filter((one) => one !== null).join(", and ") || null;
}
function creditWords(c, t) {
  if (creditMarkRefusal({ type: t.type }, t) !== null) return "can't use the included credit without dollars a run";
  if (c.never !== null && c.set.length === 0) return "can't use the included credit with models of more than one provider";
  if (t.planCredit === false) return "off here, so its jobs keep the credit for the others";
  const used = usedNow(c, t);
  if (used.length > 0) return `first, when the plan is full${used.length < c.set.length || c.doubt || c.never !== null ? `: that of ${listed(used.map(nameText))}` : ""}`;
  if (t.planCredit === true) return c.doubt ? "may use an included credit, which is not known now" : "may use an included credit, and its logins have none";
  return c.set.length > 0 ? "for marked automations only, and this is none" : null;
}

/** In which order it goes on where a list of next logins is on for it. */
const orderNotes = (c, used) => (used.length === 0 ? [] : c.lists.map((list) => {
  const all = [...c.named, ...c.extra], chain = [{ id: list.from, host: list.host }, ...list.to].map((at) => all.find((one) => one.provider === list.provider && one.id === at.id && one.host === at.host)).filter(Boolean);
  return note(html`A list of next logins is on for ${planProviderName(list.provider)} on ${list.host}: ${listed(chain.map(nameText))}, in this order. Each login's credit goes before the plan of the next.`);
}));

function creditRow(view, m, t, form) {
  const c = creditsOf(view, m, t);
  if (!saysCredit(c, t)) return null;
  const why = creditMarkRefusal({ type: t.type }, t), used = usedNow(c, t), on = used.length > 0 || t.planCredit === true;
  const past = c.extra.map((one) => note(html`<b>${nameHtml(one)}</b>: ${pastPlanWords(one, { list: c.lists.length > 0 })}.`));
  const row = (says, control) => html`<ul class="setl"><li class="setr"><span><b>${W.credit}</b><small>${says}</small></span>${control}</li></ul>`;
  const still = (is) => ui.switchHtml({ on: is, label: W.credit });
  // Without dollars a run nothing is set aside, so no credit is spent, whoever it is open to.
  if (why !== null) return html`${row(why, still(false))}${past}`;
  const send = (to, control) => form("plan-credit-use", html`<input type="hidden" name="on" value="${to}" data-sends-empty>${control}`);
  const mark = send(on ? "false" : "true", html`<button class="wf-sw${on ? " wf-sw--on" : ""}" type="submit" role="switch" aria-checked="${on ? "true" : "false"}" aria-label="${W.credit}"></button>`);
  const nothing = c.set.length === 0 && !c.doubt;
  if (nothing && c.never === null && typeof t.planCredit !== "boolean") return html`${past}`;
  // Nothing it may call is one provider's alone, so no credit pays: a mark that is there can be taken off.
  if (c.never !== null && c.set.length === 0) return html`${row(`${c.never}.`, on ? mark : still(false))}${past}`;
  const most = `A run then takes at most ${capText(t.maxCostUsd)} of it, its own limit`;
  // Two kinds at once: what each credit does stands with it, so a switch that is on never reads as "all of them are spent".
  const each = c.set.map((one) => html`<p class="wf-sys__l">${nameHtml(one)}: ${creditLine(one.credit, m.now)}${used.length === 0 || used.includes(one) ? null : ". Only for automations that are marked for it, and this is none"}</p>`);
  const rest = used.length > 0 && used.length < c.set.length ? send("true", html`<button class="btn btn--sm" type="submit">Preview using every one of them</button>`) : null;
  // Not known whether one is open to it: it can still be kept off.
  const keep = used.length === 0 && c.doubt && typeof t.planCredit !== "boolean" ? send("false", html`<button class="btn btn--sm" type="submit">Preview keeping it off</button>`) : null;
  const unknown = [...c.unsaid.map((one) => note(html`${nameHtml(one)}: not known, ${unsaidWords(one)}`)), ...c.lost.map(({ id }) => note(html`<span class="code">${id}</span>: not known, since not every machine could be read`)), ...(c.modelsUnread ? [note(`${MODELS_UNREAD}.`)] : []), ...(c.groupsUnread ? [note("Which credit it can use is not known: the logins of its group could not be read.")] : []), ...(c.projectsUnread ? [note("Its project may have chosen another login: the projects could not be read.")] : [])];
  const from = c.set.length === 0 ? null : note(c.open.length === 0 ? html`Off from the start: ${c.set.length === 1 ? "this credit is" : "these credits are"} for automations that are marked. ${connections("Change who may use it")}` : html`On from the start, for each automation with a limit in dollars. Off here keeps the credit for the others. ${connections("Change who may use it")}`);
  const none = c.set.length > 0 || c.doubt || c.extra.length > 0 ? null : note(html`No login it can run on has an included credit, so there is none to use. ${connections("Included credit")}`);
  return html`${row(nothing ? "There is none to use now." : most, mark)}${each}${rest}${keep}${from}${c.never === null ? null : note(`${c.never}.`)}${unknown}${orderNotes(c, used)}${past}${none}`;
}

/**
 * The choice of one provider's login, as a select has it: `{ id, options, hint, lost }`, `id` the one the file names or "", `lost` the word that
 * no machine has it. One id is one choice, whichever machines keep a login of it: work that chooses it runs on any of them. `value` is what the select
 * stands on, which is a group's word where the work is held to one (issue #1778), and `only` whether it is held to the one login.
 */
export function choiceOf(m, t, provider, { groups = {} } = {}) {
  const word = choiceWord(t, provider), parts = choiceParts(word), p = m.providers.find((one) => one.provider === provider), id = parts.login ?? "", known = p?.logins.some((l) => l.id === id) === true;
  const ids = [...new Set((p?.logins ?? []).map((l) => l.id))];
  const optionOf = (one) => { const title = titleNamed(m, provider, one), hosts = loginsNamed(m, provider, one).map((l) => l.host); return { value: one, label: `${title === one ? one : `${title}, ${one}`}${hosts.length > 1 ? `, on ${listed(hosts)}` : ""}` }; };
  const options = [{ value: "", label: "Same as everyone" }, ...ids.map(optionOf), ...(id !== "" && !known ? [{ value: id, label: `${id}, which ${m.partial ? "could not be read" : "no machine has"}` }] : [])];
  const mine = Object.entries(groups).filter(([, group]) => group.provider === provider).map(([name, group]) => ({ value: groupChoice(name), label: `Group ${name}: ${groupNames(group, group.logins.map((one) => titleNamed(m, provider, one)))}` }));
  // A group of a file nobody could read is not gone: its jobs wait for that file, and are not refused.
  const none = parts.group !== null && groupOf(groups, parts.group, provider) === null, unread = none && m.groupsUnread === true, noFile = none && !unread && m.groupsMissing === true, gone = none && !unread && !noFile;
  if (none) mine.push({ value: word, label: `Group ${parts.group}, which ${unread ? "could not be read" : noFile ? "nobody can look up" : "is not there"}` });
  const away = parts.group !== null && !none && !m.partial && groupOf(groups, parts.group, provider).logins.every((one) => loginsNamed(m, provider, one).length === 0);
  return { away, id, value: parts.group === null ? id : word, only: parts.only, group: parts.group, gone, unread, noFile, several: ids.length > 1 || mine.length > 0 || id !== "", options: [...options, ...mine], hint: defaultLine(p), lost: id !== "" && !known && !m.partial };
}
/** What the choice of one provider sends: the select, and where there is another login to keep out the tick that holds the work to the one. */
export const choiceFields = (c, { at, label }) => html`${ui.field({ label, id: at, hint: c.hint, control: ui.select({ id: at, name: "login", options: c.options, value: c.value, sendsEmpty: true }) })}${!c.several ? null : html`<label class="wf-check"><input type="checkbox" name="only"${c.only ? html` checked` : null}> ${AUTOMATION_LOGIN_WORDS.only}<span class="sr"> of ${label}</span></label><p class="lgn__n">${c.group === null ? AUTOMATION_LOGIN_WORDS.onlyWhy : "A group uses no login outside it already."}</p>`}`;
const only = (map, provider) => (Object.hasOwn(map ?? {}, provider) ? { [provider]: map[provider] } : undefined);
/** The names of what a level chose, a login by its title: `only Client B`, `group batch`. */
export function choiceNames(m, level) {
  return [...new Set([...Object.keys(level?.logins ?? {}), ...Object.keys(level?.onlyLogins ?? {})])].flatMap((provider) => {
    const { login, only, group } = choiceParts(choiceWord(level, provider));
    return group !== null ? [`group ${group}`] : login === null ? [] : [`${only ? "only " : ""}${titleNamed(m, provider, login)}`];
  });
}
/** What is said of a group in a file nobody could read. */
export const groupUnread = (name) => `The logins of group ${name} could not be read just now.`;
/** And where there is no triggers file at all, which is where the groups are (issue #1844): a worker waits for it, and refuses nothing. */
export const groupNoFile = (name) => `There is no triggers file, so nobody can say which logins are in group ${name}: its jobs wait.`;
/** What a choice needs said under it, or null: no machine has its login, or none of its group's, or the group is gone. */
export const choiceFault = (c, label) => (c.lost ? `No machine has ${c.id}: its jobs wait, and are refused after ten minutes.` : c.gone ? `There is no group ${c.group} for ${label}: its jobs are refused.` : c.noFile ? groupNoFile(c.group) : c.away ? `No machine has a login of the group ${c.group}: its jobs wait, and are refused after ten minutes.` : null);
/** The project that holds this automation's work to some logins of a provider, and whether its own choice leaves nothing: `{ name, held, refused }`, or null. */
function heldBy(view, t, provider) {
  const s = view.data?.snapshot, projects = Array.isArray(s?.projects?.projects) ? s.projects.projects : [], reached = projectsOfEntry(automationOfRow(t), projects);
  // One of a whole forge is held by each repository's own project: those that leave its choice out are named.
  // Who is in a group could not be read, so what it leaves out is not known.
  const dark = loginsOf(view).groupsUnread === true, isGroup = (level) => choiceParts(choiceWord(level, provider)).group !== null;
  if (dark && isGroup(t)) return null;
  if (reached.length > 1) return { line: leftOutLine("this automation", { logins: only(t.logins, provider), onlyLogins: only(t.onlyLogins, provider) }, dark ? reached.filter((one) => !isGroup(one)) : reached, s?.triggers?.loginGroups ?? {}, provider) };
  const project = reached[0], word = choiceWord(project, provider), held = choiceParts(word);
  if (!held.only && held.group === null) return null;
  if (dark && held.group !== null) return { line: `Its project ${project.name ?? project.id} is held to group ${held.group}, whose logins could not be read just now` };
  const groups = s?.triggers?.loginGroups ?? {}, at = limitsAfter({ project, groups, provider, whose: project.id });
  return { name: project.name ?? project.id, held: at.may ?? null, refused: limitsAfter({ automation: t, project, groups, provider, whose: "it" }).refusal !== undefined };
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
  if (view?.role !== "operator" || runsNoModel(automationOfRow(t))) return null;
  const m = loginsOf(view);
  const names = choiceNames(m, t), groups = view.data?.snapshot?.triggers?.loginGroups ?? {};
  if (m.unread) return { login: { names, body: note(W.unread) }, credit: typeof t.planCredit === "boolean" ? { says: null, body: note(W.unread) } : null };
  const providers = providersOf(m, t);
  const form = (action, fields, extra = null) => html`<form class="act" data-action="${action}" data-slot-to="${slot}" autocomplete="off"><input type="hidden" name="index" value="${String(index)}" data-type="int"><input type="hidden" name="pageDigest" value="${pageDigest}">${extra}${fields}</form>`;
  const credit = creditRow(view, m, t, form);
  if (providers.length === 0 && credit === null) return null;
  const pick = (provider) => {
    const label = planProviderName(provider), at = `wae-login-${provider}`, c = choiceOf(m, t, provider, { groups }), by = heldBy(view, t, provider), fault = choiceFault(c, label);
    const lost = fault !== null ? html`<p class="field__err">${fault} Choose another.</p>` : c.unread ? note(groupUnread(c.group)) : by?.line ? html`<p class="field__err">${by.line}.</p>`
      : by?.refused ? html`<p class="field__err">${by.held === null ? `Its project ${by.name} names a group that is not there` : `Its project ${by.name} allows only ${listed(by.held.map((id) => titleNamed(m, provider, id)))}, and this is none of ${by.held.length === 1 ? "it" : "them"}`}: its jobs are refused.</p>` : null;
    const held = by === null || by.line !== undefined || by.held === null || by.refused ? null : html`<p class="lgn__n">Its project ${by.name} allows only ${listed(by.held.map((id) => titleNamed(m, provider, id)))}. A choice here can only take more away.</p>`;
    return form("login-choose", html`${choiceFields(c, { at, label })}${lost}${held}<button class="btn btn--sm" type="submit">${ofWhat("Preview", `the login of ${label}`)}</button>`, html`<input type="hidden" name="level" value="automation"><input type="hidden" name="provider" value="${provider}">`);
  };
  return { login: { names, body: providers.length === 0 ? null : html`<div class="lgn-f">${providers.map(pick)}</div>${note(W.wins)}` }, credit: credit === null ? null : { says: automationCreditLine(view, t), body: credit } };
}
