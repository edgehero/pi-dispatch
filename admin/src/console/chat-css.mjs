/**
 * Issue #1191: the fleet chat's page (`/chat`). Its rules are the FleetChat card's own, copied intact from
 * design/tools/gen_fleet_chat.py for the classes the page draws (console-chat-page.test.mjs holds each one to the
 * published card), then the few the console needs beside them: a message keeps its line breaks, the conversation
 * scrolls inside its panel, and below the card's three columns' width the page is one column, the conversation first.
 */

/** The card's rules, as gen_fleet_chat.py writes them. */
export const CHAT_DESIGN_CSS = `
.fc-layout { display: grid; grid-template-columns: 260px minmax(0, 1fr) 300px; gap: var(--space-4); align-items: start; }
.fc-note { margin-top: 12px; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.fc-new { margin-bottom: 10px; }
.fc-convs { display: grid; gap: 2px; }
.fc-conv { display: grid; gap: 2px; padding: 8px 10px; border-radius: var(--radius-md); color: var(--ink); text-decoration: none; font-size: 13px; line-height: 18px; }
.fc-conv small { font-size: 11.5px; color: var(--ink-muted); }
.fc-conv:hover { background: var(--surface-2); }
.fc-conv--on { background: var(--surface-2); font-weight: 650; }
.fc-thread { display: grid; gap: var(--space-4); list-style: none; margin: 0; padding: 0; }
.fc-msg { display: grid; gap: 8px; min-width: 0; }
.fc-msg--me { justify-items: end; }
.fc-bubble { max-width: 80%; padding: 10px 14px; border-radius: 16px 16px 4px 16px; background: var(--surface-2); font-size: 14px; line-height: 20px; }
.fc-text { display: grid; gap: 8px; font-size: 14px; line-height: 21px; min-width: 0; }
.fc-text .code { white-space: normal; overflow-wrap: anywhere; }
.fc-tool { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 6px 10px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12px; color: var(--ink-muted); }
.fc-tool .code { font-size: 12px; color: var(--ink); }
.fc-tool .fc-arg { color: var(--ink-muted); }
.fc-tool__w { flex: 1; min-width: 120px; }
.fc-out { margin: 0; padding: 10px 12px; border-left: 3px solid var(--line-strong); border-radius: 0 var(--radius-md) var(--radius-md) 0; background: var(--surface-2); font-size: 13.5px; line-height: 20px; }
.fc-out__l { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; font-size: 11.5px; font-weight: 650; color: var(--ink-muted); }
.fc-card { display: grid; gap: 8px; padding: 12px 14px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 2px var(--attention-ink); }
.fc-card__h { display: flex; align-items: flex-start; gap: 8px; font-weight: 650; font-size: 14px; line-height: 20px; }
.fc-card__h .ic { margin-top: 2px; flex: none; }
.fc-card__s { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.fc-card__a { display: flex; flex-wrap: wrap; gap: 8px; }
.fc-answer { margin: 0; padding: 8px 12px; border-left: 3px solid var(--attention-ink); border-radius: 0 var(--radius-md) var(--radius-md) 0; background: var(--surface-2); font-size: 13.5px; line-height: 20px; color: var(--ink); }
.fc-said { white-space: pre-wrap; overflow-wrap: anywhere; }
.fc-compose { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; margin-top: var(--space-5); padding-top: var(--space-4); border-top: 1px solid var(--line); }
.fc-compose textarea { width: 100%; min-width: 0; resize: vertical; }
.fc-compose .fc-note { grid-column: 1 / -1; margin-top: 0; }
.fc-think { font-size: 12.5px; color: var(--ink-muted); }
.fc-think summary { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; list-style: none; }
.fc-tool.tone-ok > .ic { color: var(--ok-ink); }
.fc-tool.tone-running > .ic { color: var(--running-ink); }
.fc-tool.tone-attention { box-shadow: inset 0 0 0 1px var(--attention-ink); }
.fc-tool.tone-attention > .ic { color: var(--attention-ink); }
.fc-tool__w { flex: 1; min-width: 120px; color: var(--ink); font-weight: 600; }
.fc-appr { display: grid; gap: 8px; }
.fc-appr__h { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 650; color: var(--attention-ink); }
.fc-compose__box { display: grid; gap: 6px; min-width: 0; }
.fc-bubble--held { display: flex; gap: 8px; align-items: flex-start; background: var(--attention-tint); color: var(--attention-ink); }
.fc-bubble--held .ic { margin-top: 3px; flex: none; }
.fc-ctx { display: inline-flex; align-items: center; gap: 6px; justify-self: start; padding: 3px 4px 3px 10px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 12px; }
.fc-ctx__x { display: inline-grid; place-items: center; width: 20px; height: 20px; border: 0; border-radius: 50%; background: transparent; color: var(--ink-muted); cursor: pointer; }
.fc-drawer__h { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
.fc-drawer__a { margin-left: auto; display: inline-flex; align-items: center; gap: 10px; }
.fc-modes { display: inline-flex; padding: 2px; border-radius: var(--radius-pill); background: var(--surface-2); }
.fc-modes button { padding: 4px 10px; border: 0; border-radius: var(--radius-pill); background: transparent; color: var(--ink-muted); font: inherit; font-size: 12px; font-weight: 600; }
.fc-modes button[aria-pressed="true"] { background: var(--surface); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,.12); }
.fc-ul { display: grid; gap: 4px; padding-left: 18px; list-style: disc; }
.fc-ol { display: grid; gap: 4px; padding-left: 22px; list-style: decimal; }
.fc-pre { max-width: 100%; margin: 0; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-family: var(--font-mono); font-size: 12.5px; line-height: 18px; white-space: pre; overflow-x: auto; }
.fc-tool__out { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: var(--radius-pill); box-shadow: inset 0 0 0 1px var(--line-strong); font-size: 11.5px; font-weight: 650; color: var(--ink-muted); }
.fc-state { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.fc-state b { color: var(--ink); font-weight: 650; }
`;

