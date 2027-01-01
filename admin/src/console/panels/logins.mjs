/**
 * Connections' logins (issue #1605, and #1717): each login of every subscription provider with its own limits, credit and the
 * work that uses it, then which work uses which. They are the opened parts of Connections > Subscriptions, whose front is logins-front.mjs.
 * A login's facts and its sign-in are drawn by subscription-auth.mjs.
 *
 * `loginsOf` is read once a page, and `stateOf`, `loginMeters`, `loginName` and `usedBy` are parts for the pages after this one. Who may
 * read a name, a plan or an account is decided in logins-view.mjs: here a login without one is its id.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { groupLead } from "../../login-how.mjs";
import { choiceHead, loginOn, loginsView, machineChangesLogins, titleNamed } from "../../logins-view.mjs";
import { subscriptionAuthView, withoutPlanUse } from "../../subscription-auth-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { LOGIN_WAITS, loginMachine } from "../wait-words.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, deploymentUnread, hostRowOf, plural, upgradeButton, upgradeOfferOf } from "./common.mjs";
import { editLoginForm, elsewhereForm, extraForm, nextLogins, unlinkForms } from "./login-forms.mjs";
import { creditLine } from "./plan-credit-parts.mjs";
import { familyEnd, familyFull, fullEnds, fullestText, othersHeld, planElsewhere, planLines, planRead, planSaid, planUseOf, strangeFull } from "./plan-use.mjs";
import { signInStands } from "../../sign-in-view.mjs";
import { signInButton } from "./sign-in-lines.mjs";
import { AUTH_ACTION_OF, STATES, authRowState, commands, connectionFacts, connectionNote, familyHeld, googleTerms, heldByReserve, loginFacts, readsUsage, subscriptionEmpty, subscriptionGuides, subscriptionPartial, trialOffered, trialSaid } from "./subscription-auth.mjs";

export const LOGIN_WORDS = Object.freeze({
  title: "Each login, with everything on it",
  help: Object.freeze({ what: "A login", body: "One account at a provider, signed in on one machine and kept there. A machine can have several of one provider, and each has its own limits. One is the default of its provider.", docs: "docs/subscription-auth.md#several-logins-of-one-provider" }),
  intro: "Credentials stay on the machine that keeps them, apart from API keys.",
  namesUnread: "What you called these logins could not be read just now, so they go by their ids. Reload to try again.",
  whoTitle: "Which work uses which login",
  whoNote: "The last one that is set wins, so two automations of one project can each have their own.",
  heldNote: "A project held to some logins holds its automations to them.",
  noDefault: "No default: the provider's API key pays for work that chose no login.",
  defaultUnread: "Which login is its default is not known: not every machine's logins could be read.",
  signedOut: "Work that needs it goes on by itself once somebody signed in. It waits 7 days at most, then ends and says so.",
});
const W = LOGIN_WORDS;
const USES_SHOWN = 4;
const TILES_SHOWN = 9;

const models = new WeakMap();
/** The logins as this page read them, worked out once. An agent token reads the closed list alone: no choice, no credit, no name. */
/** Each agent of a machine, with how that machine stands with it for jobs (`agentJobs` on its row, issue #1843), null where it does not say. */
const withJobs = (auth, hosts) => (auth.agents === undefined ? auth : { ...auth, agents: auth.agents.map((at) => ({ ...at, jobs: (Array.isArray(hosts) ? hosts : []).find((host) => host?.name === at.host)?.agentJobs?.[at.agent]?.state ?? null })) });
export function loginsOf(view) {
  if (view && models.has(view)) return models.get(view);
  const data = view?.data ?? {};
  const now = view?.now ?? data.now ?? 0;
  const read = subscriptionAuthView(data.connections?.subscriptionAuth ?? data.models?.subscriptionAuth ?? data.subscriptionAuth ?? data.snapshot?.subscriptionAuth, { now });
  const agent = view?.role === "agent", auth = agent ? withoutPlanUse(read) : withJobs(read, data.snapshot?.hostBudgets);
  const m = { now, auth, agent, ...loginsView({ auth, status: agent ? null : data.snapshot?.subscriptionAuth ?? data.subscriptionAuth ?? null, text: view?.role === "operator" ? data.loginText : undefined, files: agent ? null : data.snapshot ?? data.files ?? null, operator: view?.role === "operator" }) };
  if (view) models.set(view, m);
  return m;
}

