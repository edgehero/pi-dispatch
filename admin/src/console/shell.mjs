/**
 * The frame every console page is drawn in (issue #1356, the WorkShell card, "the one shell"): the skip link, the icon
 * sprite, then `div.wf`: the sidebar (the pi-dispatch mark, the Work and System items, Ask pi and the person's menu at
 * its foot), `<main>` with the top line (crumbs, search, the live state, the read-only chip, Ask pi) and the page's head
 * and content, and the phone's tab bar. The sign-in pages, and the error pages that show no navigation, keep the old
 * frame of two things (the WorkSignIn card's): the pi-dispatch pill and the theme button, since nobody is signed in.
 *
 * WHY HERE AND NOT IN `pages.mjs` OR `html.mjs`. A class the Pulse bundle styles, written in `pages.mjs`, would couple the
 * document and shell modules. And `html.mjs` cannot import this
 * module: the sprite is built with `html` while `pulse-icons.mjs` loads, which would be before `html.mjs` had run.
 *
 * WHAT THE SCRIPT RELIES ON, kept by every page: `#logout` (sign-out, in the person's menu), `#live-status` with its
 * `[data-live-word]` (the live pill, on live pages only), `[data-theme-toggle]` with its `[data-theme-word]` (drawn
 * `hidden`; the script reveals it where it can set the cookie, the sign-in pages included), `details.wf-menu` (the
 * person's menu, which the script shuts on Escape and on a click outside it), `summary.wf-me` with `data-name` and
 * `data-role` (who the page was drawn for), and `#main` (the skip link's target, focusable with `tabindex="-1"`). The
 * top line's search is a GET form to `/search`, so it works without the script (`search.mjs`); `SEARCH_HREF` is the address of
 * the runs page's own search field, which the script focuses there.
 *
 * THE TOP LINE KEEPS ITS HEIGHT. What the script changes after the page is drawn (the live word, the revealed theme
 * button, the Tasks badge) never adds a row: the live pill sits in the top line, whose parts do not wrap above a phone,
 * the theme button is inside the person's menu, and the badge is inside its sidebar item. The width check
 * (`.github/scripts/console-width-check.mjs`) reads the shell in every combination of them, at every width it sweeps.
 *
 * THE PARKED COUNT IS A PANEL. It moves while a page is open, so it is `<span id="p-nav-parked" data-panel>` inside the
 * sidebar's Tasks item, which opens the board (#1357), and the live stream swaps its
 * inner HTML like any panel's (`pages.mjs` `pagePanels` sends it on a live page). It is drawn only from a count that is
 * known: an unreadable or partial parked list draws no badge, never a 0 that reads as "nobody is waiting".
 *
 * SO ARE THE PROJECTS AND THE HEALTH DOT (issue #1449): `<div id="p-nav-projects" data-panel>` under the Projects
 * item, each project of the projects file with its open tasks, and `<span id="p-nav-health" data-panel>` beside System, the machines'
 * problems while there are any. Both are drawn from what the badge's own read found (`navSideOf`), so no page reads more for them.
 *
 * SO IS A PAGE'S HEADLINE (PR 3 of issue #737). The overview's line under its title ("All clear. 4 jobs running,
 * nothing needs you.") changes while the page is open, and the head is the frame's static markup, so the line is
 * `<span id="p-headline" data-panel>` inside the head's `p.wf-sub`, drawn only for a page that has one
 * (`shellHtml`'s `headline`). The span carries its `id` and `data-panel` and nothing else, as every panel element does;
 * the paragraph around it is the frame's.
 *
 * EVERY STATE THE SCRIPT CAN SWITCH TO IS DRAWN HERE, HIDDEN (PR 2 of issue #737). The live notes (`LIVE_NOTES`: the
 * console out of reach, the stream refused, the session over, the data shown as last seen) are all in `#live-note`,
 * each hidden; the write flow's one slot (`#confirm-slot`) is drawn for an operator who can write, and the note a panel
 * kept still carries (`<template id="held-note">`) on every live page, for every role: a viewer's runs filters, and a
 * read-only console's, hold their panel too, and a page that is not live is never updated, so it never holds one. The
 * script reveals, fills in text and moves the slot; it never writes their markup, so each can be pinned by a golden. A
 * page drawn once (not live) says when, beside a Reload, at its head's end: nothing on it moves, and the reader should
 * know how old it is.
 *
 * `frameHtml` is the same frame for a page that is not a screen: the sign-in pages (`signin.mjs`'s content) and the
 * error pages (`error-pages.mjs`), with the one shell when there is a session to show and the sign-in frame (the pill
 * and the theme button) otherwise.
 */
import { GOAL_LINK_FIELDS } from "./panels/goals-page.mjs";
import { needsCountOf, needsOf, sideOf } from "./panels/overview.mjs";
import { confirmSlotHtml, doneBannerHtml, heldNoteHtml } from "./confirm-view.mjs";
import { html, page } from "./html.mjs";
import * as ui from "./kit.mjs";
// A cycle by design: `pages.mjs` draws through `shellHtml`, and this module reads the page table. Neither touches the
// other's exports while it loads, only when a page is drawn, which ES modules allow.
import { PAGES, pageQueryString } from "./pages.mjs";
import { count, dataUnread, clockHtml, timeHtml, utcText } from "./panels/common.mjs";
import { RESTART_TITLE, restartBody } from "./restart-notice.mjs";
import { ICON_NAMES, SPRITE } from "./pulse-icons.mjs";
import { PROJECT_SETTINGS_PAGES } from "./addresses.mjs";
import { linkContent, signInContent } from "./signin.mjs";
import { themeLabel } from "./theme.mjs";
import { chatButtonHtml, chatDockHtml } from "./chat-dock.mjs";
import { SECTIONS, SIDEBAR, sectionOf } from "./sections.mjs";
import { SEARCH_MAX, SEARCH_PATH, SETTINGS_SEARCH, TASK_SEARCH, TASK_SEARCH_VIEWER } from "./search.mjs";

/**
 * The sidebar's sections (issue #1356, the WorkShell card), in its order: Work (Home, Tasks, Projects, Automations), then
 * System (Runs, Fleet, Spend, Settings). Every page is in one section (`PAGES[name].section`) and lights its item; the
 * pages a section holds beyond its first are its views, drawn inside the page under its head (`section-tabs.mjs`), until
 * each page's own issue redesigns it. `NAV` is the section ids in the sidebar's order, which the shell test holds to
 * `SECTIONS`.
 */
export const NAV = Object.freeze([...SIDEBAR.work, ...SIDEBAR.system].map(([id]) => id));

/**
 * The section a page lights, by its page name: a resident's kept file is the resident's, so it lights Automations; the
 * fleet chat's page lights Ask pi (`"chat"`), which is no section.
 */
function sectionPageOf(name, query) {
  if (name === "chat") return "chat";
  if (name === "artifact" && typeof query?.resident === "string") return "automation";
  return PAGES[name]?.section ?? null;
}

/** The Parked count's panel id (see the header). */
export const NAV_PARKED_ID = "p-nav-parked";

