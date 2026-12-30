/**
 * What each page says of a login's sign-in, and the one way to its steps (issue #1756, the WorkSignInAgain card). Subscriptions, Models, Home and
 * System draw these lines, and every button here opens the login's own steps on the sign-in page: the page's script follows a sign-in by its
 * machine and id, so its box stands there alone.
 */
import { byEnd, endsBetween, signInStands, signInText } from "../../sign-in-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, clockHtml, deploymentUnread, plural, waitingFloor, waitingOf } from "./common.mjs";
import { awayOf, goneOf, loginsOf, usedLine, usedParts } from "./logins.mjs";

export const signInHref = (login) => `${hrefOf("connections-sign-in", login.host === null ? null : { host: login.host, connection: login.id })}#p-wsia-steps`;
/** Whether this reader can sign a login in: its machine then says on the page what it can do. Not one that its machine no longer has. */
export const maySignIn = (view, login) => canAct(view) && login.host !== null && !deploymentUnread(view) && !goneOf(loginsOf(view), login);

/**
 * The button of a login's sign-in: first of its card's where a person has to, and else there all the same, also of a login whose state nobody
 * could tell: a new sign-in can be what puts that right. A machine that is off is opened, since it keeps the sign-in.
 */
export function signInButton(view, login, { kind = null } = {}) {
  if (!maySignIn(view, login)) return null;
  if (awayOf(loginsOf(view), login)) return ui.btn({ href: hrefOf("host", { name: login.host }), kind: ["sm", "ghost"], icon: "chev-r", label: `Open ${login.host}` });
  const at = signInStands(login, view.now), soon = at?.soon === true;
  return ui.btn({ href: signInHref(login), kind: kind ?? ["sm", ...(soon ? [] : ["ghost"])], icon: "plug", label: html`${at === null || at.kind === "out" ? "Sign in" : soon ? "Sign in now" : "Sign in again"}<span class="sr"> to ${login.title}</span>` });
}

/** Its mark: a red triangle for one that is out, a yellow clock for one that ends soon, and an empty slot for any other. */
export const signInMark = (at, how = {}) => ui.mark(at?.kind === "out" ? "fix" : at?.soon ? "soon" : null, at?.kind === "out" ? { word: "Signed out", ...how } : at?.kind === "over" && at.named ? { word: "Ended", ...how } : how);

/** The form of `signInText` for a page: with the time a login is out since, where its machine says it. */
export function signInWords(login, now) {
  const at = signInStands(login, now);
  return at?.kind === "out" && at.since !== null ? html`Signed out since ${clockHtml(at.since, now)}` : signInText(login, now);
}

/** The foot of a login's card on Subscriptions: until when it is signed in, and the button. */
export function signInFoot(view, login) {
  const at = signInStands(login, view.now);
  const button = signInButton(view, login);
  if (at === null) return button === null ? null : html`<div class="lgc-e"><span>When it ends is not known</span>${button}</div>`;
  return html`<div class="lgc-e${at.kind === "out" ? " lgc-e--out" : at.soon ? " lgc-e--soon" : ""}"><span>${at.soon ? signInMark(at, { beside: true }) : null}<span>${signInWords(login, view.now)}</span></span>${button}</div>`;
}

const USES = 2;
/** Who uses a login, as the words of a line: "docs and Nightly tests use it", or null where that is not known. */
export function usesIt(m, login) {
  const parts = usedParts(m, login, { plain: true, first: true });
  if (!Array.isArray(parts)) return null;
  return html`${usedLine(parts, USES)} ${parts.length === 1 ? "uses" : "use"} it`;
}

/**
 * What to say of a login that is out or ends soon, as `{ title, small }`. `waits` is how many jobs wait for it, null where this reader is not told.
 * Where the waiting jobs were not read, or only in part, a count is a floor and none is not known, so it never says that no job waits.
 */