const hostHref = (host) => hrefOf("host", { name: host });
const hostLink = (host) => html`<a class="link" href="${hostHref(host)}">${host}</a>`;
/** A login as a person reads it: the name it was given, else its id. */
export const loginName = (login) => (login.name === null ? html`<span class="code">${login.id}</span>` : login.name);

/**
 * The logins a page about limits or money draws, a provider's together: each default, and every other one where its provider has more than
 * one, or where work chose it. With one login of a provider that is the one it always was.
 */
export const loginsDrawn = (m) => m.providers.flatMap((p) => p.logins.filter((l) => l.active === true || l.defaultOn.length > 0 || p.logins.length > 1 || l.uses.length > 0));
/** Which plan that is, in words: "Claude", or where there is more than one the name it was given, else "Claude, claude-own", and its machine too where two have that name. */
export function planOf(m, login) {
  const beside = m.logins.filter((l) => l !== login && l.provider === login.provider);
  return beside.length === 0 ? login.label : `${login.name ?? `${login.label}, ${login.id}`}${beside.some((l) => l.title === login.title) ? ` on ${login.host}` : ""}`;
}

/** Whether the machine that keeps a login answers: false where only another machine's file still names it. */
export const awayOf = (m, login) => login.host !== null && login.state === "other-host" && !Object.hasOwn(m.machines, login.host);

/** Whether the machine that kept a login runs and does not say that it has it: it was taken out there, or that machine says nothing of its logins now. */
export const goneOf = (m, login) => login.host !== null && login.state === "other-host" && (m.machines[login.host] ?? null) !== null && !Object.hasOwn(m.machines[login.host].logins ?? {}, login.id);

/** A login's state as `[status, words, icon]`: what stops its jobs comes before its limits. */
export function stateOf(m, login) {
  const { quota } = login;
  // An agent reads no word of which machines run, so it is told no more than that.
  if (awayOf(m, login) || (m.agent && login.state === "other-host")) return ["attention", m.agent ? "No word from its machine" : "Its machine is away", null];
  if (goneOf(m, login)) return ["attention", "Not named by its machine", null];
  if (login.state === "disconnected") return ["attention", "Signed out", null];
  if (login.state !== "connected") return [...STATES[login.state], null];
  // Issue #1751: a limit of one family of models leaves the login its others.
  const family = quota.state === "exhausted" ? familyFull(login, m.now) : null, full = family === null ? "Full" : `${family} full`;
  if (quota.state === "exhausted" && quota.until !== null && quota.until > m.now) { const ends = fullEnds(login, m.now); return ["attention", html`<span>${full} until ${clockHtml(ends.until, m.now)}${familyEnd(ends, m.now)}</span>`, "hourglass"]; }
  if (quota.state === "exhausted" && quota.until === null) return ["attention", `${full}, reset not known`, "hourglass"];
  return ["ok", "Signed in", null];
}

/** The fullest of a login's own limits, whichever its plan has: "38% of its week", or null where nobody read any since it last began anew. */
export const fullestOf = fullestText;
/** A login's own limits as bars, the ones its plan has, with when they were read; a provider that gives apps no number has words in their place (plan-use.mjs). */
export function loginMeters(m, login) {
  const use = planUseOf(login, m.now), read = use.gives === true && use.at === null && awayOf(m, login) ? "not known" : planRead(use, m.now), page = m.agent ? null : planElsewhere(login, use);
  const family = familyHeld(login, m.now), held = heldByReserve(login, m.now) ? html`<p class="lgn__n">${family === null ? "At its reserve" : `Its limit for ${family} is at the reserve`} of ${login.reservePercent}%: only work you marked for it starts${family === null ? "" : " on those models. Every other model goes on"}.</p>` : null;
  return html`${use.gives === true && read !== null && !m.agent ? html`<p class="lgn__n">How full it is, ${read}</p>` : null}${use.limits.length === 0 ? null : html`<div class="lgn__m">${planLines(use, m.now, { who: login.title, hold: login.reservePercent })}</div>`}${limitNote(login, m.now)}${planSaid(login, use, m.now, { cls: "lgn__n" })}${use.gives === false && read !== null ? html`<p class="lgn__n">${read}</p>` : null}${page === null ? null : html`<p class="lgn__n">${page}</p>`}${held}`;
}