/** The panel ids of the sidebar's projects and of the health dot beside System (issue #1449, see the header). */
export const NAV_PROJECTS_ID = "p-nav-projects";
export const NAV_HEALTH_ID = "p-nav-health";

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
 * `<section>`, but the sidebar's projects, a list and so a `<div>`. The pages' panel lists (`pages.mjs`) and the panel checks take
 * the ids from here, the sidebar's (`NAV_PANEL_IDS`, on every live page) first.
 */
export const NAV_PANEL_IDS = Object.freeze([NAV_PARKED_ID, NAV_PROJECTS_ID, NAV_HEALTH_ID]);
export const SHELL_PANEL_IDS = Object.freeze([...NAV_PANEL_IDS, HEADLINE_ID]);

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

/** A role as the person's menu names it. */
const ROLE_WORDS = Object.freeze({ operator: "Operator", viewer: "Viewer", agent: "Agent" });

/** Whether `role` may open page `name` (the route table's rule: an operator page is the operator's alone). */
const mayOpen = (name, role) => PAGES[name].auth !== "operator" || role === "operator";

/**
 * The count beside Tasks, `{ count, atLeast }` or null: the one number of what needs a person (`needsCountOf`, issue #1309), the
 * same on every page and for every role. A page whose own snapshot holds all the rule reads (its lanes' cards) counts from that,
 * so its badge and the list beside it are one read; every other page takes the fleet reader's kept count (`parkedCount`, which
 * `loadPageData` reads). Null where the questions were not read: no badge, never a 0.
 */
export function navParkedCount(data) {
  const d = data ?? {};
  const s = Object.hasOwn(d, "snapshot") ? d.snapshot : undefined;
  if (s === null) return null;
  if (s !== undefined && (s.work?.cards || !Object.hasOwn(d, "parkedCount"))) {
    const got = needsCountOf(needsOf(s, { now: d.now }));
    return got === null ? null : { count: got.count, atLeast: got.atLeast };
  }
  const kept = d.parkedCount;
  const n = Number.isSafeInteger(kept) ? kept : kept?.count;
  return Number.isSafeInteger(n) && n >= 0 ? { count: n, atLeast: kept?.atLeast === true } : null;
}

/**
 * The Parked count panel's inner HTML, Tasks' badge in the sidebar (the WorkShell card's `wf-badge`, "4 need you"): the
 * count when it is known and above zero, with a plus where more may wait, else nothing.
 */
export function navParkedHtml(data) {
  const n = navParkedCount(data);
  return n === null || n.count === 0 ? html`` : ui.sideBadge(n.count, { label: `${n.atLeast ? "at least " : ""}${n.count} ${n.count === 1 ? "needs" : "need"} you`, more: n.atLeast });
}

/** What the sidebar knows where the read behind it failed: neither the projects nor the machines' problems. */
const SIDE_UNREAD = Object.freeze({ projects: null, problems: null });

/**
 * What the sidebar says of the projects and the machines (issue #1449, `sideOf`), or null where it says nothing: from the same place as
 * the badge (`navParkedCount`), the page's own snapshot where it holds the lanes' cards, else what the fleet reader keeps. A page that
 * asked for neither says nothing; one whose read failed says that (`SIDE_UNREAD`). An agent is handed neither, on any page: its copy of
 * the kept count leaves `side` out (`agent-read.mjs`), and a page's own snapshot must not say more to it on some pages than on others.
 */
export function navSideOf(data, role) {
  if (role !== "operator" && role !== "viewer") return null;
  const d = data ?? {};
  const s = Object.hasOwn(d, "snapshot") ? d.snapshot : undefined;
  if (s === null) return SIDE_UNREAD;
  if (s !== undefined && (s.work?.cards || !Object.hasOwn(d, "parkedCount"))) return sideOf(s, d.now);
  if (!Object.hasOwn(d, "parkedCount")) return null;
  return d.parkedCount === null ? SIDE_UNREAD : d.parkedCount?.side ?? null;
}

/**
 * What the project list says where the projects file could not be read, in place of the projects; its page says why. The sidebar says what
 * is "not known" and never that a read failed: those are the words the live pill stands for (`dataUnread`), which is judged by what the
 * page itself draws. REJECTED: the pill going Not live for a doctor result the sidebar lacks, on a page that shows all it has.
 */
export const NAV_PROJECTS_UNREAD = "Projects not known";
/** And what stands beside System where no problem was found over a read that was not made. */
export const NAV_HEALTH_UNREAD = "Problems not known";

/**
 * The projects panel's inner HTML (the WorkShell card's `wf-projs`): every project of the projects file, in its order, by its colour and
 * its id, with how many of its tasks are open. 0 is what was read; a plus is a floor, over lanes read in part; "?" where they were not
 * read, which a screen reader hears in words, as it hears each number's. A name too long for the row is cut, and whole in its title.
 */
export function navProjectsHtml(side) {
  if (side === null) return html``;
  if (side.projects === null) return html`<div class="wf-projs"><a href="${PAGES.projects.path}">${NAV_PROJECTS_UNREAD}</a></div>`;
  if (side.projects.length === 0) return html``;
  return html`<div class="wf-projs">${side.projects.map(({ id, slot, open, atLeast }) => {
    const said = open === null ? "open tasks not known" : `${atLeast ? "at least " : ""}${open === 0 && !atLeast ? "no" : count(open)} open ${open === 1 ? "task" : "tasks"}`;
    return html`<a href="${ui.pageHref(PAGES, "project-home", { id })}" title="${id}"><span class="${slot === null ? "wf-pdot" : `wf-pdot wf-pdot--${slot}`}" aria-hidden="true"></span><span>${id}</span><small><span aria-hidden="true">${open === null ? "?" : `${count(open)}${atLeast ? "+" : ""}`}</span><span class="sr">${said}</span></small></a>`;
  })}</div>`;
}

/**
 * The health panel's inner HTML (the WorkShell card's `wf-health`): the machines' problems beside System, the number Home's line of
 * health says, opening System. Nothing while there is none and every read behind it was made. Where one was not, the number is a floor,
 * and with none found it says that it is not known: no dot there would say that every machine is well.
 */
export function navHealthHtml(side, role) {
  if (side === null || !mayOpen("system", role)) return html``;
  const p = side.problems;
  if (p !== null && p.count === 0 && !p.atLeast) return html``;
  // A floor is short, as the badge's ("12+ problems"), so that it stays on the heading's line, and a screen reader hears it whole.
  const word = p !== null && p.count === 1 && !p.atLeast ? "problem" : "problems";
  const said = p === null || p.count === 0 ? html`<span aria-hidden="true">Not known</span><span class="sr">${NAV_HEALTH_UNREAD}</span>` : p.atLeast ? html`<span aria-hidden="true">${count(p.count)}+ ${word}</span><span class="sr">at least ${count(p.count)} ${p.count === 1 ? "problem" : "problems"}</span>` : `${count(p.count)} ${word}`;
  return html`<a class="wf-health tone-attention" href="${PAGES.system.path}"><span class="dot"></span>${said}</a>`;
}

