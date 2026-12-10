/**
 * The frame every console page is drawn in (issue #737, the Pulse design's Shell card): the skip link, the icon sprite,
 * the top bar (the pi-dispatch pill, the pill navigation, the Search button, the live state, the theme button, the
 * read-only chip, who is signed in and sign-out), then `<main>` with the page's title bar and its content. The sign-in pages get the same
 * frame with a top bar of two things only (the SignIn card's): the pi-dispatch pill and the theme button, since nobody
 * is signed in yet.
 *
 * WHY HERE AND NOT IN `pages.mjs` OR `html.mjs`. A class the Pulse bundle styles, written in `pages.mjs`, would couple the
 * document and shell modules. And `html.mjs` cannot import this
 * module: the sprite is built with `html` while `pulse-icons.mjs` loads, which would be before `html.mjs` had run.
 *
 * WHAT THE SCRIPT RELIES ON, kept by every page: `#logout` (sign-out), `#live-status` with its `[data-live-word]`
 * (the live pill, on live pages only), `[data-theme-toggle]` (drawn `hidden`; the script reveals it where it can set
 * the cookie, the sign-in pages included), `details.more` where a bar still draws one (none since issue #1259),
 * `nav.pillnav` with its `aria-current="page"` pill (scrolled into view once on load where the navigation scrolls, on a
 * phone) and `#main` (the skip link's target, focusable with `tabindex="-1"`). The Search button (PR 4) is a plain
 * link to the runs page's search field (`SEARCH_HREF`), which the script focuses there.
 *
 * `top--ro` MARKS A READ-ONLY CONSOLE'S BAR. Its end holds one more part (the read-only chip), so the stylesheet lays
 * the bar out on one row only from a wider viewport (`SHELL_CSS`). The class is the server's, from the console's own
 * setting: the layout follows the viewport and this class alone, never what the script changes (the live word, the
 * revealed theme button), so the bar keeps its height whatever the stream says.
 *
 * THE PARKED COUNT IS A PANEL. It moves while a page is open, so it is `<span id="p-nav-parked" data-panel>` inside the
 * Parked pill, and the live stream swaps its inner HTML like any panel's (`pages.mjs` `pagePanels` sends it on a live
 * page). It is drawn only from a count that is known: an unreadable or partial parked list draws no bubble, never a 0
 * that reads as "nobody is waiting".
 *
 * SO IS A PAGE'S HEADLINE (PR 3 of issue #737). The overview's line under its title ("All clear. 4 jobs running,
 * nothing needs you.") changes while the page is open, and the title bar is the frame's static markup, so the line is
 * `<span id="p-headline" data-panel>` inside the title bar's `p.titlebar__sub`, drawn only for a page that has one
 * (`shellHtml`'s `headline`). The span carries its `id` and `data-panel` and nothing else, as every panel element does;
 * the paragraph around it is the frame's.
 *
 * EVERY STATE THE SCRIPT CAN SWITCH TO IS DRAWN HERE, HIDDEN (PR 2 of issue #737). The live notes (`LIVE_NOTES`: the
 * console out of reach, the stream refused, the session over, the data shown as last seen) are all in `#live-note`,
 * each hidden; the write flow's one slot (`#confirm-slot`) is drawn for an operator who can write, and the note a panel
 * kept still carries (`<template id="held-note">`) on every live page, for every role: a viewer's runs filters, and a
 * read-only console's, hold their panel too, and a page that is not live is never updated, so it never holds one. The
 * script reveals, fills in text and moves the slot; it never writes their markup, so each can be pinned by a golden. A
 * page drawn once (not live) says when, beside a Reload, in its title bar: nothing on it moves, and the reader should
 * know how old it is.
 *
 * `frameHtml` is the same frame for a page that is not a screen: the sign-in pages (`signin.mjs`'s content) and the
 * error pages (`error-pages.mjs`), with the signed-in bar when there is a session to show and the sign-in bar (the pill
 * and the theme button) otherwise.
 */
import { confirmSlotHtml, doneBannerHtml, heldNoteHtml } from "./confirm-view.mjs";
import { html, page } from "./html.mjs";
import * as ui from "./kit.mjs";
// A cycle by design: `pages.mjs` draws through `shellHtml`, and this module reads the page table. Neither touches the
// other's exports while it loads, only when a page is drawn, which ES modules allow.
import { PAGES, pageQueryString } from "./pages.mjs";
import { dataUnread } from "./panels/common.mjs";
import { RESTART_TITLE, restartBody } from "./restart-notice.mjs";
import { ICON_NAMES, SPRITE } from "./pulse-icons.mjs";
import { linkContent, signInContent } from "./signin.mjs";
import { themeLabel } from "./theme.mjs";
import { chatButtonHtml, chatDockHtml } from "./chat-dock.mjs";
import { SECTIONS } from "./sections.mjs";

