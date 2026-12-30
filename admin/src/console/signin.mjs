/**
 * The sign-in pages' content (issue #737, the WorkSignIn card; issue #711): the token form with the help
 * that says where a token and a link come from, and the one-time link's page. `shell.mjs` draws the frame around them
 * (`loginPage`, `loginCodePage`); this module never imports the shell, so the shell's page table and this content stay
 * one way round.
 *
 * EVERY STATE IS SERVER MARKUP. The browser script switches between states and never writes markup here: each notice
 * the page can show (why a session ended, why a sign-in was refused, the console being out of reach) and each state of
 * the link page is drawn by the server, hidden but the one it chose, and the script reveals one (`hidden`) and sets the
 * server's own refusal sentence through `textContent` (`[data-notice-text]`). So every state is a fragment a golden can
 * pin, and a query string can only select one of these sentences, never put its own bytes on the page
 * (`session-ends.mjs` `endedReasonOf`).
 *
 * THE TOKEN IS THE LAST WAY IN, AND FOLDED (issue #1362, the WorkSignIn card): a person at this computer approves a window, one anywhere
 * else types a code. The code is one field of eight characters, as the terminal prints it, not a box for each: it can be pasted.
 *
 * THE IDS THE SCRIPT FINDS (`#login-form`, `#token`, `#notice`, and since issue #882 `#code-form` and `#signin-code`) are
 * drawn here by hand, with the kit's class names: the kit refuses to write them (`kit.mjs` `RESERVED_IDS`), so no other
 * element of a page can take one.
 *
 * TWO WAYS IN ON ONE CARD (issue #882): the Sign-in code a person types, read off `pi-dispatch-console link` (first, since
 * it is the one a person on another computer or a phone can use), and the console token. Each is its own form posting to
 * its own route, so a refusal says which was wrong. The code's form has no Remember box: a code the host made remembers
 * the browser where the console may (`server.mjs` `startSession`). The token's box starts ticked.
 *
 * WITHOUT JAVASCRIPT A PAGE SHOWS ONLY WHAT WORKS. Signing in is the script's: it posts the token or the link's code as
 * JSON, which a plain form cannot send. So what only the script can make true is drawn
 * `hidden data-reveal`: the token form with the sentence that leads into it, and the link page's first state ("Signing
 * in with a one-time link", which without a script would never happen). The script's first act on either page is to
 * remove `hidden` from every `[data-reveal]` (`script.mjs`; the contract is that and nothing else), so with a script
 * the page is as the card draws it, and without one it says first, in its card, that the console needs JavaScript to
 * sign in (`NO_SCRIPT_TEXT`), and nothing it cannot do. What stays true without a script stays shown: why a session
 * ended, the help that says where a token or a link comes from (commands run elsewhere), and where the console answers.
 *
 * NO TOKEN PREFIX, ANYWHERE. A token starts with a fixed prefix, and the server's leak canary fails on any page that
 * holds it, so the field has no placeholder and the help names the commands that print a token, never its shape.
 *
 * WHERE IT ANSWERS (the footer) follows the console's own listen address: its loopback address, its unix socket, or, for
 * a public bind, nothing about loopback at all (the page never claims what the bind does not make true).
 */
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { CONSOLE_HOSTNAME, isLocalhostAddress, isLoopbackAddress } from "./listen.mjs";
import { ENDED_REASONS, LAN_SIGN_IN_NOTICES, SIGN_IN_NOTICES, endedNotices } from "./session-ends.mjs";

/** The notices a link page can show: it has no ended session and no token to be wrong, so a subset of the sign-in's. */
export const LINK_NOTICES = Object.freeze(["unreachable", "rate", "tokens", "audit", "other"]);

/** The link page's states (the WorkSignIn card): signing in, used or unknown, expired, a browser already signed in, a link with no code; and an invitation's two (issue #1734, the WorkViewerCalm card): what it is, with its one button, and one that no longer works. */
export const LINK_STATES = Object.freeze(["wait", "used", "expired", "signed-in", "nocode", "invited", "invite-late"]);

/** The sentence a page without JavaScript shows; the sign-in posts JSON from the script, so it cannot work without it. */
export const NO_SCRIPT_TEXT = "The console needs JavaScript to sign in.";

/** The attributes of a part only the script can make true: drawn hidden, revealed by the script as the page loads. */
const REVEAL = html` hidden data-reveal`;

