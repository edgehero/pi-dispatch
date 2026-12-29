/**
 * Ask pi's own rules (issue #1717, the WorkAssistantCalm card): the talk in the middle, its conversations at the left and the Assistant at
 * the right. A message is drawn by the tree the dock draws (`chat-view.mjs`), so here it only looks different: words in a bubble, and a
 * change that waits for the person in the colour of what waits.
 */
import { CONNECT_CSS } from "./connect-css.mjs";

export const ASSISTANT_CSS = `${CONNECT_CSS}
.asp { display: grid; grid-template-columns: 220px minmax(0, 1fr) 270px; gap: 18px; align-items: start; }
.as-l { display: grid; gap: 12px; justify-items: start; }
.as-l > div { width: 100%; min-width: 0; }
.as-l .as-convs { gap: 4px; margin: 0; }
.as-l .as-convs a { padding: 10px 14px; border-radius: 14px; font-size: 14px; }
.as-l .as-convs a span { font-weight: 700; }
.as-l .as-convs a small { font-size: 12.5px; line-height: 17px; }
.as-l .as-convs a:hover, .as-l .as-convs [aria-current] { background: var(--surface); }
.as-more summary { padding: 10px 14px; color: var(--ink-muted); font-size: 14px; font-weight: 650; cursor: pointer; }
.as-m .as-msgs { gap: 16px; min-height: 0; max-height: calc(100vh - 290px); }
.as-m .as-time .wf-pi { display: none; }
.as-m .as-time { font-size: 12.5px; font-weight: 500; color: var(--ink-muted); }
.as-m .as-me p { background: var(--running-tint); font-size: 15px; line-height: 22px; }
.as-m .as-b { justify-items: start; }
.as-m .as-w { display: grid; gap: 8px; max-width: 88%; padding: 9px 13px; border-radius: 14px; background: var(--surface-2); font-size: 15px; line-height: 22px; min-width: 0; }
.as-m .as-card { width: 100%; max-width: none; }
.as-m .as-card--waits { background: var(--parked-tint); box-shadow: none; border-radius: 16px; padding: 16px 18px; }
.as-m .as-card--waits .muted { color: var(--ink-muted); }
.as-m .as-did { max-width: none; }
.as-today { display: grid; gap: 6px; margin: 10px 0 14px; font-size: 14px; line-height: 20px; }
.as-today progress { appearance: none; width: 100%; height: 10px; border: 0; border-radius: 5px; background: var(--surface-3); overflow: hidden; }
.as-today progress::-webkit-progress-bar { background: var(--surface-3); }
.as-today progress::-webkit-progress-value { border-radius: 5px; background: var(--tone); }
.as-today progress::-moz-progress-bar { border-radius: 5px; background: var(--tone); }
#p-wapc-about [data-chat-state] { display: inline-flex; gap: 6px; align-items: center; color: var(--ink-muted); font-size: 13px; }
#p-wapc-about [data-chat-state] .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); }
@media (max-width: 1180px) {
  .asp { grid-template-columns: minmax(0, 1fr); }
  .asp > #p-wapc-chat { order: -1; }
  .as-m .as-msgs { max-height: none; }
}
@media (max-width: 760px) { .as-m .as-w { max-width: 100%; } }
`;