/**
 * The console's own, beside the card's, for the chat wherever it is drawn. Issue #1292: a message's line breaks
 * (`.fc-said`) and an answer card's quote (`.fc-answer`) are the FleetChat cards' own rules now, copied above.
 */
export const CHAT_TEXT_CSS = `
/* Issue #1242: a card that says what a change does, a row each; its narrow column holds one beside no other. */
.fc-card .wf-props { grid-template-columns: minmax(0, 1fr); gap: 8px; }
.fc-card .wf-props dd.fc-said { display: block; font-weight: 400; }
.fc-card__a { align-items: center; }  /* a word beside its button */
.fc-chat .banner { margin-bottom: var(--space-4); }
.fc-chat [data-chat-status] { margin-top: 8px; }
`;

/** The chat page's own: the card's three columns, the conversation scrolling in its panel, one column when narrow. */
export const CHAT_CONSOLE_CSS = `
/* Issue #1235: a form card asks; it is not an approval, so its ring is the line's, not attention's. */
.fc-ask { box-shadow: inset 0 0 0 1px var(--line-strong); }
.fc-ask__choices { display: flex; flex-wrap: wrap; gap: 8px; }
.fc-ask__choice { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 2px; height: auto; min-height: 32px; max-width: 100%; text-align: left; white-space: normal; }
.fc-ask__choice[aria-pressed="true"] { box-shadow: inset 0 0 0 2px var(--focus); }
.fc-ask__d { font-size: 12px; line-height: 16px; font-weight: 400; color: var(--ink-muted); }
.fc-ask__roles { display: grid; gap: 8px; }
.fc-ask__role { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.fc-ask__role .code { min-width: 72px; font-size: 12.5px; }
.fc-ask__role .select { flex: 1; min-width: 0; max-width: 100%; }
.fc-log { min-height: 240px; max-height: calc(100vh - 380px); overflow-y: auto; }
@media (max-width: 1180px) {
  .fc-layout { grid-template-columns: minmax(0, 1fr); }
  .fc-layout > #p-chat { order: -1; }
  .fc-log { max-height: none; }
}
`;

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
 * keeps 490, the width residents-css.mjs measured a resident page's tables for. A layout that sets columns of its own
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
export const OWN_COLUMNS = Object.freeze(["models-layout", "updates-layout", "connections-layout", "triggers-layout", "project-layout", "zt-layout"]);
const notOwn = OWN_COLUMNS.map((c) => `:not(.${c})`).join("");

export const CHAT_DOCK_CSS = `
.fc-dockbar__scrim { display: none; }
.fc-dockbar__rail { display: none; position: relative; }
/* Issue #1221: the cards waiting, over the rail button's corner; the button stays the one thing to press. */
.fc-dockbar__waiting { position: absolute; top: -6px; right: -6px; pointer-events: none; }
.fc-dockbar__waiting .count { box-shadow: 0 0 0 2px var(--surface); }
.fc-dockbar { overflow: hidden; }
.fc-dockbar__in { display: flex; flex-direction: column; gap: var(--space-3); min-height: 0; height: 100%; padding: var(--space-4) var(--space-5); background: var(--surface); box-shadow: inset 1px 0 0 var(--line); }
.fc-dockbar__in h2 { margin: 0; font-size: 16px; }
.fc-dockbar__body { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.fc-dockbar__body .fc-chat { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.fc-dockbar__body .fc-log { flex: 1; min-height: 0; max-height: none; overflow-y: auto; align-content: start; }
.fc-dockbar__body .fc-compose { margin-top: var(--space-3); padding-top: var(--space-3); }
.fc-dockbar__body .fc-drawer__h { margin-bottom: var(--space-3); }
.fc-dockbar__body .fc-drawer__h > .fc-note { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; }
.fc-modes__page { display: inline-flex; align-items: center; padding: 4px 10px; border-radius: var(--radius-pill); color: var(--ink-muted); font-size: 12px; font-weight: 600; text-decoration: none; }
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

/** Global: the card's rules and the dock's, for every page an operator may open the dock on. */
export const FLEET_CHAT_CSS = `${CHAT_DESIGN_CSS}${CHAT_TEXT_CSS}${CHAT_DOCK_CSS}`;

/** The chat page's own (`PAGE_CSS.chat`, scoped to it): the three columns and the log's height. */
export const CHAT_CSS = CHAT_CONSOLE_CSS;