/** The help's commands: the one to remember, its spelling for a folder without the shortcut, pi's, and the token a host can make. */
const CONSOLE_HERE = Object.freeze(["./pi-dispatch", "console"]);
const CONSOLE_INSTALLED = Object.freeze(["./node_modules/.bin/pi-dispatch", "console"]);
const PI_LINK = Object.freeze(["/dispatch", "console", "--link"]);
const TOKEN_ADD = Object.freeze(["pi-dispatch-console", "token", "add", "--name", "<you>", "--role", "operator"]);
/** The command that prints a sign-in code (issue #882), and a link beside it: the one the sign-in page's help leads with. */
const LINK_PRINTED = Object.freeze(["./node_modules/.bin/pi-dispatch-console", "link"]);

/**
 * The sign-in page's help (issue #882, review): it answers "No code yet?" with the command that prints one, first, and
 * only then the commands that open the console already signed in, for a person at the host itself (they print no code:
 * they hand a link to this host's own browser). A token, made on the host, is behind its disclosure.
 */
export const SIGN_IN_HELP = Object.freeze({
  heading: "No code yet?",
  code: "Run this on the host. It prints a code to type above, and a link:",
  here: "On the host itself, this opens the console already signed in:",
});

/** How to get a fresh link, said the same way wherever one is needed. */
const NEW_LINK = html`<p class="muted">Run this in your deployment folder to sign in:</p>${ui.cmd([...CONSOLE_HERE])}<p class="muted">If that file is not there:</p>${ui.cmd([...CONSOLE_INSTALLED])}<p class="muted">On a global install: <span class="code">pi-dispatch console</span></p><p class="muted">Or in pi:</p>${ui.cmd([...PI_LINK])}`;

/**
 * The footer's sentence by where the console listens (see the header); null says nothing. `localhost` (issue #882) is a
 * console on 127.0.0.1 or ::1, the address every command prints as `pi-dispatch.localhost` (`CONSOLE_HOSTNAME`);
 * `loopback` another loopback address, which no `localhost` name reaches.
 */
export const LISTEN_FOOTERS = Object.freeze({
  localhost: `This console answers at ${CONSOLE_HOSTNAME}, on this host only. Reach it here, or through an SSH tunnel.`,
  loopback: "This console answers on this host's loopback address only. Reach it on this host, or through an SSH tunnel.",
  unix: "This console answers on its unix socket only. Reach it on this host, or through an SSH tunnel to the socket.",
  // Issue #882: the page as a device on the network sees it, on the opt-in LAN listener (lan.mjs).
  lan: "You reached this console over the local network, in plain HTTP. This browser is not remembered here; on the host, or through an SSH tunnel, it can be.",
  public: null,
});

/**
 * Where the console listens, as a footer's key. `listen` is a word, as `server.mjs` passes it after judging its own
 * listen address: `"tcp"` (a TCP listener on a loopback address; a non-loopback one is `"public"`), `"unix"` or
 * `"public"`, or `"loopback"` for the same as `"tcp"`; or the config's listen address itself (`{ kind: "tcp", host }`,
 * `{ kind: "unix" }`), judged here, where 127.0.0.1 and ::1 are `localhost` (issue #882). Anything else, and no value,
 * draws nothing: the page never claims a bind it was not told of.
 */
function listenKey(listen) {
  if (listen === "tcp") return "loopback";
  if (typeof listen === "string") return Object.hasOwn(LISTEN_FOOTERS, listen) ? listen : "public";
  if (listen?.kind === "unix") return "unix";
  if (listen?.kind === "tcp" && typeof listen.host === "string" && isLocalhostAddress(listen.host)) return "localhost";
  if (listen?.kind === "tcp" && typeof listen.host === "string" && isLoopbackAddress(listen.host)) return "loopback";
  return "public";
}

/** A positive whole number, or undefined (so `endedNotices` keeps its default rather than printing a wrong limit). */
const limitOf = (n) => (Number.isSafeInteger(n) && n > 0 ? n : undefined);

/**
 * The notice a page opens with: `"ended-<reason>"` for a reason in `ENDED_REASONS`, a `SIGN_IN_NOTICES` kind as itself
 * (a panel golden draws a refusal this way; the server sends only an ended reason), else none. The two lists share no
 * name, so a value can only mean one of them.
 */
function noticeKey(notice) {
  if (typeof notice !== "string") return null;
  if (ENDED_REASONS.includes(notice)) return `ended-${notice}`;
  return Object.hasOwn(SIGN_IN_NOTICES, notice) ? notice : null;
}