/** What a limit of some models stops, where one is full: the models it is for, and every one where nobody here knows which those are. */
function limitNote(login, now) {
  const family = familyFull(login, now);
  if (family !== null) return html`<p class="lgn__n">Only the ${family} models wait or go by the plan's credit. ${othersHeld(login, now) ? `Every other model is at the reserve of ${login.reservePercent}%: only work you marked for it starts` : "Every other model goes on"}.</p>`;
  return strangeFull(login, now) ? html`<p class="lgn__n">Everything on this login waits: pi-dispatch does not know which models that limit is for.</p>` : null;
}

/** One choice by its name. */
const choiceName = (choice) => (choice.level === "automation" ? automationName(choice.row, choice.index) : choice.level === "project" ? choice.name ?? choice.id : choice.name);
/** One choice as a link to the page where it was made. */
export function choiceLink(choice, { first = false } = {}) {
  if (choice.level === "project") return html`<a class="link" href="${hrefOf("project", { id: choice.id })}">${first ? "Project" : "project"} ${choice.name ?? choice.id}</a>`;
  if (choice.level === "automation") return html`<a class="link" href="${hrefOf("trigger", { index: choice.index })}">${automationName(choice.row, choice.index)}</a>`;
  return html`<a class="link" href="${hrefOf("resident", { name: choice.name })}">${choice.name}</a>`;
}
const list = (parts) => parts.map((part, i) => html`${i === 0 ? null : i === parts.length - 1 ? " and " : ", "}${part}`);

/** Everything that uses a login, in one line. A default carries the rest of its provider, on the machines that say so. */
export function usedBy(m, login) {
  const said = usedWords(m, login);
  return said === null ? null : html`<p class="lgn__u">${said}</p>`;
}
/** What uses a login, each as a part of a sentence, linked but where `plain` says a line that is a link itself holds it, `first` where they begin the sentence; a string where that is not known or nothing does, and null for an agent. */
export function usedParts(m, login, { plain = false, first = false } = {}) {
  if (m.agent) return null;
  const { defaults, logins } = m.providers.find((p) => p.provider === login.provider) ?? { defaults: [], logins: [login] };
  const chosen = logins.length > 1 || m.choices.some((c) => c.provider === login.provider);
  const parts = [];
  if (login.defaultOn.length > 0 || login.active === true) parts.push(html`${first ? "Everything" : "everything"} ${chosen ? "without a login of its own" : `on ${login.label}`}${defaults.length > 1 && login.defaultOn.length > 0 ? ` that runs on ${listed(login.defaultOn)}` : null}`);
  parts.push(...login.uses.map((choice) => (plain ? choiceName(choice) : choiceLink(choice))));
  // A list a job may go on with holds it too, and Remove is refused for it.
  parts.push(...m.next.filter((n) => n.provider === login.provider && n.ids.some((id) => loginOn(m, n.host, n.provider, id) === login)).map((n) => `the list of next logins on ${n.host}`));
  if (parts.length === 0 && m.usesUnread.length > 0) return `Whether anything uses it is not known: the ${listed(m.usesUnread)} could not be read.`;
  return parts.length === 0 ? "Nothing uses it yet." : parts;
}
/** At most `most` of them in one line, and how many more there are. */
export const usedLine = (parts, most) => list(parts.length > most + 1 ? [...parts.slice(0, most), html`${parts.length - most} more`] : parts);
/** The same without its paragraph, for a line of a list. */
export function usedWords(m, login) {
  const parts = usedParts(m, login);
  return Array.isArray(parts) ? html`<b>Used by</b> ${usedLine(parts, USES_SHOWN)}` : parts;
}

