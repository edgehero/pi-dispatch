/**
 * Where the Assistant stands on a page (issue #1364). How it looks is the design's (`.as-*`, `bundle.css`, pasted into `pulse-css.mjs`);
 * the cards draw the sidebar and the overlay inside a picture of a page, and these rules place them on the real one.
 */

/**
 * The dock on every page (`chat-dock.mjs`), the console's own: the card draws the sidebar and the overlay inside a mock-up
 * of a page, where the console places them on the real one. Open: past `DOCK_NARROW_MAX`, a column the window's height on the
 * right, the shell padded beside it by the dock's width (its `<main>` keeps its own sides, issue #1356); narrower, the
 * rail until the person opens it (`page--chat-shown`, the script's,
 * never kept), then a drawer over the page; on a phone, the whole screen. Overlay: over the page, larger, the page
 * dimmed beneath. Closed: a rail with the chat button. The conversation's log is what scrolls, so its newest message is
 * in view and the box stays at the bottom; the body holds what it places, so the page never grows with the
 * conversation. The page's class and the dock's `data-mode` say the mode; the script changes both.
 */
/**
 * The widest window, in the old frame's terms, at which the open dock is a rail and a drawer rather than a column beside
 * the page: the stylesheet below writes it, and the console serves it moved for the sidebar (`shell-geometry.mjs`
 * `shellMedia`), where the browser script's own check reads it (`windowWas`), so the two never disagree. It was 1,199
 * (a column from 1,200 px, where the page kept 732 px beside it); beside the sidebar that same room begins at 1,456 px,
 * which would put the dock away at 1,440, the cards' own width and the commonest desktop. So the column stands from
 * 1,440 px (served `windowWas(1183)`, 1,439), where the page keeps 716 px beside it, 16 fewer.
 */
export const DOCK_NARROW_MAX = 1183;
/** The widest window, in the same old frame's terms, at which a project's cards are one column beside the open dock: 1,800 px as served. */
export const PROJECT_DOCK_MAX = 1544;
/**
 * Issue #1495: the widest windows, in the same old frame's terms, at which a two-column page (`.cols`, its side column
 * `--side-w`, 470 px, and `.cols--wide-side`, 560 px) stands in one column beside the open dock: 1,699 and 1,789 px as
 * served. Beside the dock the page keeps the window less 724 px (716 at 1,440), so the main column kept the window less
 * 1,210 px: 230 px at 1,440, where a resident's page drew its questions about 25 characters to a line. From 1,700 px it
 * keeps 490, the width a resident page's old tables were measured for (issue #1167). A layout that sets columns of its own
 * (`OWN_COLUMNS`) is left as it is, and the project's stacks beside the dock already (#1242). A residual this leaves:
 * without the dock a plain `.cols` stands in two columns from 989 px as served, its main column under 490 px up to
 * 1,279 px (262 at 1,024), and `.cols--wide-side` up to 1,369 px (137 at 989), since bundle.css's own breakpoint is the old
 * frame's; that is the design folder's to move. Rejected: a side column that
 * shrinks, which would squeeze the cards drawn for 470 px instead.
 */
export const COLS_DOCK_MAX = 1443;
export const WIDE_COLS_DOCK_MAX = 1533;
/**
 * The two-column layouts that set columns of their own at the dock's widths, so the rule leaves them be: each has its own
 * `grid-template-columns` (the stylesheet test ties each to one). Setup's and config's layout classes set none there (config's
 * stacks at 1,356 px and below only), so those pages stack as a plain `.cols` does. Named, never a pattern on the class, so a
 * class that merely contains a word is not left squeezed by accident.
 */
export const OWN_COLUMNS = Object.freeze(["models-layout", "updates-layout", "connections-layout", "project-layout", "zt-layout"]);
const notOwn = OWN_COLUMNS.map((c) => `:not(.${c})`).join("");