/**
 * The navigation (issue #1259, the bar #1257 decided): the eight sections in their order, each pill the page its section
 * opens on (`sections.mjs`). Every page is in one section (`PAGES[name].section`) and lights its pill; there is no More
 * menu, since Models is a tab of Spend and the audit log one of Settings. The shell test holds `NAV` to the pages with a
 * `nav` label.
 */
export const NAV = Object.freeze(SECTIONS.map((s) => s.page));

/** The section a page lights, by its page name: a resident's kept file is the resident's, so it lights Automation. */
function sectionPageOf(name, query) {
  if (name === "artifact" && typeof query?.resident === "string") return SECTIONS.find((s) => s.id === "automation").page;
  const id = PAGES[name]?.section ?? null;
  return id === null ? null : SECTIONS.find((s) => s.id === id)?.page ?? null;
}

/** The Parked count's panel id (see the header). */
export const NAV_PARKED_ID = "p-nav-parked";

/**
 * The live pill's attribute on a page the server drew over data it could not read (`dataUnread`, issue #962): the
 * script starts from it, so the pill never says Live between the stream opening and the hub's first word on it.
 */
export const LIVE_UNREAD_ATTR = "data-unread";
if (LIVE_UNREAD_ATTR !== "data-unread") throw new Error("shell: the live pill's unread attribute is written out in shellHtml");

/** The headline's panel id (see the header): the line under a page's title that says what needs the person. */
export const HEADLINE_ID = "p-headline";

/**
 * The panels the frame draws, not a page: each a `<span id data-panel>` the live stream swaps like a page's
 * `<section>`. The pages' panel lists (`pages.mjs`) and the panel checks take the span ids from here.
 */
export const SHELL_PANEL_IDS = Object.freeze([NAV_PARKED_ID, HEADLINE_ID]);

/**
 * The live pill's states (the LiveStates card): its classes, its word, and the sentence in its tooltip. `start` is the
 * server's first draw, before the script has opened the stream (and what stays without a script); the script switches
 * between the other five, written from this table so its words are these. `held` (issue #962) is a stream that is open
 * over a page the console could not read whole (its data, a part of it, or for `event: stale` the tokens file or a
 * device record, so its sentence names none of them): the page then shows what it last read, or says what is not known,
 * and a pill that said Live there would vouch for it. It is Not live's class and word with a sentence of its own, so the
 * bar is drawn in no way it was not before. Signed out is drawn in the muted colours of
 * Not live with the sign-out glyph in place of the dot (`live--out`; the pill holds both, `SHELL_CSS` shows one), so a
 * stopped stream and an ended session do not look alike. The classes are the whole state: what the pill shows (the
 * dot, a glyph, the word) is the stylesheet's choice from them, so the script, and anything else that sets a state,
 * only switches classes and text.
 */
export const LIVE_STATES = Object.freeze({
  start: Object.freeze({ cls: "live live--off", word: "Not live", title: "Not live until this page's script connects to the console's stream." }),
  on: Object.freeze({ cls: "live", word: "Live", title: null }),
  retry: Object.freeze({ cls: "live live--retry", word: "Reconnecting", title: "The page stays as it is and tries again every 2 seconds." }),
  off: Object.freeze({ cls: "live live--off", word: "Not live", title: "Not live: reload after closing another console tab." }),
  held: Object.freeze({ cls: "live live--off", word: "Not live", title: "Not live: the console could not read all it needs for this page, so the page shows what it last read or says what is not known. It tries again by itself." }),
  out: Object.freeze({ cls: "live live--off live--out", word: "Signed out", title: null }),
});

/**
 * The glyph each state that is not Live shows ON A PHONE (issue #737's third review), by the class that marks the state:
 * a retry arrow for Reconnecting, the stop square for Not live (the server's first state too; the LiveStates card's own
 * "not live" mark), the sign-out arrow for Signed out. Live is the dot. On a phone the pill is ONE 16 px slot holding
 * one of those four marks and its word is hidden from view (kept for a screen reader), so no state and no reconnect can
 * change the bar's size there: the second review's phone pill showed a word for every state but Live, and the first
 * load (drawn Not live, then Live a moment later) or a reconnect moved the page by a row. A shape per state, not a
 * colour alone; each mark is drawn in its state's ink on the canvas, at 3:1 or more in both themes
 * (`console-stylesheet.test.mjs` measures them). Above a phone the pill keeps the dot and the word, and only Signed out
 * shows its glyph. Each is a sprite icon, drawn once by the server with the class `live__<state>`; `SHELL_CSS` shows the
 * state's one.
 */