/** One notice: a small banner in a `[data-notice]` box, hidden unless it is the one shown. */
function noticeBox(key, n, shown) {
  // The `other` notice's body is the server's own refusal sentence, which the script sets through textContent; every
  // other body is the catalog's, its commands in the code face.
  const body = key === "other" ? html`<span data-notice-text></span>` : ui.withCode(n.body);
  return html`<div data-notice="${key}"${key === shown ? null : html` hidden`}>${ui.banner({ status: n.status, icon: n.icon, sm: true, title: n.title, body })}</div>`;
}

/** `#notice`: a polite live region, always drawn, holding `entries` (`[key, notice]`), all hidden but `shown`. */
function noticeRegion(entries, shown) {
  return html`<div id="notice" class="signin__notice" aria-live="polite">${entries.map(([key, n]) => noticeBox(key, n, shown))}</div>`;
}

/** The "pi" mark of the link page's states (the brand pill's own circle, drawn larger), and the sign-in card's with the name beside it (the WorkSignIn card). */
const MARK = html`<span class="brandpill__m signin__mark" aria-hidden="true">pi</span>`;

const LOGO = html`<div class="signin__logo"><span class="brandpill__m" aria-hidden="true">pi</span><b>pi-dispatch</b></div>`;

/**
 * The first thing in either page's card: without a script, the sentence that says why nothing here can sign in, as a
 * notice (the card's notices are banners). A browser that runs scripts does not render a `<noscript>`'s content.
 */
const NO_SCRIPT = html`<noscript>${ui.banner({ status: "attention", icon: "info", sm: true, title: NO_SCRIPT_TEXT })}</noscript>`;

/** The sign-in form's Remember choice (issue #849): its words, and the sentence under them that says what it means and where not to use it. */
export const REMEMBER_LABEL = "Remember this trusted device";
export const REMEMBER_HINT = "Stay signed in on this browser across idle time and restarts, until you sign out. Only on a browser that is yours alone.";

/**
 * The Remember choice, ticked to start with (issue #882): staying signed in is what nearly everyone wants on a browser of their own, and the hint
 * says when to untick it. (Issue #849 drew it never ticked, and people missed it.) Its input is found by name inside the form (`#login-form`'s
 * `remember`), so it adds no id the kit would have to reserve.
 */
const REMEMBER_CHOICE = html`<label class="signin__remember"><input type="checkbox" name="remember" checked><span><b>${REMEMBER_LABEL}</b><small>${REMEMBER_HINT}</small></span></label>`;

/** The Sign-in code field's words (issue #882): its label, and the sentence under it that says where a code comes from and how long it lasts. */
export const CODE_LABEL = "Sign-in code";
export const CODE_HINT = "The 8 characters `pi-dispatch-console link` prints. It works once, within 5 minutes, and this browser then stays signed in until you sign out, so use it on a browser that is yours.";

/**
 * The Sign-in code form (issue #882). Typing is forgiving (`login-codes.mjs` `shortCodeOf`), so the field asks for no
 * pattern; `one-time-code` lets a phone offer a code it was sent, and capitals are what the terminal shows. Its
 * placeholder is the code's shape, never a code.
 */
const codeForm = (hint) => html`<form id="code-form" class="signin__form" autocomplete="off"${REVEAL}><div class="field"><label for="signin-code">${CODE_LABEL}</label><input id="signin-code" class="input input--code" name="code" type="text" inputmode="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="32" placeholder="XXXX-XXXX" required aria-describedby="notice"><p class="signin__hint muted">${ui.withCode(hint)}</p></div><button class="btn btn--primary btn--lg" type="submit">Sign in</button></form>`;

/**
 * Signing in by approving a window on the host (issue #882, approve-dialog.mjs): drawn only where this console can show
 * one (`approve`), first, since it asks for nothing to be typed. The waiting line names the match code the host's window
 * shows too, so the person can tell their own request from another (the script fills it in).
 */
export const APPROVE_LABEL = "Sign in on this computer";
export const APPROVE_HINT = "This computer shows a window asking to let this browser in. No code or token is needed, and the browser then stays signed in until you sign out, so use it on a browser that is yours.";
export const APPROVE_WAIT = "Allow it in the window this computer shows. The code there should be";
const approveForm = (label, hint, wait) => html`<form id="approve-form" class="signin__form" autocomplete="off"${REVEAL}><button class="btn btn--primary btn--lg" type="submit">${label}</button><p class="signin__hint muted">${hint}</p><p id="approve-wait" class="signin__hint" role="status" aria-live="polite" hidden>${wait} <b class="code" data-approve-match></b>.</p></form>`;