/** The sidebar's three panels, `[{ id, html }]` in `NAV_PANEL_IDS`' order, for the frame and for the live stream (`pages.mjs`). */
export function navPanels(data, role) {
  const side = navSideOf(data, role);
  return [{ id: NAV_PARKED_ID, html: navParkedHtml(data) }, { id: NAV_PROJECTS_ID, html: navProjectsHtml(side) }, { id: NAV_HEALTH_ID, html: navHealthHtml(side, role) }];
}

/**
 * The same three as elements, `{ parked, projects, health }`, for the sidebar. Drawn on a live page always, so the stream has a panel to
 * fill; elsewhere only where there is something to show.
 */
function navParts(data, role, live) {
  const [parked, projects, health] = navPanels(data, role).map((p) => (live || String(p.html) !== "" ? p : null));
  return {
    parked: parked && html`<span id="${parked.id}" data-panel>${parked.html}</span>`,
    projects: projects && html`<div id="${projects.id}" data-panel>${projects.html}</div>`,
    health: health && html`<span id="${health.id}" data-panel>${health.html}</span>`,
  };
}

/** The read-only banner's title (the WorkSignIn card), shown on every page of a console started read-only. */
export const READ_ONLY_TITLE = "This console is read-only";

/** The read-only banner's sentence: why, what it means, and what operators keep. */
const READ_ONLY_BODY = html`It was started with <code class="wf-mono">PI_CONSOLE_READ_ONLY=1</code>, so every change is refused and no page shows a form. Operators still see reasons, transcripts and the audit log.`;

/** The read-only banner (the WorkShell card: "in a banner under each head"), on every signed-in page of a read-only console. */
function readOnlyBannerHtml() {
  return ui.banner({ status: "attention", icon: "shield", sm: true, title: READ_ONLY_TITLE, body: READ_ONLY_BODY });
}

/**
 * The restart banner (the WorkSignIn card, issue #845): what this console cannot pick up without a restart, from the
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
 * Of those, the streams the server keeps for operators (the WorkLive card, issue #1356; `server.mjs`
 * `STREAMS_OPERATOR_RESERVE`): a viewer's tab and an agent token's stream share the rest, so neither can leave an
 * operator without a live page. Written out for the same reason as the total; the shell test pins it to the server's.
 */
export const LIVE_STREAMS_OPERATOR_RESERVE = 8;

/**
 * The notes a live page can show under its head (the LiveStates card), one at a time, each a small banner the
 * server draws hidden and the script reveals (`script.mjs`, which embeds these keys): the console out of reach (the
 * pill says Reconnecting; the page stays as it was), the stream refused (the pill says Not live: one token may hold
 * `maxStreams` streams), the session over (the pill says Signed out, and the page goes to sign-in, which says why), and
 * the data shown as last seen (the hub could not read the deployment and kept the panels; the time is the last good
 * render's, which the script writes into the title's `<time data-since>`). `{maxStreams}` in the limit note's body is
 * the console's own `PI_CONSOLE_MAX_STREAMS`, written in when the page is drawn.
 */
export const LIVE_NOTES = Object.freeze({
  retry: Object.freeze({ status: "attention", icon: "beat", title: "Console not reachable, retrying", body: "The page stays as it was. Live panels resume when the console answers." }),
  limit: Object.freeze({ status: "attention", icon: "slot", title: "Not live: this tab's live updates were refused", body: `One token may hold {maxStreams} live tabs, and the console ${LIVE_STREAMS_TOTAL} in all, of which ${LIVE_STREAMS_OPERATOR_RESERVE} are kept for operators. This tab stays as it is; close another console tab, then reload. A run page with its transcript open counts as one.` }),
  out: Object.freeze({ status: "idle", icon: "logout", title: "Signed out", body: "Your session ended, so the live panels stopped. Going to sign-in, which says why." }),
  stale: Object.freeze({ status: "attention", icon: "clock", title: "Shown as last seen", body: "The console could not read the deployment's data; this is the page as it was last seen. The next refresh tries again." }),
});

/** A done banner's change without its way on (`open`) where that leads to the page it is drawn on, whatever else its address says. */
function withoutHere(change, here) {
  const href = change.open?.href;
  if (typeof href !== "string" || !/^\/(?!\/)/.test(href) || here === null) return change;
  const [to, at] = [href, here].map((path) => new URL(path, "http://console.invalid"));
  return to.pathname === at.pathname && [...to.searchParams].every(([key, value]) => at.searchParams.get(key) === value) ? { ...change, open: null } : change;
}

/** A query of Goals without what a link filled in (issue #1912): the Assistant is told which page is open, never a goal's words, which would also make the address longer than it takes. */
const withoutWords = (query) => Object.fromEntries(Object.entries(query ?? {}).filter(([key]) => !GOAL_LINK_FIELDS.includes(key)));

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
    const title = state === "stale" ? html`${n.title}<span class="live-note__at"> at <time data-since data-time="exact"></time></span>` : n.title;
    const actions = state === "limit" && reload !== null ? ui.btn({ kind: ["sm", "primary"], label: "Reload", href: reload }) : null;
    return html`<div data-live-note="${state}" hidden>${ui.banner({ status: n.status, icon: n.icon, sm: true, title, body, actions })}</div>`;
  });
  return html`<div id="live-note" class="live-note" aria-live="polite">${notes}</div>`;
}

/**
 * The head's end on a page drawn once (the LiveStates card: "Spend, Configuration and Audit are drawn once per
 * load and say when"): when it was drawn, as a `<time>` the script shows in the reader's own time, "not live", and
 * Reload. `now` is the page data's clock; a page with none says only that it is not live.
 */
function drawnHtml(now, reload, before = null) {
  const when = !Number.isFinite(now) || utcText(now) === "unknown" ? html`Drawn once` : html`Drawn at ${clockHtml(now, now)}`;
  return html`<div class="wf-head__end">${before}<span class="drawn">${ui.icon("clock", { size: "sm" })}<span>${when} \u00b7 not live</span></span>${ui.btn({ kind: ["sm", "ghost"], icon: "rerun", label: "Reload", href: reload })}</div>`;
}

/**
 * Two letters for the avatar: the name's first two letters or digits, lower case (the Shell card's avatars read "op" and
 * "wa", and a name's case says nothing about who it is), or "-" for a name with none.
 */
function initialsOf(name) {
  const letters = Array.from(String(name ?? "")).filter((c) => /[\p{L}\p{N}]/u.test(c));
  return letters.length === 0 ? "-" : letters.slice(0, 2).join("").toLowerCase();
}

/**
 * Where the runs page's search field is (PR 4 of issue #737): the browser script focuses it when the page opens at it.
 * The top line's search is a form of its own (`toplineHtml`); this address stays for a link to the runs page's field. Written from the runs path rather than read from `PAGES`, which this module may not
 * touch while it loads (the cycle above); the shell test holds the two together.
 */
export const SEARCH_HREF = `/runs#${ui.SEARCH_ID}`;