export const LIVE_GLYPHS = Object.freeze({ retry: "rerun", off: "cancel", out: "logout" });

for (const name of Object.values(LIVE_GLYPHS)) if (!ICON_NAMES.includes(name)) throw new Error(`shell: the live glyph ${name} is not in the sprite`);

/** A live state's glyph: the sprite's `name` at the small icon size (`kit.icon`'s markup) with the state's class. */
const liveGlyph = (state, name) => html`<svg class="ic ic--sm live__${state}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

/** A role as the top bar names it. */
const ROLE_WORDS = Object.freeze({ operator: "Operator", viewer: "Viewer", agent: "Agent" });

/** Whether `role` may open page `name` (the route table's rule: an operator page is the operator's alone). */
const mayOpen = (name, role) => PAGES[name].auth !== "operator" || role === "operator";

/**
 * The Parked count a page's data knows, or null. From the snapshot when the page read one (`snapshot.parked`, the
 * unanswered parked runs the parked inbox lists; null when the snapshot or its parked list could not be read), else
 * from the fleet reader's `parkedCount` (`loadPageData` reads it for the pages that read no snapshot), the same rule
 * off the same cached window, so the count is the same on every page.
 */
export function navParkedCount(data) {
  const d = data ?? {};
  if (Object.hasOwn(d, "snapshot")) {
    const s = d.snapshot;
    if (!s || s.parkedUnreachable || !Array.isArray(s.parked)) return null;
    // Issue #917: and the open questions past the console's read bound, which Parked counts aloud.
    return s.parked.length + (Number.isSafeInteger(s.parkedQuestionsMore) && s.parkedQuestionsMore > 0 ? s.parkedQuestionsMore : 0);
  }
  return Number.isSafeInteger(d.parkedCount) && d.parkedCount >= 0 ? d.parkedCount : null;
}

/** The Parked count panel's inner HTML: the violet count when it is known and above zero, else nothing. */
export function navParkedHtml(data) {
  const n = navParkedCount(data);
  return n === null || n === 0 ? html`` : ui.count(n, "parked", { label: `${n} unanswered` });
}

/** The read-only banner's title (the AccessStates card), shown on every page of a console started read-only. */
export const READ_ONLY_TITLE = "This console is read-only";

/** The read-only banner's sentence: why, what it means, and what operators keep. */
const READ_ONLY_BODY = html`It was started with <span class="code">PI_CONSOLE_READ_ONLY=1</span>, so every change is refused and no page shows a form. Operators still see reasons, transcripts and the audit log.`;

/**
 * The restart banner (the AccessStates card, issue #845): what this console cannot pick up without a restart, from the
 * restart watch's notice (`restart-notice.mjs`), or nothing for none. Beside the read-only banner and drawn the same way,
 * for every signed-in role: it names settings and a database number, never a value or an address.
 */
export function restartBannerHtml(notice, { operator = false, readOnly = false } = {}) {
  if (notice === null || typeof notice !== "object" || typeof notice.title !== "string" || !Array.isArray(notice.reasons) || notice.reasons.length === 0) return null;
  // Issue #1293 (PR 4): an operator restarts the console from here where a service manager runs it (`console-restart`);
  // one it does not run says so, with the command folded below. Never for a `.env` to fix first, nor a read-only console.
  const act = operator && !readOnly && notice.title === RESTART_TITLE
    ? notice.managed === true
      ? ui.actForm({ action: "console-restart", label: "Restart the console", icon: "rerun" })
      : html`<p>No service manager runs this console, so it cannot restart itself: restart it on its host.</p>${ui.fallback([["pi-dispatch-console", "serve"]])}`
    : null;
  return ui.banner({ status: "attention", icon: "rerun", sm: true, title: notice.title, body: restartBody(notice), ...(act ? { actions: act } : {}) });
}

/**
 * The most live streams the whole console holds, every token together (`server.mjs` `STREAMS_TOTAL_MAX`). Written here
 * rather than imported, because the server imports this module and the notes are built as it loads; the shell test
 * pins the two equal.
 */
export const LIVE_STREAMS_TOTAL = 32;

/**
 * The notes a live page can show under its title bar (the LiveStates card), one at a time, each a small banner the
 * server draws hidden and the script reveals (`script.mjs`, which embeds these keys): the console out of reach (the
 * pill says Reconnecting; the page stays as it was), the stream refused (the pill says Not live: one token may hold
 * `maxStreams` streams), the session over (the pill says Signed out, and the page goes to sign-in, which says why), and
 * the data shown as last seen (the hub could not read the deployment and kept the panels; the time is the last good
 * render's, which the script writes into the title's `<time data-since>`). `{maxStreams}` in the limit note's body is
 * the console's own `PI_CONSOLE_MAX_STREAMS`, written in when the page is drawn.
 */
export const LIVE_NOTES = Object.freeze({
  retry: Object.freeze({ status: "attention", icon: "beat", title: "Console not reachable, retrying", body: "The page stays as it was. Live panels resume when the console answers." }),
  limit: Object.freeze({ status: "attention", icon: "slot", title: "Not live: this tab's live updates were refused", body: `One token may hold {maxStreams} live tabs, and the console ${LIVE_STREAMS_TOTAL} in all. This tab stays as it is; close another console tab, then reload. A run page with its transcript open counts as two.` }),
  out: Object.freeze({ status: "idle", icon: "logout", title: "Signed out", body: "Your session ended, so the live panels stopped. Going to sign-in, which says why." }),
  stale: Object.freeze({ status: "attention", icon: "clock", title: "Shown as last seen", body: "The console could not read the deployment's data; this is the page as it was last seen. The next refresh tries again." }),
});

/** A page's own address with its query: what Reload opens (a GET of the same page, so it works without the script). */
function selfHref(name, query) {
  return ui.pageHref(PAGES, name, new URLSearchParams(pageQueryString(name, query)));
}

/**
 * `#live-note`: a polite live region, always drawn on a live page, holding each of `LIVE_NOTES` hidden in its
 * `[data-live-note]` box. `maxStreams` is the token's stream limit; a value that is not one leaves the number out
 * rather than state a wrong one. `reload` is the page's own address, for the limit note's Reload.
 */