/**
 * The page as a device on the local network sees it (issue #882, `PI_CONSOLE_LAN`, lan.mjs). There "this computer" is
 * the person's phone or laptop, not the host, and a browser is never remembered over plain HTTP (server.mjs
 * `rememberTransportOk`), so every sentence that says either is said for that device instead: the lead-in, the
 * approval button and its lines, the code's hint, and the three approval notices (session-ends.mjs
 * `LAN_SIGN_IN_NOTICES`). The rest of the page is the same.
 */
export const LAN_WORDS = Object.freeze({
  lead: "Ask the host to let you in, type a sign-in code from the host's terminal, or paste a console token.",
  approveLabel: "Ask the host to let me in",
  approveHint: "The computer this console runs on shows a window with this device's address and a code. When someone there allows it, this browser is signed in for this visit: over the network it is not remembered.",
  approveWait: "Ask whoever is at that computer to allow it. The code there should be",
  codeHint: "The 8 characters `pi-dispatch-console link` prints on the host. It works once, within 5 minutes, and signs this browser in for this visit: over the network it is not remembered.",
});

/**
 * The sign-in panel: `notice` (see `noticeKey`), the console's session `limits` (`{ idleMinutes, maxHours }`, so the
 * ended notices state the limits it runs with) and where it `listen`s (`listenKey`). The forms and their lead-in are the
 * script's to reveal (see the header). `remember` draws the Remember choice (issue #849), only where the console would
 * remember this browser (`server.mjs` `rememberableHere`): never on a Windows host or over plain HTTP across a network.
 */
export function signInContent({ notice = null, limits = {}, listen = null, next = undefined, arrival = false, remember = false, approve = false } = {}) {
  const ended = endedNotices({ idleMinutes: limitOf(limits?.idleMinutes), maxHours: limitOf(limits?.maxHours) });
  const lan = listenKey(listen) === "lan";
  const entries = [...ENDED_REASONS.map((r) => [`ended-${r}`, ended[r]]), ...Object.entries(SIGN_IN_NOTICES).map(([k, n]) => [k, lan ? LAN_SIGN_IN_NOTICES[k] ?? n : n])];
  const footer = LISTEN_FOOTERS[listenKey(listen)];
  const lead = lan ? LAN_WORDS.lead : approve ? "Sign in on this computer, type the sign-in code from your terminal, or paste a console token." : "Type the sign-in code from your terminal, or paste a console token.";
  // `data-next` and `data-arrival` are the script's: where a sign-in returns to (a value the page parser accepted), and to check first whether this
  // browser is already signed in (`server.mjs` `getLogin`).
  return html`<section id="p-signin" data-panel${next === undefined ? null : html` data-next="${next}"`}${arrival ? html` data-arrival` : null}><div class="card signin">
${NO_SCRIPT}
${LOGO}
<h2>Sign in to the console</h2>
<p class="muted"${REVEAL}>${lead}</p>
${noticeRegion(entries, noticeKey(notice))}
${approve ? html`${lan ? approveForm(LAN_WORDS.approveLabel, LAN_WORDS.approveHint, LAN_WORDS.approveWait) : approveForm(APPROVE_LABEL, APPROVE_HINT, APPROVE_WAIT)}<p class="signin__or faint"${REVEAL}>or</p>
` : null}${codeForm(lan ? LAN_WORDS.codeHint : CODE_HINT)}
<details class="wf-fold"${REVEAL}><summary>${ui.icon("chev-r", { size: "sm" })}<b>Paste a console token</b></summary><div class="wf-fold__b">
<form id="login-form" class="signin__form" autocomplete="off"${REVEAL}><div class="field"><label for="token">Console token</label><input id="token" class="input input--code" name="token" type="password" autocomplete="off" spellcheck="false" required aria-describedby="notice"></div>${remember ? REMEMBER_CHOICE : null}<button class="btn btn--lg" type="submit">Sign in with the token</button></form>
</div></details>
<div class="signin__help"><p class="signin__help-h">${SIGN_IN_HELP.heading}</p><p class="muted">${SIGN_IN_HELP.code}</p>${ui.cmd([...LINK_PRINTED])}<p class="muted">${SIGN_IN_HELP.here}</p>${ui.cmd([...CONSOLE_HERE])}<p class="muted">If that file is not there:</p>${ui.cmd([...CONSOLE_INSTALLED])}<p class="muted">On a global install: <span class="code">pi-dispatch-console link</span> and <span class="code">pi-dispatch console</span></p><p class="muted">Or in pi:</p>${ui.cmd([...PI_LINK])}<details><summary>Make a token instead</summary><p class="muted">On the host, with your own name in place of &lt;you&gt;. In a local install it is under <span class="code">./node_modules/.bin/</span>:</p>${ui.cmd([...TOKEN_ADD])}</details></div>
${footer === null ? null : html`<p class="signin__foot faint">${footer}</p>`}
</div></section>`;
}