export function signInNeed(view, m, login, waits = 0) {
  const now = view.now, line = waitingOf(view.data?.snapshot), whole = line !== null && waitingFloor(line) === null;
  const at = signInStands(login, now), name = m.agent ? "A subscription" : login.title;
  if (at === null || !at.soon) return null;
  const uses = m.agent ? null : usesIt(m, login), used = uses === null ? null : html`${uses}. `;
  if (at.kind === "out") return { title: `${name} is signed out`, small: waits === null || (waits === 0 && !whole) ? "A person has to sign in again." : waits > 0 ? `${whole ? "" : "At least "}${plural(waits, "job waits", "jobs wait")} for it.` : html`${used}No job waits for it yet.` };
  return { title: at.kind === "over" ? at.named ? `${name}: its sign-in has ended` : `${name} was expected to end by now` : `${name} ends ${endsBetween(at, now)}`, small: at.kind === "over" && at.named ? html`${used}A person has to sign in again.` : html`${used}${login.keepsSignIn === false ? "Its jobs wait while you sign in." : "Sign in now, and nothing waits."}` };
}

/**
 * The logins a person has to sign in to, as Needs a look's items on Home and System (`healthOf`): one that ends soon, and one that is out with
 * no job behind it. `waits` are the ones jobs wait for (`waitsNeedingAPerson`), which are Needs you's own. An agent's copy names no login on
 * either side, so of the logins that are out as many are left out as wait there, and never one that ends soon. The ones that are out first, then the
 * first to end: a page that shows a few of them shows those. A page without Needs you hands over `waitsFor` instead: how many jobs wait for a
 * login, or null where its reader is not told.
 */
export function signInProblems(view, waits, waitsFor = () => 0) {
  const m = loginsOf(view), own = waits.filter((w) => w.kind === "subscription-sign-in");
  const closed = m.agent && Array.isArray(view.data?.snapshot?.signInsSoon) ? view.data.snapshot.signInsSoon : null;
  if (m.unread && closed === null) return [];
  let unnamed = own.filter((w) => typeof w.id !== "string").length;
  return byEnd(closed ?? m.logins, view.now).flatMap((login) => {
    const need = signInNeed(view, m, login, waitsFor(login));
    if (need === null || own.some((w) => typeof w.id === "string" && w.id === login.id && (typeof w.host !== "string" || w.host === login.host))) return [];
    if (unnamed > 0 && signInStands(login, view.now).kind === "out") { unnamed -= 1; return []; }
    const at = signInStands(login, view.now), out = at.kind === "out";
    return [{ id: login.id ?? null, provider: login.provider, kind: out ? "subscription-sign-in" : "subscription-ends", title: need.title, small: need.small, short: out ? "a subscription is signed out" : at.kind === "over" && at.named ? "a sign-in has ended" : "a sign-in ends soon", rowHref: view.role === "agent" ? null : signInHref(login), acts: signInButton(view, login, { kind: ["sm"] }), mark: signInMark(at) }];
  });
}

/** How many of them stand on Home or in one card. The page's list on top has every one. */
export const SIGN_INS_MAX = 3;
/** The same on Home, a line each under where the work is, beside the other things that are wrong and stand on no other panel. */
export function homeSignInLines(view, waits) {
  const all = signInProblems(view, waits), more = all.length - SIGN_INS_MAX;
  const tone = (list) => (list.some((it) => it.kind !== "subscription-ends") ? "failed" : "attention");
  const lines = all.slice(0, SIGN_INS_MAX).map((it) => html`<p class="fl__h tone-${tone([it])}"><span class="dot"></span><span><b>${it.title}.</b> ${it.small}${it.acts === null ? null : html` ${it.acts}`}</span></p>`);
  return html`${lines}${more <= 0 ? null : html`<p class="fl__h tone-${tone(all.slice(SIGN_INS_MAX))}"><span class="dot"></span><span><a class="link" href="${hrefOf("connections-sign-in")}">${plural(more, "more login")}</a> to sign in to.</span></p>`}`;
}