/** The theme button, named for the choice the page was drawn in; drawn hidden, the script shows it (see the header). */
function themeButton(theme) {
  const label = themeLabel(theme);
  return html`<button class="roundbtn" type="button" data-theme-toggle hidden aria-label="${label}" title="${label}">${ui.icon("theme")}</button>`;
}

/** The pi-dispatch pill that opens the bar: a link to the overview (the sign-in page, for someone not signed in). */
function brandPill() {
  return html`<a class="brandpill" href="${PAGES.overview.path}"><span class="brandpill__m" aria-hidden="true">pi</span>pi-dispatch</a>`;
}

/** New task, the sidebar's one solid button (issue #1358); the script opens it at the key N. */
const newTaskLink = () => html`<a class="btn btn--primary wf-new" href="${PAGES["task-new"].path}" data-new-task-key>${ui.icon("plus", { size: "sm" })}New task<kbd>N</kbd></a>`;

/** One sidebar item: its icon and label, `aria-current` on the section shown, and Tasks' badge panel. */
function sideItem([id, label, glyph], here, extra = null) {
  return html`<a href="${PAGES[sectionOf(id).page].path}"${id === here ? html` aria-current="page"` : null}>${ui.icon(glyph)}<span>${label}</span>${extra}</a>`;
}

/**
 * The sidebar (the WorkShell card's `p-wsh-sidebar`): the pi-dispatch mark, Work's items, the System heading, System's
 * items, then its foot: Ask pi (an operator's, where a fleet chat is declared) and the person's menu. An item whose
 * section's page the role may not open is left out, as the pill bar left it out. `nav` is the sidebar's panels (`navParts`): Tasks'
 * badge, the projects under Projects, and the health dot beside System (issue #1449). `add` is New task (issue #1358), drawn for an
 * operator on a console that takes changes and for nobody else.
 */
function sidebarHtml({ here, role, nav, person, ask, add = null }) {
  const item = (entry, extra = null) => (mayOpen(sectionOf(entry[0]).page, role) ? sideItem(entry, here, extra) : null);
  const work = SIDEBAR.work.map((e) => html`${item(e, e[0] === "tasks" ? nav.parked : null)}${e[0] === "projects" && mayOpen("projects", role) ? nav.projects : null}`);
  const system = SIDEBAR.system.map((e) => item(e));
  return html`<nav class="wf-side" aria-label="Console"><a class="wf-brand" href="${PAGES.overview.path}"><span class="brandpill__m" aria-hidden="true">pi</span>pi-dispatch</a>${add}<div class="wf-nav">${work}</div><div class="wf-navh">${mayOpen("system", role) ? html`<a href="${PAGES.system.path}"${here === "system" ? html` aria-current="page"` : null}>System</a>` : html`<span>System</span>`}${nav.health}</div><div class="wf-nav wf-nav--sys">${system}</div><div class="wf-foot">${ask}${person}</div></nav>`;
}

/**
 * The person's menu at the sidebar's foot (the WorkShell card's `p-wsh-person`): a `<details>` whose summary is who is
 * signed in and as what, a remembered browser said beside the role and ringed (issue #849), and whose body holds the
 * theme button and Sign out. A `<details>` opens with no script, and in the page's flow, so it needs no layer.
 *
 * `data-name` and `data-role` are the session's own, for the script (issue #737): a probe's 200 reloads the page only
 * into this same person, never into whoever this browser's cookie names by then. Absent when there is none to name. The
 * theme button keeps the contract the script relies on (`[data-theme-toggle]`, drawn `hidden`, named for the choice),
 * and Sign out keeps its id (`#logout`).
 */
function personMenuHtml({ session, role, theme, now = null }) {
  const s = session ?? {};
  const name = s.name ?? "-";
  const roleWord = role === null ? "-" : ROLE_WORDS[role];
  const remembered = typeof s.remembered === "string" && role !== null;
  const roleShown = remembered ? `${roleWord}, ${REMEMBERED_WORD}` : roleWord;
  const data = typeof s.name === "string" && role !== null ? html` data-name="${s.name}" data-role="${role}"` : null;
  const label = themeLabel(theme);
  const themeItem = html`<button class="wf-menu__i" type="button" data-theme-toggle hidden aria-label="${label}" title="${label}">${ui.icon("theme")}<span>Theme<small data-theme-word>${label.replace(/^Theme: /, "")}</small></span></button>`;
  const signOut = html`<button id="logout" class="wf-menu__i" type="button">${ui.icon("logout")}<span>Sign out<small>${remembered ? SIGN_OUT_REMEMBERED_WORDS : SIGN_OUT_WORDS}</small></span></button>`;
  return html`<details class="wf-menu"><summary class="${remembered ? "wf-me wf-me--remembered" : "wf-me"}"${data} title="${role === null ? name : `${name}, ${roleShown}`}"><span class="wf-av" aria-hidden="true">${initialsOf(s.name)}</span><span><b>${name}</b><small>${roleShown}</small></span></summary><div class="wf-menu__b">${signedInHtml(s.since, now)}${themeItem}${signOut}</div></details>`;
}

/** What Sign out says it ends (the WorkShell card's person menu): this browser's session, and a remembered browser's memory too. */
export const SIGN_OUT_WORDS = "this browser only";
export const SIGN_OUT_REMEMBERED_WORDS = "this browser only, which stops remembering it";

/**
 * The person menu's first line (the WorkShell card, issue #1356): when this session signed in, as every page says when
 * something happened ("Signed in 2h ago", `when.mjs`), with the instant in UTC on hover. Nothing for a session whose start is
 * not known (an error page drawn before the session is read) or a page with no clock.
 */
export function signedInHtml(since, now) {
  if (!Number.isFinite(since) || !Number.isFinite(now) || since > now || utcText(since) === "unknown") return null;
  return html`<p class="wf-menu__l">Signed in ${timeHtml(since, now, { since: "Signed in" })}</p>`;
}

/**
 * The crumbs above a page's head (the WorkShell card's top line): System for a System section, the section's item, and
 * the page itself when it is not its section's first page; a page about one subject (a run, a host, a resident) names it.
 */
function crumbsHtml(name, here, heading, query = null) {
  return html`<nav class="wf-crumbs" aria-label="Where you are">${crumbsInner(name, here, heading, query)}</nav>`;
}