export const CHAT_DOCK_CSS = `
.fc-dockbar__scrim { display: none; }
.fc-dockbar__rail { display: none; position: relative; }
/* Issue #1221: the cards waiting, over the rail button's corner; the button stays the one thing to press. */
.fc-dockbar__waiting { position: absolute; top: -6px; right: -6px; pointer-events: none; }
.fc-dockbar__waiting .count { box-shadow: 0 0 0 2px var(--surface); }
.fc-dockbar { overflow: hidden; }
.fc-dockbar__in { display: flex; flex-direction: column; gap: var(--space-3); min-height: 0; height: 100%; padding: var(--space-4) var(--space-5); background: var(--surface); box-shadow: inset 1px 0 0 var(--line); }
.as-name { margin: 0; font-size: 15px; line-height: 20px; }
.fc-dockbar__body { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.fc-dockbar__body .as-chat { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.fc-dockbar__body .as-msgs { flex: 1; min-height: 0; overflow-y: auto; align-content: start; }
.fc-dockbar__body .as-sugg { flex-wrap: nowrap; flex: none; overflow-x: auto; scrollbar-width: none; }
.fc-dockbar__body .as-sugg > * { flex: none; }
.fc-dockbar__body .as-in { flex: none; }
.page--chat-open { padding-right: 420px; }
.page--chat-open > .fc-dockbar { position: fixed; z-index: 30; top: 0; right: 0; bottom: 0; width: 420px; }
.page--chat-overlay > .fc-dockbar { position: fixed; z-index: 60; top: 5vh; left: 50%; transform: translateX(-50%); width: min(880px, calc(100vw - 32px)); height: 90vh; border-radius: var(--radius-lg); }
.page--chat-overlay > .fc-dockbar .fc-dockbar__in { border-radius: var(--radius-lg); box-shadow: 0 24px 80px rgba(0, 0, 0, .28), 0 0 0 1px var(--line); }
.page--chat-overlay > .fc-dockbar__scrim { display: block; position: fixed; inset: 0; z-index: 55; background: rgba(20, 20, 18, .28); }
.page--chat-closed > .fc-dockbar { position: fixed; z-index: 30; right: 12px; bottom: 12px; overflow: visible; }
.page--chat-closed > .fc-dockbar .fc-dockbar__in { display: none; }
.page--chat-closed > .fc-dockbar .fc-dockbar__rail { display: block; padding: 4px; border-radius: var(--radius-pill); background: var(--surface); box-shadow: 0 0 0 1px var(--line); }
/* Issue #1357: a task's side panel goes under the board while the dock holds the page's right and leaves no third column. */
@media (min-width: ${DOCK_NARROW_MAX + 1}px) and (max-width: 1456px) {
  .wf--aside.page--chat-open { grid-template-columns: 248px minmax(0, 1fr); }
  .wf--aside.page--chat-open > .wf-panel { grid-column: 2; border-left: 0; border-top: 1px solid var(--line); }
}
/* Issue #1242: a project's cards stand in one column while the dock holds the page's right, up to where two have room beside it: its council's form needs the width. */
@media (min-width: ${DOCK_NARROW_MAX + 1}px) and (max-width: ${PROJECT_DOCK_MAX}px) { [data-page="project"] .page--chat-open .project-layout { grid-template-columns: minmax(0, 1fr); } }
/* Issue #1495: a two-column page stands in one column while the dock holds the page's right, up to where its main column keeps 490 px. */
@media (min-width: ${DOCK_NARROW_MAX + 1}px) and (max-width: ${COLS_DOCK_MAX}px) { .page--chat-open .cols${notOwn} { grid-template-columns: minmax(0, 1fr); } }
@media (min-width: ${DOCK_NARROW_MAX + 1}px) and (max-width: ${WIDE_COLS_DOCK_MAX}px) { .page--chat-open .cols--wide-side${notOwn} { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: ${DOCK_NARROW_MAX}px) {
  .page--chat-open { padding-right: 0; }
  .page--chat-open:not(.page--chat-shown) > .fc-dockbar { top: auto; left: auto; right: 12px; bottom: 12px; width: auto; overflow: visible; }
  .page--chat-open:not(.page--chat-shown) > .fc-dockbar .fc-dockbar__in { display: none; }
  .page--chat-open:not(.page--chat-shown) > .fc-dockbar .fc-dockbar__rail { display: block; padding: 4px; border-radius: var(--radius-pill); background: var(--surface); box-shadow: 0 0 0 1px var(--line); }
  .page--chat-open.page--chat-shown > .fc-dockbar { z-index: 50; width: min(420px, 100vw); }
  .page--chat-open.page--chat-shown > .fc-dockbar .fc-dockbar__in { box-shadow: -12px 0 40px rgba(0, 0, 0, .2), 0 0 0 1px var(--line); }
}
`;

/**
 * The dock on a phone, the window's (#1356): the dock is fixed to the window, not laid out in a page's content, so its
 * phone is the window's phone and the console serves these rules as written, beside the shell's (`style.mjs`), where
 * `shellMedia` would have served them up to 988 px and drawn a whole-screen drawer beside the sidebar. There the drawer
 * and the overlay take the whole screen, and the rail's button stands above the tab bar, which stays at the window's
 * foot, so it never covers a tab.
 */
export const CHAT_DOCK_PHONE_CSS = `
@media (max-width: 760px) {
  .page--chat-closed > .fc-dockbar, .page--chat-open:not(.page--chat-shown) > .fc-dockbar { bottom: 72px; }
  .page--chat-open.page--chat-shown > .fc-dockbar, .page--chat-overlay > .fc-dockbar { inset: 0; top: 0; left: 0; transform: none; width: 100vw; height: 100vh; height: 100dvh; border-radius: 0; }
}
`;

/** For every page an operator may open the dock on, and its own page's head. */
export const FLEET_CHAT_CSS = CHAT_DOCK_CSS;
