/**
 * Settings > Connections > Subscriptions > Signing in again (issue #1756, the WorkSignInAgain card): when does each sign-in end, and can I sign in
 * before it does? The days of every login, and for the one a button opened, its steps. The page's script follows the sign-in and puts what
 * the provider gives and asks into the steps, so a login's box is on this page alone. A machine's sign-in to an agent, for its jobs, has its steps here too (issue #1870, `agent-sign-in.mjs`).
 */
import { SIGN_IN_LASTS } from "@edgehero/pi-dispatch/sign-in-ends";
import { byEnd, endedText, endsShort, signInStands, signInText } from "../../sign-in-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { agentAsked, agentDone, agentSteps } from "./agent-sign-in.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, dayText, deploymentUnread, hostRowOf, plural, upgradeButton, upgradeOfferOf } from "./common.mjs";
import { note, tableOf } from "./fleet-parts.mjs";
import { LOGIN_WORDS, askable, awayOf, goneOf, loginName, loginsOf, stateOf, usedLine, usedParts } from "./logins.mjs";
import { waitsNeedingAPerson } from "./overview.mjs";
import { SIGN_INS_MAX, signInButton, signInMark, signInNeed } from "./sign-in-lines.mjs";
import { AUTH_ACTION_OF, authRowState, browserLogin, googleTerms, noSealText, subscriptionEmpty, subscriptionPartial } from "./subscription-auth.mjs";

const DAY = 86_400_000;
/** How long the bars are. */
const SPAN = 30;
const SITES = Object.freeze({ anthropic: "claude.ai", openai: "OpenAI", "google-ai-ultra": "Google" });
const siteOf = (login) => SITES[login.provider] ?? "its provider";
/** The providers whose sign-in comes back to an address of the machine itself, which a browser elsewhere cannot open. */
const COMES_BACK = Object.freeze(["openai", "google-ai-ultra"]);

/** The login the address names, or null; `named` is whether it names one. */
function chosen(view) {
  const { host = null, connection = null } = view?.query ?? {};
  const m = loginsOf(view), login = connection === null ? null : m.logins.find((one) => one.id === connection && one.host === host) ?? null;
  return { m, login, named: connection !== null };
}
/** Whether this reader has the steps of one login open. The page is then about that one: its line above the steps, and not every login's message. */
const stepsOpen = (view) => { const { m, named } = chosen(view); return (named || agentAsked(view) !== null) && canAct(view) && !m.agent; };
/** How many jobs wait for each login that is out; null for an agent, whose copy names no login. */
export const waitsOf = (view, m) => { if (m.agent) return () => null; const waits = waitsNeedingAPerson(view.data?.snapshot, view.now).filter((w) => w.kind === "subscription-sign-in"); return (login) => waits.find((w) => w.id === login.id && w.host === login.host)?.count ?? 0; };

/** A login's bar over the next 30 days. The light part is where its provider can end it sooner. */
function bar(login, at, now, say) {
  const width = (to) => `${(Math.min(Math.max((to - now) / DAY, 0), SPAN) / SPAN * 100).toFixed(1)}%`;
  const known = at.to !== null, tone = at.kind === "out" ? "failed" : at.soon ? "attention" : known ? "ok" : "idle";
  return html`<svg class="pbar tone-${tone}" height="10" role="img" aria-label="${login.title}: ${say}"><rect class="pbar__bed" width="100%" height="10" rx="5"/>${known && at.from < at.to ? html`<rect class="pbar__fill sia-soft" width="${width(at.to)}" height="10" rx="5"/>` : null}${known ? html`<rect class="pbar__fill" width="${width(at.from)}" height="10" rx="5"/>` : null}</svg>`;
}

/** The two lines of a login's day, and what the bar says for who hears it. */
function dayOf(m, login, at, now) {
  const [status, words] = at === null ? stateOf(m, login) : [null, null];
  if (at === null) return { big: words, small: login.host === null || m.agent ? null : `on ${login.host}`, say: status };
  if (at.kind === "out") return { big: "Signed out", small: at.since === null ? null : html`since ${clockHtml(at.since, now)}` };
  if (at.kind === "unknown") return { big: "Not known", small: "when it ends" };
  if (at.kind === "renews") return { big: "Renews itself", small: m.agent || login.host === null ? "its machine does it" : `${login.host} does it` };
  if (at.kind === "over" && at.named) return { big: "Ended", small: endedText(at, now) };
  if (at.kind === "over") return { big: `Expected ${dayText(at.to, now)}`, small: "it still works" };
  const [big, small] = endsShort(at, now);
  return { big, small: login.ends.basis === "expected" ? `${small}, expected` : small };
}

