/**
 * Connections' logins (issue #1605, and #1717): each login of every subscription provider with its own limits, credit and the
 * work that uses it, then which work uses which. They are the opened parts of Connections > Subscriptions, whose front is logins-front.mjs.
 * A login's facts and its sign-in are drawn by subscription-auth.mjs.
 *
 * `loginsOf` is read once a page, and `stateOf`, `loginMeters`, `loginName` and `usedBy` are parts for the pages after this one. Who may
 * read a name, a plan or an account is decided in logins-view.mjs: here a login without one is its id.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { loginOn, loginsView, machineChangesLogins } from "../../logins-view.mjs";
import { subscriptionAuthView } from "../../subscription-auth-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, deploymentUnread, hostRowOf, plural, timeHtml, upgradeButton, upgradeOfferOf } from "./common.mjs";
import { editLoginForm, elsewhereForm, extraForm, nextLogins, unlinkForms } from "./login-forms.mjs";
import { creditLine } from "./plan-credit-parts.mjs";
import { AUTH_ACTION_OF, STATES, authRowState, commands, connectionFacts, connectionNote, googleTerms, heldByReserve, loginFacts, readsUsage, signIn, subscriptionEmpty, subscriptionGuides, subscriptionPartial, trialOffered, trialSaid, weekIsOver } from "./subscription-auth.mjs";

export const LOGIN_WORDS = Object.freeze({
  title: "Each login, with everything on it",
  help: Object.freeze({ what: "A login", body: "One account at a provider, signed in on one machine and kept there. A machine can have several of one provider, and each has its own limits. One is the default of its provider.", docs: "docs/subscription-auth.md#several-logins-of-one-provider" }),
  intro: "Credentials stay on the machine that keeps them, apart from API keys.",
  noUse: "Reports no use. A limit shows when it is met.",
  namesUnread: "What you called these logins could not be read just now, so they go by their ids. Reload to try again.",
  whoTitle: "Which work uses which login",
  whoNote: "The last one that is set wins, so two automations of one project can each have their own.",
  noDefault: "No default: the provider's API key pays for work that chose no login.",
  defaultUnread: "Which login is its default is not known: not every machine's logins could be read.",
  signedOut: "Its jobs wait for the sign-in, 7 days at most. Then they end and say so.",
});
const W = LOGIN_WORDS;
const USES_SHOWN = 4;
const TILES_SHOWN = 9;

const models = new WeakMap();
/** The logins as this page read them, worked out once. An agent token reads the closed list alone: no choice, no credit, no name. */
export function loginsOf(view) {
  if (view && models.has(view)) return models.get(view);
  const data = view?.data ?? {};
  const now = view?.now ?? data.now ?? 0;
  const auth = subscriptionAuthView(data.connections?.subscriptionAuth ?? data.models?.subscriptionAuth ?? data.subscriptionAuth ?? data.snapshot?.subscriptionAuth, { now });
  const agent = view?.role === "agent";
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
const awayOf = (m, login) => login.host !== null && login.state === "other-host" && !Object.hasOwn(m.machines, login.host);

/** Whether the machine that kept a login runs and does not say that it has it: it was taken out there, or that machine says nothing of its logins now. */
const goneOf = (m, login) => login.host !== null && login.state === "other-host" && (m.machines[login.host] ?? null) !== null && !Object.hasOwn(m.machines[login.host].logins ?? {}, login.id);

/** A login's state as `[status, words, icon]`: what stops its jobs comes before its limits. */
export function stateOf(m, login) {
  const { quota } = login;
  // An agent reads no word of which machines run, so it is told no more than that.
  if (awayOf(m, login) || (m.agent && login.state === "other-host")) return ["attention", m.agent ? "No word from its machine" : "Its machine is away", null];
  if (goneOf(m, login)) return ["attention", "Not named by its machine", null];
  if (login.state === "disconnected") return ["attention", "Signed out", null];
  if (login.state !== "connected") return [...STATES[login.state], null];
  if (quota.state === "exhausted" && quota.until !== null && quota.until > m.now) return ["attention", html`<span>Full until ${clockHtml(quota.until, m.now)}</span>`, "hourglass"];
  if (quota.state === "exhausted" && quota.until === null) return ["attention", "Full, reset not known", "hourglass"];
  return ["ok", "Signed in", null];
}

const WINDOWS = Object.freeze({ "five-hour": "5 hours", "seven-day": "Week", monthly: "Month", other: "Another limit" });
const SPANS = Object.freeze({ "five-hour": "5 hours", "seven-day": "week", monthly: "month", other: "limit" });
/** The fullest of a login's own limits, whichever its plan has: "38% of its week", or null where nobody read any since it last began anew. */
export function fullestOf(login, now) {
  const [top] = login.quota.windows.filter((w) => w.scope === "account" && Object.hasOwn(SPANS, w.window) && w.usedPercent !== null && (w.resetAt === null || w.resetAt > now)).sort((a, b) => b.usedPercent - a.usedPercent);
  return top === undefined ? null : `${Math.round(top.usedPercent)}% of its ${SPANS[top.window]}`;
}
/** A login's own limits as bars, the ones its plan has; one that could not be read has an empty bar and says so, and a provider that reports no use has none. */
export function loginMeters(m, login) {
  if (!readsUsage(login)) return html`<p class="lgn__n">${W.noUse}</p>`;
  // A refusal that names no limit has the word of one of another length too, and is no limit with a use.
  const rows = Object.keys(WINDOWS).flatMap((kind) => login.quota.windows.filter((w) => w.window === kind && ["account", "scoped"].includes(w.scope) && w.id !== "provider-error")).map((w) => {
    const label = w.scope === "account" ? WINDOWS[w.window] : `${WINDOWS[w.window]}, for some models`, known = w.usedPercent !== null;
    const bar = known ? ui.meter({ value: w.usedPercent, max: 100, label: `${label}: ${w.usedPercent}% used`, hold: login.reservePercent }) : html`<svg class="pbar tone-idle" height="10" role="img" aria-label="${label}: use not known"><rect class="pbar__bed" width="100%" height="10" rx="5"/></svg>`;
    return html`<div class="meterrow"><span class="meterrow__l">${label}${w.resetAt === null ? null : html`<small>resets ${clockHtml(w.resetAt, m.now)}</small>`}</span>${bar}<span class="meterrow__v">${known ? `${w.usedPercent}%` : "not known"}</span></div>`;
  });
  const old = login.quota.observedAt !== null && !login.quota.fresh ? html`<p class="lgn__n">Read ${timeHtml(login.quota.observedAt, m.now)}, not since.</p>` : null;
  const held = heldByReserve(login, m.now) ? html`<p class="lgn__n">At its reserve of ${login.reservePercent}%: only work you marked for it starts.</p>` : null;
  return html`<div class="lgn__m">${rows}</div>${old}${held}`;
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
/** What uses a login, each as a part of a sentence, linked but where `plain` says a line that is a link itself holds it; a string where that is not known or nothing does, and null for an agent. */
export function usedParts(m, login, { plain = false } = {}) {
  if (m.agent) return null;
  const { defaults, logins } = m.providers.find((p) => p.provider === login.provider) ?? { defaults: [], logins: [login] };
  const chosen = logins.length > 1 || m.choices.some((c) => c.provider === login.provider);
  const parts = [];
  if (login.defaultOn.length > 0 || login.active === true) parts.push(html`everything ${chosen ? "without a login of its own" : `on ${login.label}`}${defaults.length > 1 && login.defaultOn.length > 0 ? ` that runs on ${listed(login.defaultOn)}` : null}`);
  parts.push(...login.uses.map((choice) => (plain ? choiceName(choice) : choiceLink(choice))));
  // A list a job may go on with holds it too, and Remove is refused for it.
  parts.push(...m.next.filter((n) => n.provider === login.provider && n.ids.some((id) => loginOn(m, n.host, n.provider, id) === login)).map((n) => `the list of next logins on ${n.host}`));
  if (parts.length === 0 && m.unreadFiles.length > 0) return `Whether anything uses it is not known: the ${listed(m.unreadFiles)} could not be read.`;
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
/** Whether a login wants a person: it is signed out, or Google's week is over and it still works. */
export const wantsSignIn = (m, login) => login.state !== "connected" || weekIsOver(login, m.now);
/** Whether a sign-in is what it wants, and not its machine: one that is away, or that nobody could read, is not signed out. */
export const signInWanted = (m, login) => ["disconnected", "reauth-required", "refresh-uncertain"].includes(login.state) || weekIsOver(login, m.now);
/** The logins with a card on the page's front: all of a few, and of many the ones that need a look or that most work runs on, in the page's order. */
export function frontLogins(m) {
  if (m.logins.length <= CARDS) return m.logins;
  const rank = (login) => (wantsSignIn(m, login) ? 0 : stateOf(m, login)[0] !== "ok" ? 1 : login.active === true || login.defaultOn.length > 0 ? 2 : login.uses.length > 0 ? 3 : 4);
  const first = [...m.logins].sort((a, b) => rank(a) - rank(b)).slice(0, CARDS);
  return m.logins.filter((login) => first.includes(login));
}
/** Whether a login's machine can be asked for something from here: it runs, takes requests, and has the login. */
export const askable = (view, m, login) => canAct(view) && login.host !== null && !deploymentUnread(view) && ["ok", "unknown"].includes(authRowState(view, login.host)) && !awayOf(m, login) && !goneOf(m, login);
/** Whether a login's sign-in is on its card at the front: its box is on the page once, so in full it is a link to that card. */
export const signInHere = (view, m, login) => askable(view, m, login) && wantsSignIn(m, login) && frontLogins(m).includes(login);

/** What a person can do with a login right on its card, and the words for a machine that cannot. `drawn` are the sign-in's own buttons there. */
function actsOf(view, m, login, index) {
  if (!canAct(view) || login.host === null || deploymentUnread(view)) return { drawn: [], acts: null };
  if (!["ok", "unknown"].includes(authRowState(view, login.host)) || awayOf(m, login)) return { drawn: [], acts: null };
  // Nothing can be asked of a machine about a login it does not have. What is left is the row in another machine's file.
  if (goneOf(m, login)) { return { drawn: [], acts: unlinkForms(view, m, login) }; }
  const row = hostRowOf(view, login.host), hidden = [["host", login.host], ["connection", login.id]];
  // A button stands beside the words that ask for it: also where Google's week is over and the login still works.
  const out = login.state !== "connected", asks = wantsSignIn(m, login);
  const sign = !asks ? null : signInHere(view, m, login) ? html`<a class="btn btn--sm btn--primary" href="#p-wlgc-each">${ui.icon("plug", { size: "sm" })}Sign in<span class="sr"> to ${login.title}, on its card</span></a>` : signIn(view, login, login.host);
  if (machineChangesLogins(row) === false) {
    const offer = upgradeOfferOf(view, row);
    return { drawn: asks ? ["login"] : [], acts: html`${sign === null ? null : html`<div class="tk__acts">${sign}</div>`}<p class="lgn__n">${login.host}'s worker is of an earlier release, which changes no login from here.</p>${offer ? upgradeButton(view, login.host, offer.to, { cls: "lgn__n" }) : null}` };
  }
  const first = login.active === true ? null : ui.actForm({ action: "host-auth-default", hidden, label: "Make it the default", kind: ["sm"] });
  const leave = login.state === "disconnected" ? null : ui.actForm({ action: AUTH_ACTION_OF.logout, hidden, label: "Sign out", kind: ["sm", "ghost"] });
  const usage = !out && readsUsage(login) ? ui.actForm({ action: AUTH_ACTION_OF.usage, hidden, label: "Read usage", kind: ["sm", "ghost"] }) : null;
  const trial = !out && trialOffered(login) ? ui.actForm({ action: AUTH_ACTION_OF.trial, hidden, label: "Authorize one quota trial", kind: ["sm"] }) : null;
  const remove = ui.actForm({ action: "host-auth-remove", hidden, label: "Remove", kind: ["sm", "ghost"] });
  return { drawn: [...(asks ? ["login"] : []), "logout", ...(out ? [] : ["usage", "trial"])], acts: html`<div class="tk__acts">${sign}${trial}${first}${editLoginForm({ login, index, unread: m.namesUnread })}${extraForm({ login, index })}${elsewhereForm(view, m, login, index)}${usage}${leave}${remove}</div>` };
}

/** Whether a login's machine can be asked nothing from here, so its fold, which says why and holds the commands, stands open. */
const byHand = (view, m, login) => canAct(view) && login.host !== null && !deploymentUnread(view) && !awayOf(m, login) && !["ok", "unknown"].includes(authRowState(view, login.host));

/** One login. The fold holds the rest of the sign-in's facts, its note and the commands. */
function loginCard(view, m, login, index) {
  const [status, words, icon] = stateOf(m, login);
  const { drawn, acts } = actsOf(view, m, login, index);
  const where = login.host === null ? "its machine is not published" : html`${goneOf(m, login) ? "said to be" : "kept"} on ${hostLink(login.host)}`;
  const line = [login.plan ?? login.label, ...(login.name === null ? [] : [html`<span class="code">${login.id}</span>`]), where];
  const waits = awayOf(m, login) && m.agent ? null : awayOf(m, login) ? html`<p class="lgn__n">${login.host} keeps it and does not answer, so its jobs wait for ${login.host}.</p>` : goneOf(m, login) ? html`<p class="lgn__n">${login.host} runs and does not say that it has this login. If it was taken out there, only another machine's file still names it, and no job can run on it.</p>` : ["disconnected", "reauth-required"].includes(login.state) && !m.agent ? html`<p class="lgn__n">${W.signedOut}</p>` : null;
  return html`<article class="lgn" data-slot-here><div class="lgn__h"><b>${loginName(login)}</b>${login.active === true ? ui.chip("Default") : null}${ui.badge(status, words, { icon })}</div><p class="lgn__p">${line.map((part, i) => html`${i === 0 ? null : " · "}${part}`)}</p>${waits}${goneOf(m, login) ? null : loginMeters(m, login)}${trialSaid(login, m.now)}${login.credit === null ? null : html`<p class="lgn__u"><b>Included credit</b> ${creditLine(login.credit, m.now)}</p>`}${usedBy(m, login)}${sameLine(m, login)}${goneOf(m, login) ? null : html`${loginFacts(view, login, m.now)}${googleTerms(login)}`}${acts}<details class="wf-fold"${byHand(view, m, login) ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>Sign-in and its details</b></summary><div class="wf-fold__b">${connectionFacts(login, m.now, { agent: m.agent })}${connectionNote(login)}${goneOf(m, login) ? null : commands(view, login, false, drawn)}</div></details></article>`;
}

/** The card's sub line: how many logins of how many providers, where there is more than one. */
const countLine = (m) => (m.logins.length === 0 ? null : m.logins.length === 1 ? "one login, with its own limits" : `${m.logins.length} logins of ${plural(m.providers.length, "provider")}, each with its own limits`);

export function connectionsSubscriptionAuth(view) {
  const m = loginsOf(view);
  const guides = html`<details class="wf-fold" id="wlgc-how"${m.logins.length === 0 ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>How each provider signs in</b></summary><div class="wf-fold__b"><p>${W.intro}</p>${subscriptionGuides(view)}</div></details>`;
  const body = html`${subscriptionPartial(m.auth)}${m.namesUnread ? html`<p class="wf-sys__l">${W.namesUnread}</p>` : null}${m.logins.length === 0 ? subscriptionEmpty(m.auth) : html`<div class="lgns">${m.logins.map((login, i) => loginCard(view, m, login, i))}</div>`}${guides}`;
  return wfCard({ title: W.title, help: W.help, sub: countLine(m), body });
}

// ---- which work uses which ----------------------------------------------------------------------------------------------------

const LEVELS = Object.freeze({ project: [2, "Set on the project, for each of its runs."], automation: [3, "Set on the automation, before its project's."], resident: [3, "Set on the always-on automation, before its project's."] });

export function whichWorkLogins(view) {
  const m = loginsOf(view);
  if (m.agent || m.unread || (m.choices.length === 0 && !m.providers.some((p) => p.logins.length > 1))) return null;
  const named = (icon, words) => html`<span class="lgw__l">${ui.icon(icon, { size: "sm" })}${words}</span>`;
  const first = html`<li><span class="lgw__n">1</span><b>Everything</b>${m.providers.map((p) => (p.defaults.length === 0 ? html`${named("attention", p.label)}<small>${m.partial ? W.defaultUnread : W.noDefault}</small>` : p.defaults.map((login) => html`${named("key", loginName(login))}<small>The default of ${p.label}${p.defaults.length > 1 && login.defaultOn.length > 0 ? ` on ${listed(login.defaultOn)}` : null}.</small>`)))}</li>`;
  const tiles = m.choices.map((c) => html`<li><span class="lgw__n">${LEVELS[c.level][0]}</span><b>${choiceLink(c, { first: true })}</b>${named(c.missing ? "attention" : "key", c.title)}<small>${c.missing ? `No machine that runs now has this login of ${c.label}. Its jobs wait for one, and are refused after ten minutes.` : LEVELS[c.level][1]}</small></li>`);
  const more = tiles.slice(TILES_SHOWN - 1);
  return wfCard({
    title: W.whoTitle, sub: m.choices.length === 0 ? (m.unreadFiles.length > 0 ? "what work chose could not be read whole" : "everything on the defaults") : `${plural(m.choices.length, "choice")} beside the defaults`,
    body: html`<ol class="lgw">${first}${tiles.slice(0, TILES_SHOWN - 1)}</ol>${more.length === 0 ? null : html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${more.length} more</b></summary><div class="wf-fold__b"><ol class="lgw">${more}</ol></div></details>`}${m.unreadFiles.length === 0 ? null : html`<p class="wf-sys__l">The ${listed(m.unreadFiles)} could not be read, so what they chose is not here.</p>`}<p class="wf-sys__l">${W.whoNote}</p>`,
  });
}

/** Going on with the next login, off until a person turns it on. */
export const goOnWithNext = (view) => nextLogins(view, loginsOf(view));