/** Whether this login's machine says it is another one's account, or cannot tell; the default is not told, since it is the one to keep. */
function sameLine(m, login) {
  if (login.sameAccount === null || login.active === true || !m.logins.some((l) => l !== login && l.provider === login.provider)) return null;
  if (login.sameAccount === "unknown") return html`<p class="lgn__n">We can't tell if this is the same account as another login of ${login.label}.</p>`;
  const other = m.logins.find((l) => l.host === login.host && `same-as:${l.id}` === login.sameAccount);
  return ui.banner({ status: "attention", sm: true, title: html`This is the account of ${other ? loginName(other) : login.sameAccount.slice(8)}`, body: "Two logins of one account share one limit, so this one adds nothing. Sign in as someone else, or remove it." });
}

const CARDS = 4;
/** Whether a login wants a person: it does not work, or its sign-in ends soon (#1756). */
const wantsPerson = (m, login) => login.state !== "connected" || signInWanted(m, login);
/** Whether a sign-in is what it wants now, and not its machine: one that is away, or that nobody could read, is not signed out. */
export const signInWanted = (m, login) => signInStands(login, m.now)?.soon === true;
/** The logins with a card on the page's front: all of a few, and of many the ones that need a look or that most work runs on, in the page's order. */
export function frontLogins(m) {
  if (m.logins.length <= CARDS) return m.logins;
  const rank = (login) => (wantsPerson(m, login) ? 0 : stateOf(m, login)[0] !== "ok" ? 1 : login.active === true || login.defaultOn.length > 0 ? 2 : login.uses.length > 0 ? 3 : 4);
  const first = [...m.logins].sort((a, b) => rank(a) - rank(b)).slice(0, CARDS);
  return m.logins.filter((login) => first.includes(login));
}
/** Whether a login's machine can be asked for something from here: it runs, takes requests, and has the login. */
export const askable = (view, m, login) => canAct(view) && login.host !== null && !deploymentUnread(view) && ["ok", "unknown"].includes(authRowState(view, login.host)) && !awayOf(m, login) && !goneOf(m, login);

/** What a person can do with a login right on its card, and the words for a machine that cannot. `drawn` are the operations with a button there. */
function actsOf(view, m, login, index) {
  if (!canAct(view) || login.host === null || deploymentUnread(view)) return { drawn: [], acts: null };
  if (!["ok", "unknown"].includes(authRowState(view, login.host)) || awayOf(m, login)) return { drawn: [], acts: null };
  // Nothing can be asked of a machine about a login it does not have. What is left is the row in another machine's file.
  if (goneOf(m, login)) { return { drawn: [], acts: unlinkForms(view, m, login) }; }
  const row = hostRowOf(view, login.host), hidden = [["host", login.host], ["connection", login.id]];
  const out = login.state !== "connected";
  const sign = signInButton(view, login);
  if (machineChangesLogins(row) === false) {
    const offer = upgradeOfferOf(view, row);
    return { drawn: ["login"], acts: html`${sign === null ? null : html`<div class="tk__acts">${sign}</div>`}<p class="lgn__n">${login.host}'s worker is of an earlier release, which changes no login from here.</p>${offer ? upgradeButton(view, login.host, offer.to, { cls: "lgn__n" }) : null}` };
  }
  const first = login.active === true ? null : ui.actForm({ action: "host-auth-default", hidden, label: "Make it the default", kind: ["sm"] });
  const leave = login.state === "disconnected" ? null : ui.actForm({ action: AUTH_ACTION_OF.logout, hidden, label: "Sign out", kind: ["sm", "ghost"] });
  const usage = !out && readsUsage(login) ? ui.actForm({ action: AUTH_ACTION_OF.usage, hidden, label: "Read usage", kind: ["sm", "ghost"] }) : null;
  const trial = !out && trialOffered(login) ? ui.actForm({ action: AUTH_ACTION_OF.trial, hidden, label: "Authorize one quota trial", kind: ["sm"] }) : null;
  const remove = ui.actForm({ action: "host-auth-remove", hidden, label: "Remove", kind: ["sm", "ghost"] });
  return { drawn: ["login", "logout", ...(out ? [] : ["usage", "trial"])], acts: html`<div class="tk__acts">${sign}${trial}${first}${editLoginForm({ login, index, unread: m.namesUnread })}${extraForm({ login, index })}${elsewhereForm(view, m, login, index)}${usage}${leave}${remove}</div>` };
}

/** Whether a login's machine can be asked nothing from here, so its fold, which says why and holds the commands, stands open. */
const byHand = (view, m, login) => canAct(view) && login.host !== null && !deploymentUnread(view) && !awayOf(m, login) && !["ok", "unknown"].includes(authRowState(view, login.host));