export function liveNoteHtml({ maxStreams = null, reload = null } = {}) {
  const limit = Number.isSafeInteger(maxStreams) && maxStreams >= 1 ? String(maxStreams) : null;
  const notes = Object.entries(LIVE_NOTES).map(([state, n]) => {
    let body = n.body;
    if (state === "limit") body = limit === null ? body.replace("One token may hold {maxStreams} live tabs, and the console", "One token may hold only a few live tabs, and the console") : body.replace("{maxStreams}", limit);
    // The stale note's time, written by the script; "at" shows only once there is one (`SHELL_CSS`).
    const title = state === "stale" ? html`${n.title}<span class="live-note__at"> at <time data-since></time></span>` : n.title;
    const actions = state === "limit" && reload !== null ? ui.btn({ kind: ["sm", "primary"], label: "Reload", href: reload }) : null;
    return html`<div data-live-note="${state}" hidden>${ui.banner({ status: n.status, icon: n.icon, sm: true, title, body, actions })}</div>`;
  });
  return html`<div id="live-note" class="live-note" aria-live="polite">${notes}</div>`;
}

/**
 * The title bar's end on a page drawn once (the LiveStates card: "Spend, Configuration and Audit are drawn once per
 * load and say when"): when it was drawn, as a `<time>` the script shows in the reader's own time, "not live", and
 * Reload. `now` is the page data's clock; a page with none says only that it is not live.
 */
function drawnHtml(now, reload, before = null) {
  const at = Number.isFinite(now) && Math.abs(now) <= 8.64e15 ? new Date(now) : null;
  const when = at === null ? html`Drawn once` : html`Drawn at <time datetime="${at.toISOString()}">${at.toISOString().slice(11, 16)} UTC</time>`;
  return html`<div class="titlebar__end">${before}<span class="drawn">${ui.icon("clock", { size: "sm" })}<span>${when} \u00b7 not live</span></span>${ui.btn({ kind: ["sm", "ghost"], icon: "rerun", label: "Reload", href: reload })}</div>`;
}

/**
 * Two letters for the avatar: the name's first two letters or digits, lower case (the Shell card's avatars read "op" and
 * "wa", and a name's case says nothing about who it is), or "-" for a name with none.
 */
function initialsOf(name) {
  const letters = Array.from(String(name ?? "")).filter((c) => /[\p{L}\p{N}]/u.test(c));
  return letters.length === 0 ? "-" : letters.slice(0, 2).join("").toLowerCase();
}

/** One navigation pill: its icon and label, `aria-current` on the screen shown, the Parked pill with its count panel. */
function navLink(name, here, parked) {
  const p = PAGES[name];
  // Issue #1259: a pill reads its section's name (Home opens Overview).
  const label = SECTIONS.find((s) => s.page === name)?.label ?? p.nav;
  return html`<a href="${p.path}"${name === here ? html` aria-current="page"` : null}>${ui.icon(p.icon)}${label}${name === "parked" ? parked : null}</a>`;
}