/** The crumbs without their frame, or `own` in their place (an ended run on a task, issue #1360): what a live update swaps in. */
export function crumbsInner(name, here, heading, query = null, own = null) {
  if (own !== null) return crumbLine(own);
  const section = here !== null && here !== "chat" ? sectionOf(here) : null;
  const entry = [...SIDEBAR.work, ...SIDEBAR.system].find(([id]) => id === here) ?? null;
  const parts = [];
  if (SIDEBAR.system.some(([id]) => id === here)) parts.push(html`<span>System</span>`);
  // A section's first page whose view has a name of its own (the board, `crumb`) keeps the section's link before it, as the
  // WorkTasksCalm card draws it: "Tasks / Board".
  const crumb = Object.hasOwn(PAGES, name) && typeof PAGES[name].crumb === "string" ? PAGES[name].crumb : null;
  if (section !== null && entry !== null && (section.page !== name || crumb !== null)) parts.push(html`<a href="${PAGES[section.page].path}">${entry[1]}</a>`);
  // A section's view is named by its view's label (Spend's Budget split, Settings' Audit log), where its title is the
  // section's own and the crumbs would say "Spend / Spend"; a page about one subject names the subject.
  const view = section !== null && section.page !== name && Object.hasOwn(PAGES, name) && heading === PAGES[name].title ? section.tabs.find(([tab]) => tab.split("#")[0] === name)?.[1] : null;
  // Issue #1363: a project's roadmap is a page of the project, which its title names.
  if (name === "project-roadmap") parts.push(html`<a href="${ui.pageHref(PAGES, "project-home", { id: query?.id }) ?? PAGES.projects.path}">${heading}</a>`, html`<span aria-current="page">${PAGES[name].title}</span>`);
  // Issue #1363: and so are its settings, whose heading is its name (the WorkProjectSettingsCalm card's "Projects / api / Settings").
  else if (name === "project") parts.push(html`<a href="${ui.pageHref(PAGES, "project-home", { id: query?.id }) ?? PAGES.projects.path}">${query?.id ?? "Project"}</a>`, html`<span aria-current="page">Settings</span>`);
  // Issue #1709: a section of them is a page under Settings, by its own name (the WorkProjectCouncilCalm card's crumbs).
  else if (PROJECT_SETTINGS_PAGES.includes(name)) parts.push(html`<a href="${ui.pageHref(PAGES, "project-home", { id: query?.id }) ?? PAGES.projects.path}">${query?.id ?? "Project"}</a>`, html`<a href="${ui.pageHref(PAGES, "project", { id: query?.id }) ?? PAGES.projects.path}">Settings</a>`, html`<span aria-current="page">${heading}</span>`);
  // Issue #1792: one starter is a page under Starters (the WorkStarterCalm card's crumbs).
  else if (name === "starter") parts.push(html`<a href="${PAGES.starters.path}">${PAGES.starters.title}</a>`, html`<span aria-current="page">${heading}</span>`);
  // Issue #1719: its main is a page of it, which its title names whole.
  else if (name === "project-main") parts.push(html`<a href="${ui.pageHref(PAGES, "project-home", { id: query?.id }) ?? PAGES.projects.path}">${query?.id ?? "Project"}</a>`, html`<span aria-current="page">main</span>`);
  // Issue #1328: one of its views is a page of it too, by the view's own name (the WorkViewsCalm card's crumbs); issue #1708: and what it knows, its skills
  // and its progress, by what each page is called.
  else if (["project-views", "project-skills", "project-knowledge", "project-progress"].includes(name)) parts.push(html`<a href="${ui.pageHref(PAGES, "project-home", { id: query?.id }) ?? PAGES.projects.path}">${query?.id ?? "Project"}</a>`, html`<span aria-current="page">${heading}</span>`);
  // Issue #1363: one roadmap item is a page under its project's Roadmap tab, by the item (the WorkRoadmapItemCalm card's crumbs).
  else if (name === "project-roadmap-item") parts.push(html`<a href="${ui.pageHref(PAGES, "project-home", { id: query?.id }) ?? PAGES.projects.path}">${query?.id ?? "Project"}</a>`, html`<a href="${ui.pageHref(PAGES, "project-roadmap", { id: query?.id }) ?? PAGES.projects.path}">${PAGES["project-roadmap"].title}</a>`, html`<span aria-current="page">${heading}</span>`);
  // Issue #1363: an update is a page of its project's roadmap, named by when it ran (the WorkRoadmapRunCalm card).
  else if (name === "project-roadmap-update") parts.push(html`<a href="${ui.pageHref(PAGES, "project-home", { id: query?.id }) ?? PAGES.projects.path}">${query?.id ?? "Project"}</a>`, html`<a href="${ui.pageHref(PAGES, "project-roadmap", { id: query?.id }) ?? PAGES.projects.path}">${PAGES["project-roadmap"].title}</a>`, html`<span aria-current="page">${heading}</span>`);
  // Issue #1361: retiring a machine is a page of that machine.
  else if (name === "host-disk") parts.push(html`<a href="${ui.pageHref(PAGES, "host", { name: query?.name }) ?? PAGES.fleet.path}">${query?.name ?? "Machine"}</a>`, html`<span aria-current="page">${PAGES[name].title}</span>`);
  else if (name === "host-retire") parts.push(html`<a href="${ui.pageHref(PAGES, "host", { name: query?.name }) ?? PAGES.fleet.path}">${heading}</a>`, html`<span aria-current="page">${PAGES[name].title}</span>`);
  // Issue #1240: a project's councils are a page of it, and one council a page under them, by the request it judged.
  else if (name === "council") {
    parts.push(html`<a href="${ui.pageHref(PAGES, "project-home", { id: query?.id }) ?? PAGES.projects.path}">${query?.id ?? "Project"}</a>`);
    if (query?.run) parts.push(html`<a href="${ui.pageHref(PAGES, "council", { id: query.id })}">${PAGES[name].title}</a>`);
    parts.push(html`<span aria-current="page">${query?.run ? heading : PAGES[name].title}</span>`);
  } else if (name === "projects-lists" && String(heading) !== PAGES[name].title) {
    // Issue #1363: a list drawn whole is a page under Lists, as the WorkListsCalm card's crumbs say it: "Projects / Lists / Launch".
    parts.push(html`<a href="${PAGES[name].path}">${PAGES[name].title}</a>`, html`<span aria-current="page">${heading}</span>`);
  } else if (name === "fault") {
    // Issue #1580: a fault is a page under Needs you, by what it is with, as the WorkFaultCalm card's crumbs say it.
    parts.push(html`<a href="${PAGES.parked.path}">${PAGES.parked.title}</a>`, html`<span aria-current="page">${heading}</span>`);
  } else if (name === "models-all" || name === "model-pool") {
    // Issue #1683: a pool, and every number of the models, stand under Models, as the WorkPool card's crumbs say it.
    parts.push(html`<a href="${PAGES.models.path}">${PAGES.models.title}</a>`, html`<span aria-current="page">${name === "models-all" ? "In full" : crumb ?? heading}</span>`);
  } else if (name === "connections-mcp" || name === "connections-subscriptions") {
    // Issue #1717: what Connections has a page of its own for stands under it, as the calm cards' crumbs say it.
    parts.push(html`<a href="${PAGES.connections.path}">${PAGES.connections.title}</a>`, html`<span aria-current="page">${heading}</span>`);
  } else if (name === "connections-sign-in") {
    // Issue #1756: the sign-in's days and steps stand under the logins, one page deeper.
    parts.push(html`<a href="${PAGES.connections.path}">${PAGES.connections.title}</a>`, html`<a href="${PAGES["connections-subscriptions"].path}">${PAGES["connections-subscriptions"].title}</a>`, html`<span aria-current="page">${heading}</span>`);
  } else if (name === "models-edit") {
    // Issue #1361: what changes a role or a pool is a page under Models, as the WorkModelsEditCalm card's crumbs say it.
    parts.push(html`<a href="${PAGES.models.path}">${PAGES.models.title}</a>`, html`<span aria-current="page">Change</span>`);
  } else if (name === "watch-board" || name === "dispatchers") {
    // Issue #1711: a rule's board and a dispatcher stand under Watch, by their own names.
    parts.push(html`<a href="${PAGES.watch.path}">${PAGES.watch.title}</a>`, html`<span aria-current="page">${heading}</span>`);
  } else if (name === "task-new" && query?.goal === true) {
    // Issue #1310: a goal is New task's second tab, as the WorkGoalTasksCalm card's crumbs say it.
    parts.push(html`<a href="${PAGES["task-new"].path}">${PAGES["task-new"].title}</a>`, html`<span aria-current="page">A goal</span>`);
  } else parts.push(html`<span aria-current="page">${crumb ?? view ?? heading}</span>`);
  return crumbLine(parts);
}