const signedOutOf = (login) => ["disconnected", "reauth-required"].includes(login.state);
/** How many jobs in line wait for a login, by its id on the machine that keeps it. */
export const waitingFor = (view, login) => (Array.isArray(view.data?.snapshot?.waiting?.rows) ? view.data.snapshot.waiting.rows : []).filter((row) => LOGIN_WAITS.includes(row?.why) && row.connection === login.id && loginMachine(row) === login.host).length;
/** Issue #1734: a login that somebody has to sign in to stands first, the one with the most work behind it before the others. `of` names an entry's login. */
export const signedOutFirst = (view, list, of = (login) => login) => [...list].sort((a, b) => signedOutOf(of(b)) - signedOutOf(of(a)) || (signedOutOf(of(a)) ? waitingFor(view, of(b)) - waitingFor(view, of(a)) : 0));
/** "3 tasks wait for it, and cost nothing. ", or nothing where none does or the line was not read whole. */
export const waitsText = (view, login) => ((n) => (n === 0 ? null : `${plural(n, "task waits", "tasks wait")} for it, and ${n === 1 ? "costs" : "cost"} nothing. `))(waitingFor(view, login));

/** One login. The fold holds the rest of the sign-in's facts, its note and the commands. */
function loginCard(view, m, login, index) {
  const [status, words, icon] = stateOf(m, login);
  const { drawn, acts } = actsOf(view, m, login, index);
  const where = login.host === null ? "its machine is not published" : html`${goneOf(m, login) ? "said to be" : "kept"} on ${hostLink(login.host)}`;
  const line = [login.plan ?? login.label, ...(login.name === null ? [] : [html`<span class="code">${login.id}</span>`]), where];
  const waits = awayOf(m, login) && m.agent ? null : awayOf(m, login) ? html`<p class="lgn__n">${login.host} keeps it and does not answer, so its jobs wait for ${login.host}.</p>` : goneOf(m, login) ? html`<p class="lgn__n">${login.host} runs and does not say that it has this login. If it was taken out there, only another machine's file still names it, and no job can run on it.</p>` : signedOutOf(login) && !m.agent ? html`<p class="lgn__n">${waitsText(view, login)}${W.signedOut}</p>` : null;
  return html`<article class="lgn" data-slot-here><div class="lgn__h"><b>${loginName(login)}</b>${login.active === true ? ui.chip("Default") : null}${ui.badge(status, words, { icon })}</div><p class="lgn__p">${line.map((part, i) => html`${i === 0 ? null : " · "}${part}`)}</p>${waits}${goneOf(m, login) ? null : loginMeters(m, login)}${trialSaid(login, m.now)}${login.credit === null ? null : html`<p class="lgn__u"><b>Included credit</b> ${creditLine(login.credit, m.now)}</p>`}${usedBy(m, login)}${sameLine(m, login)}${goneOf(m, login) ? null : html`${loginFacts(view, login, m.now)}${googleTerms(login)}`}${acts}<details class="wf-fold"${byHand(view, m, login) ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>Sign-in and its details</b></summary><div class="wf-fold__b">${connectionFacts(login, m.now, { agent: m.agent })}${connectionNote(login)}${goneOf(m, login) ? null : commands(view, login, false, drawn)}</div></details></article>`;
}

/** The card's sub line: how many logins of how many providers, where there is more than one. */
const countLine = (m) => (m.logins.length === 0 ? null : m.logins.length === 1 ? "one login, with its own limits" : `${m.logins.length} logins of ${plural(m.providers.length, "provider")}, each with its own limits`);

export function connectionsSubscriptionAuth(view) {
  const m = loginsOf(view);
  const all = m.logins.map((login, i) => [login, i]), drawn = m.agent ? all : signedOutFirst(view, all, ([login]) => login);
  const guides = html`<details class="wf-fold" id="wlgc-how"${m.logins.length === 0 ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>How each provider signs in</b></summary><div class="wf-fold__b"><p>${W.intro}</p>${subscriptionGuides(view)}</div></details>`;
  const body = html`${subscriptionPartial(m.auth)}${m.namesUnread ? html`<p class="wf-sys__l">${W.namesUnread}</p>` : null}${m.logins.length === 0 ? subscriptionEmpty(m.auth) : html`<div class="lgns">${drawn.map(([login, i]) => loginCard(view, m, login, i))}</div>`}${guides}`;
  return wfCard({ title: W.title, help: W.help, sub: countLine(m), body });
}