/** How many logins the list shows before it folds, where one or two more would be no gain. */
const ROWS = 4;
/** `p-wsia-when`: every login on a line of 30 days, the first to end on top. */
export function signInWhen(view) {
  const m = loginsOf(view), now = view.now, logins = byEnd(m.logins, now);
  const said = html`${subscriptionPartial(m.auth)}${m.namesUnread ? note(LOGIN_WORDS.namesUnread) : null}`;
  if (logins.length === 0) return wfCard({ title: "When each sign-in ends", body: html`${said}${subscriptionEmpty(m.auth)}` });
  const rows = logins.map((login) => {
    const at = signInStands(login, now), day = dayOf(m, login, at, now), uses = usedParts(m, login, { plain: true });
    const line = at === null ? html`<span></span>` : bar(login, at, now, signInText(login, now));
    return html`<li><span><b>${loginName(login)}</b>${uses === null ? null : html`<small>${Array.isArray(uses) ? usedLine(uses, 2) : uses}</small>`}</span>${line}<span class="sia-d"><b>${day.big}</b>${day.small === null ? null : html`<small>${day.small}</small>`}</span>${signInButton(view, login, at?.soon ? { kind: ["sm", "primary"] } : {}) ?? html`<span></span>`}</li>`;
  });
  const shown = rows.length > ROWS + 2 ? ROWS : rows.length, rest = rows.slice(shown);
  const soft = logins.some((login) => { const at = signInStands(login, now); return at !== null && at.from !== null && at.from < at.to; });
  return wfCard({ title: "When each sign-in ends", sub: "the next 30 days, the first to end on top", body: html`${said}<ul class="sia">${rows.slice(0, shown)}</ul>${rest.length === 0 ? null : html`<details class="mrow-more"><summary class="cl-more">${rest.length} more</summary><ul class="sia">${rest}</ul></details>`}${soft ? html`<p class="sia-k"><i></i>Anthropic can end it ${SIGN_IN_LASTS.anthropic.sooner} days sooner</p>` : null}` });
}

/** `p-wsia-before`: the logins to sign in to now, as Home and System say them. */
export function signInBefore(view) {
  const m = loginsOf(view), now = view.now;
  if (m.logins.length === 0 || stepsOpen(view)) return html``;
  const waits = waitsOf(view, m);
  const lines = byEnd(m.logins, now).flatMap((login) => { const need = signInNeed(view, m, login, waits(login)); return need === null ? [] : [{ waits: waits(login) > 0, mark: signInMark(signInStands(login, now)), title: need.title, small: need.small, button: signInButton(view, login, { kind: ["sm"] }) }]; });
  const more = lines.length - SIGN_INS_MAX;
  // What nobody read is never well: a login whose machine is away, or a status that came in part.
  const short = m.partial || m.logins.some((login) => signInStands(login, now) === null);
  const none = !short ? "No sign-in needs you now" : m.logins.every((login) => signInStands(login, now) === null) ? "Whether a sign-in needs you is not known" : "No sign-in that could be read needs you now";
  const rule = `Home, System and Models say it from ${SIGN_IN_LASTS.anthropic.warn} days before, and for Google from ${SIGN_IN_LASTS["google-ai-ultra"].warn} day before, since it lasts a week at most.`;
  return wfCard({ title: "Before it ends", body: html`${lines.length === 0 ? html`<p class="pg-say">${none}</p>` : ui.lineList(lines.slice(0, SIGN_INS_MAX).map((it) => (more > 0 && !it.waits ? { ...it, small: null } : it)), { say: true })}${more > 0 ? note(`${plural(more, "more login")}, in the list above${m.agent ? "" : ", with what uses each"}.`) : null}${lines.length > 0 && short ? note("Not every login could be read, so one may be missing.") : null}${note(rule)}` });
}

/** `p-wsia-msg`: what a script for a person hears, and where that is set. */
export function signInMessage(view) {
  const m = loginsOf(view);
  if (m.agent || m.logins.length === 0 || stepsOpen(view)) return html``;
  return wfCard({ title: "The message on your phone", body: html`${ui.lineList([
    { mark: "clock", title: "Once before a sign-in ends", small: "in the morning, at 8 on its machine's clock. Two on one morning are one message" },
    { mark: ui.mark("fix"), title: "At once when one ended", small: "unless you signed it out yourself, or heard before that it would" },
  ], { say: true })}<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: "Who gets it", href: hrefOf("settings-notifications") })}</div>` });
}