const crumbLine = (parts) => html`${parts.map((p, i) => (i === 0 ? p : html` <span aria-hidden="true">/</span> ${p}`))}`;

/** The search a page has of its own, with the words its address holds: over its tasks (issue #1706) or the settings (issue #1717). Null for any other page. */
function ownSearch(name, role, value) {
  if (["tasks", "parked"].includes(name)) return { ...(role === "operator" ? TASK_SEARCH : TASK_SEARCH_VIEWER), value };
  return name === "config" ? { ...SETTINGS_SEARCH, action: PAGES.config.path, value } : null;
}

/**
 * The top line (the WorkShell card): the crumbs, the one search over tasks, projects and runs (issue #1449, `search.mjs`: a GET form
 * whose address opens the page its words lead to, so it works without a script), the live pill on a live page, the read-only chip on a read-only console, and Ask pi.
 */
function toplineHtml({ crumbs, live, readOnly, ask, own = null }) {
  // On Tasks the same form narrows the page under it as a person types (issue #1706); Enter looks everywhere, there too. On Settings it
  // looks for a setting (issue #1717); its page then names the way to the search everywhere.
  const search = ui.searchForm({ action: SEARCH_PATH, max: SEARCH_MAX, ...(own ?? { placeholder: "Search tasks, projects, runs", label: "Search tasks, projects and runs" }) });
  return html`<div class="wf-top">${crumbs}${search}${live}${readOnly ? ui.chip("Read-only console", { status: "attention", icon: "shield" }) : null}${ask}</div>`;
}

/**
 * The phone's tab bar (issue #1706, under 760 px, where the sidebar shows its mark alone): Home, Goals, Tasks, Ask pi where there is one, and
 * Menu. New task stands in the row above the page. Menu is a `<details>`, as the person menu is, so it opens with no script: it holds every
 * section the bar has no tab for, and is the current one on their pages.
 */
function tabbarHtml({ here, role, chat }) {
  const tab = (href, glyph, label, current) => html`<a href="${href}"${current ? html` aria-current="page"` : null}>${ui.icon(glyph)}<span>${label}</span></a>`;
  // Issue #1734: who looks along has no Ask pi, so Projects has its place.
  const own = role === "viewer" ? [...TAB_SECTIONS, "projects"] : TAB_SECTIONS;
  const tabs = SIDEBAR.work.filter(([id]) => own.includes(id) && mayOpen(sectionOf(id).page, role)).map(([id, label, glyph]) => tab(PAGES[sectionOf(id).page].path, glyph, label, here === id));
  const rest = [...SIDEBAR.work.filter(([id]) => !own.includes(id)), ["system", "System", "doctor"], ...SIDEBAR.system].filter(([id]) => mayOpen(sectionOf(id).page, role));
  const links = rest.map(([id, label, glyph]) => html`<a class="wf-menu__i" href="${PAGES[sectionOf(id).page].path}"${here === id ? html` aria-current="page"` : null}>${ui.icon(glyph)}<span>${label}</span></a>`);
  const menu = html`<details class="wf-menu wf-tabmenu"><summary${rest.some(([id]) => id === here) ? html` aria-current="page"` : null}>${ui.icon("more")}<span>Menu</span></summary><div class="wf-menu__b" role="group" aria-label="More of the console">${links}</div></details>`;
  return html`<nav class="wf-tabbar" aria-label="Console, on a phone">${tabs}${chat ? tab("/chat", "comment", "Ask pi", here === "chat") : null}${menu}</nav>`;
}
/** The sections with a tab of their own; the menu has the others. */
/** The pages drawn as the calm cards draw them (#1675): their cards have more room inside, and a head of a title and one line. */
export const CALM_PAGES = new Set(["overview", "task", "tasks", "parked", "task-new", "projects", "project-new", "project-home", "project-skills", "project-knowledge", "project-progress", "secrets", "devices", "updates", "audit", "settings-defaults", "goals", "goal", "project-roadmap", "setup", "setup-talk", "timeline", "project-main", "projects-lists", "projects-timeline", "project-roadmap-item", "project-roadmap-update", "project-views"]);

const TAB_SECTIONS = Object.freeze(["home", "goals", "tasks"]);