// ---- which work uses which ----------------------------------------------------------------------------------------------------

const LEVELS = Object.freeze({ project: [2, "Set on the project, for each of its runs."], automation: [3, "Set on the automation, before its project's."], resident: [3, "Set on the always-on automation, before its project's."] });

const own = (map, key) => (map !== null && typeof map === "object" && Object.hasOwn(map, key) ? map[key] : undefined), firstUp = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/** Whether a choice is a project's that holds its work to some logins. */
export const heldProject = (c) => c.level === "project" && (c.only || c.group !== null);
/** What a choice comes to: that it can't start, the logins it may use where it is held to some, else where it was set. */
function choiceNote(m, c) {
  if (c.unread) return "Which logins are in this group could not be read just now.";
  if (c.noFile) return "There is no triggers file, so nobody can say which logins are in this group. Its jobs wait.";
  if (c.unknown) return `There is no group of that name for ${c.label}. Its jobs are refused before they start.`;
  if (c.leftOutBy.length > 0) return `${listed(c.leftOutBy)} ${c.leftOutBy.length === 1 ? "leaves" : "leave"} this out, so ${c.level === "resident" ? "it does not start" : "its jobs there are refused before they start"}.`;
  if (c.missing) return `No machine that runs now has ${c.group === null ? `this login of ${c.label}` : c.login}. Its jobs wait for one, and are refused after ten minutes.`;
  const names = c.ids.map((id) => titleNamed(m, c.provider, id));
  return c.group !== null ? `${groupLead(own(m.groups, c.group), names)}, and no other login. ${LEVELS[c.level][1]}` : c.only ? `No other login pays for it: when this one is full, it waits. ${LEVELS[c.level][1]}` : LEVELS[c.level][1];
}

export function whichWorkLogins(view) {
  const m = loginsOf(view);
  if (m.agent || m.unread || (m.choices.length === 0 && !m.providers.some((p) => p.logins.length > 1))) return null;
  const named = (icon, words) => html`<span class="lgw__l">${ui.icon(icon, { size: "sm" })}${words}</span>`;
  const first = html`<li><span class="lgw__n">1</span><b>Everything</b>${m.providers.map((p) => (p.defaults.length === 0 ? html`${named("attention", p.label)}<small>${m.partial ? W.defaultUnread : W.noDefault}</small>` : p.defaults.map((login) => html`${named("key", loginName(login))}<small>The default of ${p.label}${p.defaults.length > 1 && login.defaultOn.length > 0 ? ` on ${listed(login.defaultOn)}` : null}.</small>`)))}</li>`;
  const tiles = m.choices.map((c) => html`<li><span class="lgw__n">${LEVELS[c.level][0]}</span><b>${choiceLink(c, { first: true })}</b>${named(c.missing ? "attention" : "key", choiceHead(c))}<small>${choiceNote(m, c)}</small></li>`);
  const more = tiles.slice(TILES_SHOWN - 1);
  return wfCard({
    title: W.whoTitle, sub: m.choices.length === 0 ? (m.unreadFiles.length > 0 ? "what work chose could not be read whole" : "everything on the defaults") : `${plural(m.choices.length, "choice")} beside the defaults`,
    body: html`<ol class="lgw">${first}${tiles.slice(0, TILES_SHOWN - 1)}</ol>${more.length === 0 ? null : html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${more.length} more</b></summary><div class="wf-fold__b"><ol class="lgw">${more}</ol></div></details>`}${m.unreadFiles.length === 0 ? null : html`<p class="wf-sys__l">The ${listed(m.unreadFiles)} could not be read, so what they chose is not here.</p>`}<p class="wf-sys__l">${W.whoNote}${m.choices.some(heldProject) ? ` ${W.heldNote}` : null}</p>`,
  });
}

/** Going on with the next login, off until a person turns it on. */
export const goOnWithNext = (view) => nextLogins(view, loginsOf(view));
