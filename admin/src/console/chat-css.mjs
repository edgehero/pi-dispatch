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
`;

/** The console's own, beside the card's. */
export const CHAT_CONSOLE_CSS = `
.fc-said { white-space: pre-wrap; overflow-wrap: anywhere; }
.fc-log { min-height: 240px; max-height: calc(100vh - 380px); overflow-y: auto; }
.fc-chat .banner { margin-bottom: var(--space-4); }
.fc-chat [data-chat-status] { margin-top: 8px; }
@media (max-width: 1180px) {
  .fc-layout { grid-template-columns: minmax(0, 1fr); }
  .fc-layout > #p-chat { order: -1; }
  .fc-log { max-height: none; }
}
`;

export const CHAT_CSS = `${CHAT_DESIGN_CSS}${CHAT_CONSOLE_CSS}`;