/**
 * Where the top bar's Search button goes (the Shell card's round Search button, PR 4 of issue #737): the runs page's
 * search field, which the browser script focuses when the page opens at it, or when the runs page itself is sent there
 * (`script.mjs`). A link and not a form, so it works without the script: the page then opens scrolled to the field.
 * Written from the runs path rather than read from `PAGES`, which this module may not touch while it loads (the cycle
 * above); the shell test holds the two together.
 */
export const SEARCH_HREF = `/runs#${ui.SEARCH_ID}`;

/**
 * The Search button: a round link with the search icon, named "Search runs". Off a phone's bar (`hide-phone`, which
 * bundle.css hides inside the bar's end there), as the Shell card draws it: a phone's bar has no room for it, and the
 * runs page's search pill stays in view there while the other filters fold. `top__search` names it for the shell's
 * rules, which also leave it off a desktop bar just past each width where the bar's end is tightest (the end gives the
 * button the room the signed-in name had there, `page-css.mjs` `SHELL_CSS`).
 */
function searchButton() {
  return html`<a class="roundbtn hide-phone top__search" href="${SEARCH_HREF}" aria-label="Search runs" title="Search runs">${ui.icon("search")}</a>`;
}

/** The theme button, named for the choice the page was drawn in; drawn hidden, the script shows it (see the header). */
function themeButton(theme) {
  const label = themeLabel(theme);
  return html`<button class="roundbtn" type="button" data-theme-toggle hidden aria-label="${label}" title="${label}">${ui.icon("theme")}</button>`;
}

/** The pi-dispatch pill that opens the bar: a link to the overview (the sign-in page, for someone not signed in). */
function brandPill() {
  return html`<a class="brandpill" href="${PAGES.overview.path}"><span class="brandpill__m" aria-hidden="true">pi</span>pi-dispatch</a>`;
}

/** The navigation: the eight sections' pills, each section's page every role may open. */
function navHtml(here, role, parked) {
  return html`<nav class="pillnav" aria-label="Console screens">${NAV.filter((n) => mayOpen(n, role)).map((n) => navLink(n, here, parked))}</nav>`;
}

/** The signed-in top bar: the pill, the navigation (`here` the current screen, or none), the end, by the session. */
function signedInBar({ here, role, parked, live, theme, readOnly, session, chat = null }) {
  const s = session ?? {};
  // Name and role share one column, so the longer of the two is cut first with an ellipsis where the bar is short of
  // room (for "ops, Operator", the role; SHELL_CSS), and a phone shows the avatar alone, so the block carries both whole
  // in its title ("ops, Operator").
  const whoName = s.name ?? "-";
  const roleWord = role === null ? "-" : ROLE_WORDS[role];
  // `data-name` and `data-role` are the session's own, for the script (issue #737): a probe's 200 reloads the page only
  // into this same person, never into whoever this browser's cookie names by then. Absent when there is none to name.
  const whoData = typeof s.name === "string" && role !== null ? html` data-name="${s.name}" data-role="${role}"` : null;
  // Issue #849: a remembered browser says so beside the role, so a person can always tell a browser that stays signed in from one that does not.
  const roleShown = typeof s.remembered === "string" && role !== null ? `${roleWord}, ${REMEMBERED_WORD}` : roleWord;
  const who = html`<span class="${typeof s.remembered === "string" && role !== null ? "who who--remembered" : "who"}"${whoData} title="${role === null ? whoName : `${whoName}, ${roleShown}`}"><span><b>${whoName}</b><small>${roleShown}</small></span><span class="avatar">${initialsOf(s.name)}</span></span>`;
  return html`<header class="${readOnly ? "top top--ro" : "top"}">${brandPill()}${navHtml(here, role, parked)}<div class="top__end">${chat}${searchButton()}${live}${themeButton(theme)}${readOnly ? ui.chip("Read-only console", { status: "attention", icon: "shield" }) : null}${who}<button id="logout" class="roundbtn" type="button" aria-label="Sign out" title="Sign out">${ui.icon("logout")}</button></div></header>`;
}

/** The bar's word for a remembered browser, after the role (issue #849). */
export const REMEMBERED_WORD = "remembered";

/** The offer a fresh sign-in sees once (issue #849, `sessions.mjs` "THE OFFER"): its title, its sentence, and its two buttons. */
export const OFFER_TITLE = "Remember this browser?";
export const OFFER_BODY = "Stay signed in here across idle time and restarts, until you sign out. Only on a browser that is yours alone.";
export const OFFER_YES = "Remember this browser";
export const OFFER_NO = "Not now";