const step = (glyph, title, small, more) => html`<li><i class="st-i">${ui.icon(glyph, { size: "sm" })}</i><span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}${more}</span></li>`;
const byHand = (login) => ui.fallback([["pi-dispatch", "auth", "login", login.id]], { host: `On ${login.host}.` });

/** Why a login's machine takes no sign-in from this page, with what helps; null where it does. */
function cannot(view, m, login) {
  if (login.host === null) return html`<p class="ask1__t">Which machine keeps it is not published, so it is signed in on that machine.</p>`;
  if (deploymentUnread(view)) return html`<p class="ask1__t">The deployment could not be read, so nothing can be asked of ${login.host} now. Reload to try again.</p>`;
  if (goneOf(m, login)) return html`<p class="ask1__t">${login.host} runs and does not say that it has this login. If it was taken out there, only another machine's file still names it.</p>`;
  if (login.state === "other-host" && !awayOf(m, login)) return html`<p class="ask1__t">What ${login.host} says of its logins could not be read, so nothing can be asked of it now. Reload to try again.</p>`;
  if (login.state === "other-host") return html`<p class="ask1__t">${login.host} keeps the sign-in, so it has to be on. It is not heard from now.</p><div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: `Open ${login.host}`, href: hrefOf("host", { name: login.host }) })}</div>`;
  if (askable(view, m, login)) return null;
  const state = authRowState(view, login.host), row = hostRowOf(view, login.host), offer = upgradeOfferOf(view, row);
  const here = view?.data?.browserLogin?.host === login.host ? browserLogin(view, login) : null;
  const why = state === "no-seal" ? noSealText(login.host) : `${login.host}'s worker takes no sign-in from the console: its release is too old, or that is switched off there.`;
  // The way that works now is first. A machine that takes no request cannot be asked to upgrade either: its own page says how that is done.
  const newer = offer === null ? null : state === "none" ? html`<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: `Upgrade ${login.host}`, href: hrefOf("host", { name: login.host }) })}</div>` : upgradeButton(view, login.host, offer.to, { cls: "lgn__n" });
  return html`<p class="ask1__t">${why}</p>${here}<p class="ask1__t">On ${login.host} one command does the same.</p>${byHand(login)}${newer}`;
}

/** `p-wsia-steps`: the steps of the login a button opened. The script fills them once the sign-in started. */
export function signInSteps(view) {
  const { m, login, named } = chosen(view);
  if (canAct(view) && !m.agent && agentAsked(view) !== null) return agentSteps(view);
  if (!canAct(view) || m.agent || !named) return html``;
  const back = ui.btn({ kind: ["ghost", "sm"], label: "All logins", href: hrefOf("connections-sign-in") });
  if (login === null) return wfCard({ title: "Sign in again", body: html`<p class="pg-say">This login is not here now</p><p class="ask1__t">${m.unread || m.partial ? "Not every machine's logins could be read. Reload to try again." : "It was taken out, or another machine keeps it."}</p><div class="tk__acts">${back}</div>` });
  const works = login.state === "connected", no = cannot(view, m, login), title = works ? `Sign in to ${login.title} again` : `Sign in to ${login.title}`;
  const lead = works ? login.keepsSignIn ? `${login.title} goes on working while you do this` : `${login.title} stops until this is done` : signInStands(login, view.now) === null ? title : `${login.title} is signed out`;
  const need = signInNeed(view, m, login, waitsOf(view, m)(login)), now = need === null ? null : html`<p class="ask1__t">${need.small}</p>`;
  if (no !== null) return wfCard({ title, body: html`<p class="pg-say">${lead}</p>${now}${no}<div class="tk__acts">${back}</div>` });
  const start = ui.actForm({ action: AUTH_ACTION_OF.login, hidden: [["host", login.host], ["connection", login.id]], label: "Start", icon: "globe", kind: ["primary"], atOnce: login.keepsSignIn || !works });
  const same = works ? "If it is the same account, the new sign-in takes the place of the old one" : "Then its jobs go on by themselves";
  const kept = works && login.keepsSignIn ? "Cancel, a wrong code or 5 minutes without an answer change nothing. The old sign-in stays until it ends." : works ? `${login.host}'s worker is of an earlier release: it logs the login out until the new sign-in is done, so its jobs wait meanwhile.` : "It stops after 5 minutes without an answer.";
  const steps = html`<ol class="nt-s">${step("globe", `Sign in at ${siteOf(login)}`, "in a new tab, as you always do", html`<div data-host-login-start>${start}</div><div class="lgn-in__live" data-host-login-live hidden aria-live="polite"></div>`)}${step("key", COMES_BACK.includes(login.provider) ? "Bring back the address it ends on" : login.keepsSignIn ? "Bring back the code it shows" : "Bring back the code or the address it ends on", COMES_BACK.includes(login.provider) ? `only from another computer or a phone: on ${login.host} itself it goes on by itself` : null, html`<div class="lgn-in__live" data-host-login-ask></div>`)}${step("done", `${login.host} checks it`, same, html`<div class="lgn-in__live" data-host-login-end aria-live="polite"></div>`)}</ol>`;
  return wfCard({ title, body: html`<p class="pg-say">${lead}</p>${now}${googleTerms(login)}<div data-slot-here data-host-login-box data-host="${login.host}" data-connection="${login.id}"${works && login.keepsSignIn ? html` data-keeps` : null} data-add="${hrefOf("connections-subscriptions")}#p-wlgc-add">${steps}</div>${note(kept)}<div class="tk__acts">${back}</div>` });
}