/** The person menu's word for a remembered browser, after the role (issue #849). */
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
 * detail counts as Runs in the sidebar and its crumbs link back to it; its heading names the run.
 *
 * In order inside `<main>`: the top line, the head (on a page drawn once, when it was drawn and Reload, where the role may open
 * it: a viewer refused the audit log is not offered its address), the read-only banner on a read-only console, the restart
 * banner when `ctx.restart` holds a notice (issue #845, `restartBannerHtml`), the done banner, the live notes on a live page, `inner`, for an operator on a console that takes changes the confirm slot, and
 * on a live page the held note's template.
 *
 * `headline` is the page's headline panel's first content (text or a fragment, an empty one included, which the stream
 * fills later), drawn under the title as `#p-headline` (see the header); null, the default, draws no line.
 *
 * `beside` (issue #882) is a fragment on the title's own line, after the `<h1>` and outside it, so the heading stays the
 * title alone: the run page's short link (`run-path.mjs`). Drawn once, with the page: a run's target never changes.
 * `aside` (issue #1357) is a side panel beside `<main>`, in the shell's third column (the WorkTasksCalm card's `wf-panel`):
 * `{ label, section }`, its name and its one panel section, which the stream swaps like any other.
 * `greeting` (issue #1356) is the heading's words in place of the title, Home's greeting, while the crumbs and the
 * document's title keep the page's name. Null, the default, draws the `<h1>` as every other page has it.
 * `inner` may be a function of the shell's own banners (a write's done banner, the live notes), for a page that places them
 * itself: a dialog has them inside it, where the person is.
 */
/**
 * Issue #1192: a kept file's page goes back to whose it is, the resident's page or the run's, named by the query that
 * `parsePageQuery` already held to its rules. A run whose record is gone has a page with nothing on it (issue #1271), so its
 * file goes back to Kept pages, which lists it.
 */
function artifactBack(q, entry) {
  if (typeof q?.id === "string" && (entry?.record === "gone" || entry?.state === "no-run")) return html`<a class="back" href="${ui.pageHref(PAGES, "kept-pages")}">${ui.icon("chev-l", { size: "sm" })}${PAGES["kept-pages"].title}</a>`;
  if (typeof q?.resident === "string") return html`<a class="back" href="${ui.pageHref(PAGES, "resident", { name: q.resident })}">${ui.icon("chev-l", { size: "sm" })}${q.resident}</a>`;
  if (typeof q?.id === "string") return html`<a class="back" href="${`${PAGES.run.path}?id=${encodeURIComponent(q.id)}`}">${ui.icon("chev-l", { size: "sm" })}${q.id}</a>`;
  return null;
}

export function shellHtml(name, ctx, inner, { headline = null, description = null, end = null, title = null, titled = null, crumbs: ownCrumbs = null, greeting = null, aside = null, crumb = null } = {}) {
  if (typeof name !== "string" || !Object.hasOwn(PAGES, name)) throw new RangeError(`no such page: ${String(name)}`);
  const role = roleOf(ctx?.session);
  const meta = mayOpen(name, role) ? PAGES[name] : { ...PAGES[name], live: false };
  // Each page lights its section's item in the sidebar (`PAGES[name].section`); the fleet chat's page lights Ask pi.
  const here = !mayOpen(name, role) ? null : sectionPageOf(name, ctx?.query);
  const start = LIVE_STATES.start;
  const glyphs = Object.entries(LIVE_GLYPHS).map(([state, glyph]) => liveGlyph(state, glyph));
  const liveHtml = meta.live ? html`<span id="live-status" class="${start.cls}" role="status" aria-live="polite" title="${start.title}"${dataUnread(ctx?.data, name, role) ? html` data-unread` : null}><span class="dot"></span>${glyphs}<span data-live-word>${start.word}</span></span>` : null;
  // A kept file's page goes back to whose it is (issue #1192), the one way back the crumbs do not draw.
  const back = name === "artifact" ? artifactBack(ctx?.query, ctx?.data?.artifactEntry) : null;
  const heading = title ?? (name === "run" && typeof ctx?.query?.id === "string" && ctx.query.id !== "" ? html`${ctx.query.id}` : ["host", "host-settings", "host-retire", "resident"].includes(name) && typeof ctx?.query?.name === "string" ? html`${ctx.query.name}` : meta.title);
  const reload = mayOpen(name, role) ? selfHref(name, ctx?.query) : null;
  const drawn = !meta.live && reload !== null ? drawnHtml(ctx?.data?.now, reload, end) : end;
  const readOnly = Boolean(ctx?.readOnly);
  const ro = readOnly ? readOnlyBannerHtml() : null;
  const restart = restartBannerHtml(ctx?.restart ?? null, { operator: role === "operator", readOnly });
  // A flash is a write's done banner, or since issue #849 a notice about this browser's sign-in (`notice`), which changed nothing to undo.
  const flash = ctx?.flash !== null && typeof ctx?.flash === "object" ? (ctx.flash.notice === true ? noticeFlashHtml(ctx.flash) : doneBannerHtml(withoutHere(ctx.flash, reload))) : null;
  const offer = ctx?.offer === true && role !== null && role !== "agent" ? rememberOfferHtml() : null;
  const notes = meta.live ? liveNoteHtml({ maxStreams: ctx?.maxStreams, reload }) : null;
  const writes = role === "operator" && !readOnly && ctx?.slot !== false ? confirmSlotHtml() : null;
  const held = meta.live ? html`<template id="held-note">${heldNoteHtml()}</template>` : null;
  // Issue #1191: the fleet chat on every page, for an operator where a fleet chat is declared (`chat-dock.mjs`): the
  // top line's button and the sidebar's, and the dock beside the page in the person's mode; on the chat page itself, the
  // buttons alone.
  const chatOn = role === "operator" && ctx?.fleetChat?.declared === true;
  const dockMode = chatOn ? ctx.fleetChat.dock ?? "open" : null;
  const askTop = chatOn ? chatButtonHtml({ mode: dockMode, here: name === "chat" }) : null;
  const askSide = chatOn ? chatButtonHtml({ mode: dockMode, here: name === "chat", side: true }) : null;
  const aboutRef = name === "run" ? ctx?.query?.id : ["host", "host-disk", "host-settings", "host-retire", "resident", "artifact", ...PROJECT_SETTINGS_PAGES].includes(name) ? ctx?.query?.name ?? ctx?.query?.id : null;
  const aboutTitle = typeof aboutRef === "string" && aboutRef !== "" ? `${meta.title} ${aboutRef}` : meta.title;
  const dock = chatOn && name !== "chat" ? chatDockHtml({ mode: dockMode, about: { title: aboutTitle, path: name === "goals" && reload !== null ? selfHref(name, withoutWords(ctx?.query)) : reload ?? PAGES[name].path }, canConfirm: !readOnly, waiting: ctx.fleetChat.waiting ?? null, state: ctx.fleetChat.state ?? null }) : null;
  const sub = headline === null ? (description === null ? null : html`<p class="wf-sub">${description}</p>`) : name === "run" ? html`<div class="wf-sub"><span id="${HEADLINE_ID}" data-panel>${headline}</span></div>` : html`<p class="wf-sub"><span id="${HEADLINE_ID}" data-panel>${headline}</span></p>`;
  const person = personMenuHtml({ session: ctx?.session, role, theme: ctx?.theme, now: ctx?.data?.now ?? null });
  const crumbs = ownCrumbs ?? crumbsHtml(name, here, crumb ?? heading, ctx?.query);
  return html`<a class="skip" href="#main">Skip to content</a>
${SPRITE}
<div class="${`wf${role === "viewer" ? " wf--looks" : ""}${aside === null ? "" : " wf--aside"}${dock === null ? "" : ` page--chat-${dockMode}`}`}">
${sidebarHtml({ here, role, nav: navParts(ctx?.data, role, meta.live), person, ask: askSide, add: role === "operator" && !readOnly ? newTaskLink() : null })}
<main id="main" class="wf-main${CALM_PAGES.has(name) ? " calm" : ""}" tabindex="-1">
${toplineHtml({ crumbs, live: liveHtml, readOnly, ask: askTop, own: mayOpen(name, role) ? ownSearch(name, role, ctx?.query?.q ?? null) : null })}
<div class="wf-head"><div class="wf-head__lead">${back}${titled ?? html`<h1>${greeting ?? heading}</h1>`}${sub}</div>${drawn}</div>
${typeof inner === "function" ? inner(html`${ro}${restart}${flash}${offer}${notes}`) : html`${ro}${restart}${flash}${offer}${notes}${inner}`}${writes}${held}
</main>
${aside === null ? null : html`<aside class="wf-panel" aria-label="${aside.label}">${aside.section}</aside>
`}${dock}${tabbarHtml({ here, role, chat: chatOn })}</div>`;
}

/**
 * A page of setting up (issue #1762, the WorkSetupCalm and WorkFirstRunCalm cards): one question and nothing beside it. No menu, no search and
 * no crumbs; at the left who it is, in the middle how far (`way`), at the right the way out (`out`). What a page needs besides stays: the skip
 * link, the live state for a screen reader, the notes and the one slot a preview opens in. The question is the page's heading, in `inner`.
 */
export function quietHtml(name, ctx, inner, { way = null, out = null } = {}) {
  const role = roleOf(ctx?.session), meta = PAGES[name], readOnly = Boolean(ctx?.readOnly), reload = selfHref(name, ctx?.query), start = LIVE_STATES.start;
  const glyphs = Object.entries(LIVE_GLYPHS).map(([state, glyph]) => liveGlyph(state, glyph));
  const live = html`<span class="sr"><span id="live-status" class="${start.cls}" role="status" aria-live="polite" title="${start.title}"${dataUnread(ctx?.data, name, role) ? html` data-unread` : null}><span class="dot"></span>${glyphs}<span data-live-word>${start.word}</span></span></span>`;
  // Each answer draws the next question, which says that it was heard. Only what has an Undo, or a sentence of its own, is said on top.
  const flash = ctx?.flash !== null && typeof ctx?.flash === "object" ? (ctx.flash.notice === true ? noticeFlashHtml(ctx.flash) : QUIET_FLASH.includes(ctx.flash.kind) ? null : doneBannerHtml(withoutHere(ctx.flash, reload))) : null;
  const notes = liveNoteHtml({ maxStreams: ctx?.maxStreams, reload });
  // Connecting a forge changes this console's settings, and Set it up has it start again by itself (`setup-talk-host.mjs`), so nobody is asked to.
  // Whose page it is, as the person menu says on every other page: the script sends it with each write and each stream.
  const who = typeof ctx?.session?.name === "string" && role !== null ? html`<template data-whose data-name="${ctx.session.name}" data-role="${role}"></template>` : null;
  const renewsItself = name === "setup-talk" && ctx?.restart?.managed === true && ctx.restart.title === RESTART_TITLE;
  const writes = role === "operator" && !readOnly && ctx?.slot !== false ? confirmSlotHtml() : null;
  return html`<a class="skip" href="#main">Skip to content</a>
${SPRITE}
<div class="wlc">
<header class="wlc-top"><a class="wf-brand" href="/"><span class="brandpill__m">pi</span>pi-dispatch</a>${way}${readOnly ? ui.chip("Read-only console", { status: "attention", icon: "shield" }) : null}${out}${live}${who}</header>
<main id="main" class="wlc-c" tabindex="-1">${restartBannerHtml(renewsItself ? null : ctx?.restart ?? null, { operator: role === "operator", readOnly })}${flash}${notes}${inner}${writes}${meta.live ? html`<template id="held-note">${heldNoteHtml()}</template>` : null}</main>
</div>`;
}
const QUIET_FLASH = Object.freeze(["setup-talk-say", "setup-talk-apply", "setup-talk-github"]);

/**
 * A whole page in the console's frame for a page that is not a screen (the sign-in pages, the error pages): the skip
 * link (`skip` names it: "Skip to sign-in" on a sign-in page) and the sprite, then the page. With `nav` and a `session`
 * it is the one shell (the WorkShell card: "A 404 keeps the sidebar"): the sidebar with the role's items and the
 * person's menu, the top line with its crumbs, search and read-only chip but no live pill (the page has no stream), and
 * the head with the title. Otherwise (sign-in, and the error pages that show no navigation: 421, 500, 503) it is the
 * sign-in frame: the pi-dispatch pill and the theme button only, until #1362 builds WorkSignIn. `titleShown` false keeps
 * the `<h1>` for a screen reader and draws no head (the WorkSignIn card's page is its card alone, whose own heading leads
 * it). `sub` is the line under the title (the WorkSignIn card's "The console could not find what this address points
 * to."), drawn only with a head. `name` is the body's `data-page`, which the script and the page's stylesheet read.
 * `here` marks a section's item current where the page stands for one (the run-id 404 is a run's page, which counts as
 * Runs as the run detail does); by default none is. `data` holds what the sidebar's numbers stand on where they are known without a
 * read (issue #1449): an error page draws what the console already has, and never waits for the fleet.
 */
export function frameHtml({ name, title, sub = null, theme = null, session = null, readOnly = false, nav = false, skip = "Skip to content", titleShown = true, here = null, restart = null, data = null }, inner) {
  const signedIn = nav && session !== null && typeof session === "object";
  const role = roleOf(session);
  // Issue #845: the restart banner on a page with navigation only, never one an anonymous visitor is shown.
  const notice = signedIn ? restartBannerHtml(restart) : null;
  if (signedIn) {
    const current = typeof here === "string" && NAV.includes(here) && mayOpen(sectionOf(here).page, role) ? here : null;
    const subLine = typeof sub === "string" && sub !== "" ? html`<p class="wf-sub">${sub}</p>` : null;
    const head = titleShown ? html`<div class="wf-head"><div class="wf-head__lead"><h1>${title}</h1>${subLine}</div></div>` : html`<h1 class="sr">${title}</h1>`;
    const body = html`<a class="skip" href="#main">${skip}</a>
${SPRITE}
<div class="${role === "viewer" ? "wf wf--looks" : "wf"}">
${sidebarHtml({ here: current, role, nav: navParts(data, role, false), person: personMenuHtml({ session, role, theme }), ask: null, add: role === "operator" && !readOnly ? newTaskLink() : null })}
<main id="main" class="wf-main" tabindex="-1">
${toplineHtml({ crumbs: crumbsHtml(name, current, title), live: null, readOnly: Boolean(readOnly), ask: null })}
${head}
${readOnly ? readOnlyBannerHtml() : null}${notice}${inner}
</main>
${tabbarHtml({ here: current, role, chat: false })}</div>`;
    return page({ title: `pi-dispatch console: ${title}`, name, body, theme });
  }
  const subLine = typeof sub === "string" && sub !== "" ? html`<p class="wf-sub">${sub}</p>` : null;
  const head = titleShown ? html`<div class="wf-head"><div class="wf-head__lead"><h1>${title}</h1>${subLine}</div></div>` : html`<h1 class="sr">${title}</h1>`;
  const body = html`<a class="skip" href="#main">${skip}</a>
${SPRITE}
<div class="page">
<header class="top">${brandPill()}<div class="top__end">${themeButton(theme)}</div></header>
<main id="main" tabindex="-1">
${head}
${notice}${inner}
</main>
</div>`;
  return page({ title: `pi-dispatch console: ${title}`, name, body, theme });
}

/**
 * The sign-in page (the WorkSignIn card): `signin.mjs`'s card, in the sign-in frame, posted by the script as JSON (a plain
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
 * The one-time link's landing page (the WorkSignIn card): the script reads the code from the fragment, drops it from
 * history and posts it, switching the card to `used` or `nocode` as the answer says. `state` is the card's first state;
 * `notice` a notice to draw shown, for a panel golden (`signin.mjs` `linkContent`; the server passes neither).
 */
export function loginCodePage({ theme = null, state = "wait", notice = null, invite = undefined } = {}) {
  return frameHtml({ name: "login-code", title: LINK_PAGE_TITLE, theme, skip: "Skip to sign-in", titleShown: false }, linkContent({ state, notice, invite }));
}