/**
 * The offer's banner: drawn by the shell, never in a panel, so no live update ever carries it to another tab or person, and hidden until the script
 * shows it, since only the script can act on it (`POST /api/device/remember`). No id: the script finds it by `data-remember-offer`.
 */
function rememberOfferHtml() {
  const actions = html`<button class="btn btn--sm btn--primary" type="button" data-remember-yes>${OFFER_YES}</button><button class="btn btn--sm btn--ghost" type="button" data-remember-no>${OFFER_NO}</button>`;
  return html`<div data-remember-offer hidden>${ui.banner({ status: "idle", icon: "shield", title: OFFER_TITLE, body: OFFER_BODY, actions })}</div>`;
}

/** A notice flash (issue #849): its own title and sentence, in the attention tone or a quiet one, never a done banner's "Changed by". */
function noticeFlashHtml(flash) {
  return ui.banner({ status: flash.status === "attention" ? "attention" : "idle", icon: "shield", title: String(flash.summary ?? ""), body: String(flash.body ?? "") });
}

/** A session's role as the bar knows it, or null for one it does not (which opens no operator page). */
const roleOf = (session) => (typeof session?.role === "string" && Object.hasOwn(ROLE_WORDS, session.role) ? session.role : null);

/**
 * Page `name`'s frame around `inner`. `ctx` is `renderPage`'s: `session`, `readOnly`, `data`, `query`, `theme`, and since
 * PR 2 of issue #737 `flash` (the session's last write, shown once as the done banner), `maxStreams` (the token's
 * stream limit, for the limit note) and `slot` (false keeps the confirm slot off a page that must not have one). The run
 * detail counts as Runs in the navigation and links back to it; its heading names the run.
 *
 * In order inside `<main>`: the title bar (on a page drawn once, when it was drawn and Reload, where the role may open
 * it: a viewer refused the audit log is not offered its address), the read-only banner on a read-only console, the restart
 * banner when `ctx.restart` holds a notice (issue #845, `restartBannerHtml`), the done banner, the live notes on a live page, `inner`, for an operator on a console that takes changes the confirm slot, and
 * on a live page the held note's template.
 *
 * `headline` is the page's headline panel's first content (text or a fragment, an empty one included, which the stream
 * fills later), drawn under the title as `#p-headline` (see the header); null, the default, draws no line.
 *
 * `beside` (issue #882) is a fragment on the title's own line, after the `<h1>` and outside it, so the heading stays the
 * title alone: the run page's short link (`run-path.mjs`). Drawn once, with the page: a run's target never changes.
 * Null, the default, draws the `<h1>` as every other page has it.
 */
/**
 * Issue #1192: a kept file's page goes back to whose it is, the resident's page or the run's, named by the query that
 * `parsePageQuery` already held to its rules.
 */
function artifactBack(q) {
  if (typeof q?.resident === "string") return html`<a class="back" href="${ui.pageHref(PAGES, "resident", { name: q.resident })}">${ui.icon("chev-l", { size: "sm" })}${q.resident}</a>`;
  if (typeof q?.id === "string") return html`<a class="back" href="${`${PAGES.run.path}?id=${encodeURIComponent(q.id)}`}">${ui.icon("chev-l", { size: "sm" })}${q.id}</a>`;
  return null;
}

