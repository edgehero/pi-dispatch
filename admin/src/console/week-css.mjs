/** The week's rules on Outcomes (issue #1572): the WorkOutcomesCalm card's own, which bundle.css has none of. `wkr-of` and `wkr-learn` are the page's. */
export const WEEK_CSS = `
.wkr { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 24px; margin: 8px 0 4px; }
.wkr--one { grid-template-columns: minmax(0, 1fr); }
.wkr-key { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 8px 0 12px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wkr-key span { display: inline-flex; align-items: center; gap: 6px; }
.wkr-rows { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wkr-rows li { display: grid; grid-template-columns: 60px minmax(0, 1fr) 72px 72px; gap: 12px; align-items: center; min-height: 28px; font-size: 13px; line-height: 18px; }
.wkr-rows li > span { display: grid; font-weight: 650; text-align: right; font-variant-numeric: tabular-nums; }
.wkr-rows small, .wkr-rows em { color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 400; font-style: normal; }
.wkr-bar { display: block; }
.wkr-bar rect { stroke: var(--surface); stroke-width: 2; }
.wkr-product { fill: var(--ok); }
.wkr-upkeep { fill: var(--idle); }
.wkr-self { fill: var(--attention); }
rect.wkr-none, .wkr-bar rect.wkr-none { fill: var(--surface); stroke: var(--line-strong); stroke-width: 1.5; stroke-dasharray: 3 3; }
.wkr-bar text { font-size: 13px; font-weight: 700; }
.wkr-t-product { fill: var(--on-ok); }
.wkr-t-upkeep, .wkr-t-none { fill: var(--ink); }
.wkr-t-self { fill: var(--on-attention); }
.wkr-do { display: grid; gap: 10px; margin: 8px 0 0; padding: 0; list-style: none; }
.wkr-do li { display: grid; gap: 4px; justify-items: start; padding: 14px 16px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 14px; line-height: 20px; }
.wkr-do small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wkr-do .btn { margin-top: 4px; }
.wkr-of { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 8px; }
.wkr-of b { outline: 2px solid var(--ink); outline-offset: 1px; border-radius: var(--radius-pill); font-weight: inherit; }
.wkr-learn { display: grid; gap: 18px; margin: 0; padding: 0; list-style: none; }
.wkr-learn li + li { border-top: 1px solid var(--line); padding-top: 16px; }
@media (max-width: 1100px) {
  .wkr { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .wkr-rows li { grid-template-columns: 1fr auto auto; }
  .wkr-rows .wkr-bar { grid-column: 1 / -1; grid-row: 2; }
}
`;