/** `p-wsia-paste`: the last page that does not open, said before a person meets it. */
export function signInPaste(view) {
  const { m, login } = chosen(view);
  if (login === null || !canAct(view) || !askable(view, m, login) || !COMES_BACK.includes(login.provider)) return html``;
  const at = login.provider === "openai" ? "http://127.0.0.1:1455/auth/callback?code=ac_9f…" : "http://127.0.0.1:49321/?code=4/0A…";
  return wfCard({ title: "From another computer or a phone", body: html`<div class="sia-b" aria-hidden="true"><span>${at}</span><b>This site can't be reached</b></div><p class="pg-say">The last page does not open. That is right</p><p class="ask1__t">Copy its whole address, and paste it at step 2. It holds the answer for ${login.host}.</p>` });
}

/** `p-wsia-done`: what a sign-in that worked did. The script shows it. */
export function signInDone(view) {
  const { m, login } = chosen(view);
  if (canAct(view) && !m.agent && agentAsked(view) !== null) return agentDone(view);
  if (login === null || !canAct(view) || !askable(view, m, login)) return html``;
  const works = login.state === "connected" && login.keepsSignIn, uses = usedParts(m, login, { plain: true, first: true });
  return html`<div data-host-login-done hidden>${wfCard({ title: "Once it is done", body: html`<p class="pg-say" tabindex="-1">${login.title} is <span data-host-login-until>signed in${works ? " again" : ""}</span></p>${ui.lineList([
    { mark: "done", title: works ? "Nothing waited" : "What waited for it goes on", small: works ? (Array.isArray(uses) ? html`${usedLine(uses, 2)} went on the whole time` : "Its login worked the whole time") : "within a few minutes, by itself" },
    works ? { mark: "play", title: "Runs at work go on", small: "They take the new sign-in over by themselves" } : null,
  ], { say: true })}${note(`${login.host} sends the new day within 15 seconds.`)}<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "rerun", label: "Show the new day", href: hrefOf("connections-sign-in") })}</div>` })}</div>`;
}

/** `p-wsia-how`: what each provider asks, or with the steps open the one they are for. An agent's steps say it themselves. */
export function signInHow(view) {
  if (agentAsked(view) !== null && stepsOpen(view)) return html``;
  const { login } = chosen(view), only = login !== null && stepsOpen(view) ? login.provider : null;
  const { anthropic, openai, "google-ai-ultra": google } = SIGN_IN_LASTS;
  const rows = [
    ["anthropic", "Claude", `About ${anthropic.days} days after you signed in. Using it does not move that day`, "One approval, and one code to paste"],
    ["openai", "ChatGPT", `${openai.days} days after its last renewal. The machine renews it in time, also when nothing uses it`, "Nothing, unless OpenAI ends it"],
    ["google-ai-ultra", "Google AI Ultra", `${google.days} days after you signed in`, "One approval, and one address to paste from another computer"],
  ];
  const title = only === null ? "What each provider asks of you" : "What its provider asks of you";
  return wfCard({ title, body: html`${tableOf(title, ["Provider", "A sign-in ends", "What you do"], rows.filter(([provider]) => only === null || provider === only).map(([, name, ...cells]) => [html`<b>${name}</b>`, ...cells]), { stack: true })}${note("The provider decides. A new password, or signing out there, can end it sooner.")}` });
}