export function shellHtml(name, ctx, inner, { headline = null, description = null, end = null, title = null, beside = null } = {}) {
  if (typeof name !== "string" || !Object.hasOwn(PAGES, name)) throw new RangeError(`no such page: ${String(name)}`);
  const role = roleOf(ctx?.session);
  const meta = mayOpen(name, role) ? PAGES[name] : { ...PAGES[name], live: false };
  // Issue #1259: each page lights its section's pill (`PAGES[name].section`); the fleet chat's page is in none, a button
  // and not a section (issue #1191), so it marks none.
  const here = !mayOpen(name, role) ? null : sectionPageOf(name, ctx?.query);
  // Drawn on a live page always, so the stream has a panel to fill; elsewhere only when there is a count to show.
  const count = navParkedHtml(ctx?.data);
  const parked = meta.live || String(count) !== "" ? html`<span id="${NAV_PARKED_ID}" data-panel>${count}</span>` : null;
  const start = LIVE_STATES.start;
  const glyphs = Object.entries(LIVE_GLYPHS).map(([state, glyph]) => liveGlyph(state, glyph));
  const liveHtml = meta.live ? html`<span id="live-status" class="${start.cls}" role="status" aria-live="polite" title="${start.title}"${dataUnread(ctx?.data, name, role) ? html` data-unread` : null}><span class="dot"></span>${glyphs}<span data-live-word>${start.word}</span></span>` : null;
  const back = ["secrets", "connections", "updates", "devices", "audit"].includes(name) ? html`<a class="back" href="${PAGES.config.path}">${ui.icon("chev-l", { size: "sm" })}Settings</a>` : ["project", "project-home", "project-runs", "project-roadmap"].includes(name) ? html`<a class="back" href="${PAGES.projects.path}">${ui.icon("chev-l", { size: "sm" })}Projects</a>` : name === "run" ? html`<a class="back" href="${PAGES.runs.path}">${ui.icon("chev-l", { size: "sm" })}${PAGES.runs.nav}</a>` : ["host", "venue"].includes(name) ? html`<a class="back" href="${PAGES.fleet.path}">${ui.icon("chev-l", { size: "sm" })}Fleet</a>` : name === "resident" ? html`<a class="back" href="${PAGES.residents.path}">${ui.icon("chev-l", { size: "sm" })}Residents</a>` : name === "artifact" ? artifactBack(ctx?.query) : null;
  const heading = title ?? (name === "run" && typeof ctx?.query?.id === "string" && ctx.query.id !== "" ? html`${ctx.query.id}` : ["host", "venue", "resident"].includes(name) && typeof ctx?.query?.name === "string" ? html`${ctx.query.name}` : meta.title);
  const reload = mayOpen(name, role) ? selfHref(name, ctx?.query) : null;
  const drawn = !meta.live && reload !== null ? drawnHtml(ctx?.data?.now, reload, end) : end;
  const readOnly = Boolean(ctx?.readOnly);
  const ro = readOnly ? ui.banner({ status: "attention", icon: "shield", sm: true, title: READ_ONLY_TITLE, body: READ_ONLY_BODY }) : null;
  const restart = restartBannerHtml(ctx?.restart ?? null, { operator: role === "operator", readOnly });
  // A flash is a write's done banner, or since issue #849 a notice about this browser's sign-in (`notice`), which changed nothing to undo.
  const flash = ctx?.flash !== null && typeof ctx?.flash === "object" ? (ctx.flash.notice === true ? noticeFlashHtml(ctx.flash) : doneBannerHtml(ctx.flash)) : null;
  const offer = ctx?.offer === true && role !== null && role !== "agent" ? rememberOfferHtml() : null;
  const notes = meta.live ? liveNoteHtml({ maxStreams: ctx?.maxStreams, reload }) : null;
  const writes = role === "operator" && !readOnly && ctx?.slot !== false ? confirmSlotHtml() : null;
  const held = meta.live ? html`<template id="held-note">${heldNoteHtml()}</template>` : null;
  // Issue #1191: the fleet chat on every page, for an operator where a fleet chat is declared (`chat-dock.mjs`): the
  // top bar's button, and the dock beside the page in the person's mode; on the chat page itself, the button alone.
  const chatOn = role === "operator" && ctx?.fleetChat?.declared === true;
  const dockMode = chatOn ? ctx.fleetChat.dock ?? "open" : null;
  const chatButton = chatOn ? chatButtonHtml({ mode: dockMode, here: name === "chat" }) : null;
  const aboutRef = name === "run" ? ctx?.query?.id : ["host", "venue", "resident", "artifact", "project"].includes(name) ? ctx?.query?.name ?? ctx?.query?.id : null;
  const aboutTitle = typeof aboutRef === "string" && aboutRef !== "" ? `${meta.title} ${aboutRef}` : meta.title;
  const dock = chatOn && name !== "chat" ? chatDockHtml({ mode: dockMode, about: { title: aboutTitle, path: reload ?? PAGES[name].path }, canConfirm: !readOnly, waiting: ctx.fleetChat.waiting ?? null, state: ctx.fleetChat.state ?? null }) : null;
  const sub = headline === null ? (description === null ? null : html`<p class="titlebar__sub">${description}</p>`) : name === "run" ? html`<div class="titlebar__sub"><span id="${HEADLINE_ID}" data-panel>${headline}</span></div>` : html`<p class="titlebar__sub"><span id="${HEADLINE_ID}" data-panel>${headline}</span></p>`;
  return html`<a class="skip" href="#main">Skip to content</a>
${SPRITE}
<div class="${dock === null ? "page" : `page page--chat-${dockMode}`}">
${signedInBar({ here, role, parked, live: liveHtml, theme: ctx?.theme, readOnly, session: ctx?.session, chat: chatButton })}
<main id="main" tabindex="-1">
<div class="titlebar"><div class="titlebar__lead">${back}${beside === null ? html`<h1>${heading}</h1>` : html`<div class="titlebar__head"><h1>${heading}</h1>${beside}</div>`}${sub}</div>${drawn}</div>
${ro}${restart}${flash}${offer}${notes}${inner}${writes}${held}
</main>
${dock}</div>`;
}