/** The link to the token form, which every state of the link page offers. */
const TOKEN_INSTEAD = html`<a class="link signin__alt" href="/login">Sign in with a token instead</a>`;

/**
 * One state of the link page: its tile, heading and sentence, then what it offers. The state the page opens in is the
 * script's to reveal, like every other (see the header): a page without a script shows none of them.
 */
function linkState(state, shown, { status, icon, title, body }) {
  return html`<div class="signin__state" data-link-state="${state}"${state === shown ? REVEAL : html` hidden`}><div class="signin__top">${MARK}${ui.tile(status, { icon })}</div><h2>${title}</h2>${body}${TOKEN_INSTEAD}</div>`;
}

/** An invitation's state: for somebody who knows nothing of this console, so with no command of its host. */
function inviteState(state, shown, body) {
  return html`<div class="signin__state" data-link-state="${state}"${state === shown ? REVEAL : html` hidden`}><div class="signin__top">${MARK}</div>${body}</div>`;
}

/**
 * The one-time link's page, in `state` (`LINK_STATES`; the server draws `wait`, and the script switches to `used` or
 * `nocode`): what is happening, the command for a new link where one is needed, and the token form's link. `notice` is
 * one of `LINK_NOTICES` to draw shown, for a panel golden alone (as `signInContent`'s refusals): the server draws none,
 * and the script shows the one an answer selects.
 */
export function linkContent({ state = "wait", notice = null, invite = { by: "", name: "" } } = {}) {
  const shown = LINK_STATES.includes(state) ? state : "wait";
  const states = [
    linkState("wait", shown, { status: "running", icon: "hourglass", title: "Signing in with a one-time link", body: html`<p class="muted">This takes a moment. The link is taken out of your browser history first, so it cannot be used again from there.</p>` }),
    linkState("used", shown, { status: "failed", icon: "failed", title: "This sign-in link is used, expired or unknown", body: html`<p class="muted">A link works once, for 60 seconds.</p>${NEW_LINK}` }),
    // Best effort: an expired code is told apart only while its file is still there, and sweeps remove it, so an old link often reads as `used`.
    linkState("expired", shown, { status: "attention", icon: "attention", title: "This sign-in link has expired", body: html`<p class="muted">A link works for 60 seconds after it is made.</p>${NEW_LINK}` }),
    linkState("signed-in", shown, { status: "ok", icon: "done", title: "You are already signed in", body: html`<p class="muted">This browser is signed in already. To sign in as someone else, sign out and make a new link.</p><a class="link" href="/">Go to the console</a>` }),
    linkState("nocode", shown, { status: "attention", icon: "attention", title: "This link carries no code", body: html`<p class="muted">Copy the whole link, or make a new one.</p>${NEW_LINK}` }),
    // The script writes the two names, which it asks the console for: a link can claim nothing about who sent it. Opening the page signs nobody in; the button does.
    inviteState("invited", shown, html`<h2><span data-invite-by>${invite.by === "" ? "Someone" : invite.by}</span> invites you to look along</h2><p class="muted">You see what pi works on here. You cannot change or break anything.</p><button class="btn btn--primary btn--lg" type="button" data-invite-in><span>Come in as <span data-invite-name>${invite.name}</span></span></button><p class="muted">The link works once. You are signed out again after a while, and then need a new one.</p>`),
    inviteState("invite-late", shown, html`<h2>This link was used, or is too old</h2><p class="muted">Ask the person who sent it for a new one. That takes a minute.</p>${TOKEN_INSTEAD}`),
  ];
  const entries = LINK_NOTICES.map((k) => [k, SIGN_IN_NOTICES[k]]);
  return html`<section id="p-link" data-panel><div class="card signin">
${NO_SCRIPT}
${states}
${noticeRegion(entries, LINK_NOTICES.includes(notice) ? notice : null)}
</div></section>`;
}