/**
 * A whole page in the console's frame for a page that is not a screen (the sign-in pages, the error pages): the skip
 * link (`skip` names it: "Skip to sign-in" on a sign-in page) and the sprite, the top bar, the title bar's `<h1>`, then
 * `inner`. With `nav` and a `session` the bar is the signed-in one: the pills (none marked current: this page is none of
 * them), More by the role, the theme button, the read-only chip, who is signed in and sign-out, and no live pill (the
 * page has no stream). Otherwise it is the sign-in bar: the pi-dispatch pill and the theme button only. `titleShown`
 * false keeps the `<h1>` for a screen reader and draws no title bar (the SignIn card's page is its card alone, whose
 * own heading leads it). `sub` is the title bar's line under the title (the ErrorPage card's "The console could not find
 * what this address points to."), drawn only with a title bar. `name` is the body's `data-page`, which the script and
 * the page's stylesheet read. `here` marks a screen's pill current where the page stands for one (the run-id 404 is a
 * run's page, which counts as Runs as the run detail does); by default none is.
 */
export function frameHtml({ name, title, sub = null, theme = null, session = null, readOnly = false, nav = false, skip = "Skip to content", titleShown = true, here = null, restart = null }, inner) {
  const signedIn = nav && session !== null && typeof session === "object";
  const role = roleOf(session);
  const current = typeof here === "string" && NAV.includes(here) && mayOpen(here, role) ? here : null;
  const bar = signedIn
    ? signedInBar({ here: current, role, parked: null, live: null, theme, readOnly: Boolean(readOnly), session })
    : html`<header class="top">${brandPill()}<div class="top__end">${themeButton(theme)}</div></header>`;
  const subLine = typeof sub === "string" && sub !== "" ? html`<p class="titlebar__sub">${sub}</p>` : null;
  const head = titleShown ? html`<div class="titlebar"><div class="titlebar__lead"><h1>${title}</h1>${subLine}</div></div>` : html`<h1 class="sr">${title}</h1>`;
  // Issue #845: the restart banner on a page with the signed-in bar only, never one an anonymous visitor is shown.
  const notice = signedIn ? restartBannerHtml(restart) : null;
  const body = html`<a class="skip" href="#main">${skip}</a>
${SPRITE}
<div class="page">
${bar}
<main id="main" tabindex="-1">
${head}
${notice}${inner}
</main>
</div>`;
  return page({ title: `pi-dispatch console: ${title}`, name, body, theme });
}

/**
 * The sign-in page (the SignIn card): `signin.mjs`'s card, in the sign-in frame, posted by the script as JSON (a plain
 * form POST would be form-encoded and is refused). `theme` is the request's theme choice (`themeOf`), so the page is
 * drawn in the theme the console was left in; `notice` the reason a session ended (`session-ends.mjs`
 * `endedReasonOf`'s, never the query's own bytes); `limits` the console's `{ idleMinutes, maxHours }`; `listen` the
 * config's listen address, for the footer.
 */
export function loginPage({ theme = null, notice = null, limits = {}, listen = null, next = undefined, arrival = false, remember = false, approve = false } = {}) {
  return frameHtml({ name: "login", title: "Sign in", theme, skip: "Skip to sign-in", titleShown: false }, signInContent({ notice, limits, listen, next, arrival, remember, approve }));
}

/**
 * The link page's title (the tab's, and the `<h1>` a screen reader reads first): it names the page, never what happens
 * on it. "Signing in", its first title, was false without a script and once the link was refused.
 */
export const LINK_PAGE_TITLE = "One-time sign-in link";

/**
 * The one-time link's landing page (the AccessStates card): the script reads the code from the fragment, drops it from
 * history and posts it, switching the card to `used` or `nocode` as the answer says. `state` is the card's first state;
 * `notice` a notice to draw shown, for a panel golden (`signin.mjs` `linkContent`; the server passes neither).
 */
export function loginCodePage({ theme = null, state = "wait", notice = null } = {}) {
  return frameHtml({ name: "login-code", title: LINK_PAGE_TITLE, theme, skip: "Skip to sign-in", titleShown: false }, linkContent({ state, notice }));
}
