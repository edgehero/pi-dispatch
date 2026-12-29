/**
 * Spend, Breakdown, Budget split, Capacity and Change models, drawn calm (issue #1716): the WorkSpendCalm, WorkSpendBreakdownCalm,
 * WorkSpendSplitCalm, WorkSpendCapacityCalm and WorkModelsEditCalm cards' own rules, which bundle.css has none of. The last part is the
 * console's: a range of days the cards do not draw, long names, and the parts a line opens.
 */
export const SPEND_CSS = `
.bz { display: grid; margin: 0; padding: 0; list-style: none; }
.bz li + li { border-top: 1px solid var(--line); }
.bz a:not(.btn) { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) 40px; gap: 16px; align-items: center; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.bz small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.bz b { text-align: right; }
.bz svg { display: block; }
.bz-t { fill: var(--surface-3); }
.bz-f { fill: var(--running); }
.kn-w { margin: 0 0 10px; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.db { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); margin: 0; padding: 0; list-style: none; }
.db a { display: grid; justify-items: center; color: var(--ink); text-decoration: none; font-size: 13.5px; line-height: 19px; }
.db svg { display: block; margin-bottom: 8px; border-bottom: 1px solid var(--line-strong); }
.db span { color: var(--ink-muted); }
.db small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.db-b { fill: color-mix(in srgb, var(--running) 45%, var(--surface)); }
.db-b--now { fill: var(--running); }
.db-c { stroke: var(--ink-muted); stroke-width: 1.5; stroke-dasharray: 4 4; }
.db-k { display: flex; align-items: center; gap: 8px; margin: 12px 0 0; color: var(--ink-muted); font-size: 12.5px; }
.db-k i { width: 22px; border-top: 1.5px dashed var(--ink-muted); }
.bz--p a:not(.btn) { grid-template-columns: 210px minmax(0, 1fr) 40px; }
.bz--p .bz-n { display: flex; align-items: center; gap: 10px; }
.bz--p li + li { border-top: 0; }
.bz--p a:not(.btn) { padding: 7px 0; }
.bz--p small { white-space: nowrap; }
.tb { margin: 0; padding: 0; list-style: none; }
.tb li + li { border-top: 1px solid var(--line); }
.tb a, .tb-h { display: grid; grid-template-columns: 190px minmax(0, 1fr) 62px minmax(0, 1.6fr) 62px; gap: 16px; align-items: center; padding: 12px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.tb-h.tb-h { padding: 0 0 6px; color: var(--ink-muted); font-size: 12.5px; }
.tb li:nth-child(2) { border-top: 0; }
.tb b { text-align: right; }
.tb svg { display: block; }
.tb--paid { fill: var(--running); }
.tb--plan { fill: color-mix(in srgb, var(--ink) 28%, var(--surface)); }
.spl { margin: 0; padding: 0; list-style: none; }
.spl a { display: grid; grid-template-columns: 74px minmax(0, 1fr) 190px; gap: 18px; align-items: center; padding: 9px 0; color: var(--ink); text-decoration: none; }
.spl svg { display: block; overflow: visible; }
.sl-s { fill: var(--surface-3); }
.sl-p { fill: var(--running); }
.sl-o { fill: var(--failed); }
.sl-f { stroke: var(--ink); stroke-width: 2; }
.sl-n { color: var(--ink-muted); font-size: 14px; line-height: 19px; }
.sl-n b { color: var(--ink); }
.sl-n em { display: block; color: var(--failed-ink); font-style: normal; font-size: 13px; }
.sl-k { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin: 14px 0 0; color: var(--ink-muted); font-size: 12.5px; }
.sl-k span { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.sl-k i { width: 16px; height: 10px; border-radius: 3px; }
.tb-k.tb-k { display: none; }
.tb-k2 { background: color-mix(in srgb, var(--ink) 28%, var(--surface)); }
.sl-k1 { background: var(--surface-3); }
.sl-k2 { background: var(--running); }
.sl-k3 { background: var(--failed); }
.sl-k .sl-k4 { width: 2px; height: 14px; background: var(--ink); }
@media (max-width: 760px) {
  .db small { display: none; }
  .bz--p a:not(.btn) { grid-template-columns: minmax(0, 1fr) 90px 36px; }
  .bz--p .bz-n { flex-wrap: wrap; gap: 2px 8px; }
  .tb-h { display: none; }
  .tb a { grid-template-columns: minmax(0, 1fr) 62px; gap: 6px 12px; }
  .tb .bz-n { grid-column: 1 / -1; font-weight: 600; }
  .spl a { grid-template-columns: 74px minmax(0, 1fr); gap: 4px 12px; }
  .spl svg { grid-column: 1 / -1; grid-row: 2; }
  .sl-n em { display: inline; margin-left: 8px; }
  .tb-k.tb-k { display: flex; }
}
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; }
.rg-part { display: contents; } .rg-part > section:not(:target):not(:has(:target)):not([data-part-open]) { display: none; } .rg-part > section { scroll-margin-top: 12px; }
.rn-p { margin: 0 0 6px; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.rn-p b { color: var(--ink); }
.pg-say { margin: 0 0 12px; overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
.kn-w b, .bz b, .tb b, .db b { font-variant-numeric: tabular-nums; }
.sp-n a { color: inherit; text-decoration: none; }
.sp-n a:hover { text-decoration: underline; text-underline-offset: 3px; }
.db { grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }  /* as many days as the range has: the card draws seven */
.db li { min-width: 0; }
.db a:hover .db-b { fill: var(--running); }
.db span { white-space: nowrap; }
.db--many span { font-size: 12px; }
.db-h { fill: var(--running-tint); stroke: var(--running); stroke-width: 1.5; stroke-dasharray: 4 3; }
.db-k { flex-wrap: wrap; gap: 6px 18px; }
.db-k span { display: inline-flex; align-items: center; gap: 8px; }
.db-k .db-k2 { width: 14px; height: 10px; border: 1.5px dashed var(--running); border-radius: 3px; background: var(--running-tint); }
.kn-w.db-w { margin: 10px 0 0; font-size: 13px; }
.bz--p a:not(.btn) { grid-template-columns: minmax(0, 230px) minmax(0, 1fr) 58px; }
.bz--p .bz-n { flex-wrap: wrap; gap: 2px 10px; min-width: 0; }
.bz--p small { white-space: normal; }
.bz .wf-ptag { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.bz, .tb, .spl { overflow-wrap: anywhere; }
.rn-f { margin-bottom: 8px; } .rn-f .seg { flex-wrap: wrap; }
.tb a, .tb-h { grid-template-columns: minmax(0, 200px) minmax(0, 1fr) 78px minmax(0, 1.6fr) 84px; }
.bz--s a:not(.btn) { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) 68px; }
.bz--s li + li { border-top: 0; }
.bz--s a:not(.btn) { padding: 6px 0; }
.sl-k { row-gap: 4px; }
.sl-k span { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.sl-k i { flex: none; }
@media (max-width: 760px) { .tb a { grid-template-columns: minmax(0, 1fr) 84px; } .bz b { white-space: nowrap; } .bz--p a:not(.btn) { grid-template-columns: minmax(0, 1fr) 80px 52px; } }
.sets { margin: 0; padding: 0; list-style: none; overflow-wrap: anywhere; }
.sets li + li { border-top: 1px solid var(--line); }
.sets a, .sets div { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 20px 9px 0; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; }
.sets a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.sets a > span, .sets div > span { flex: none; max-width: 60%; }
.sets b { min-width: 0; font-weight: 650; text-align: right; }
.sets small { min-width: 0; color: var(--ink-muted); font-size: 13.5px; text-align: right; }
.sets a:hover span { text-decoration: underline; text-underline-offset: 3px; }
.hx { display: flex; justify-content: space-between; margin: 6px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.cp { margin: 0; padding: 0; list-style: none; }
.cp a { display: grid; grid-template-columns: minmax(82px, 130px) minmax(0, 1fr) 140px; gap: 18px; align-items: center; padding: 9px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; overflow-wrap: anywhere; }
.cp a:hover b { text-decoration: underline; text-underline-offset: 3px; }
.cp small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.cp svg { display: block; }
.cp line { stroke: var(--line-strong); stroke-dasharray: 4 4; }
.cp-b { fill: var(--running); }
.cp-b--f { fill: var(--ink); }
.cp-no { fill: var(--surface-3); }
.cp-r { text-align: right; }
.cp-x.cp-x { margin: 4px 158px 12px 148px; }
.cp-k1 { background: var(--running); }
.cp-k2 { background: var(--ink); }
.cp-k3 { background: var(--surface-3); }
.hb { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; overflow-wrap: anywhere; }
.hb li { display: grid; grid-template-columns: minmax(74px, 170px) minmax(0, 1fr) 40px; gap: 12px; align-items: center; font-size: 14px; }
.hb .wf-ptag { justify-self: start; max-width: 100%; white-space: normal; }
.hb svg { display: block; }
.hb rect { fill: var(--ok); }
.hb b { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
@media (max-width: 760px) {
  .sets a, .sets div { padding-block: 6px; }
  .cp a { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; }
  .cp svg { grid-column: 1 / -1; grid-row: 2; }
  .cp-x.cp-x { margin: 4px 0 12px; }
  .hb li { grid-template-columns: minmax(74px, 110px) minmax(0, 1fr) 40px; }
}
.cnr, .rls { margin: 0; padding: 0; list-style: none; overflow-wrap: anywhere; }
.cnr li { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 16px; align-items: center; padding: 9px 0; font-size: 14.5px; line-height: 20px; }
.cnr li + li, .rls li + li { border-top: 1px solid var(--line); }
.cnr div { display: grid; grid-template-columns: minmax(0, 1fr) 76px; gap: 5px 14px; align-items: center; }
.cnr svg { display: block; }
.cnr b { font-weight: 600; font-variant-numeric: tabular-nums; }
.cnr--was, .cnr-k1 { fill: color-mix(in srgb, var(--ink) 28%, var(--surface)); background: color-mix(in srgb, var(--ink) 28%, var(--surface)); }
.cnr--new, .cnr-k2 { fill: var(--running); background: var(--running); }
.rls li { display: grid; grid-template-columns: 220px minmax(0, 1fr) auto; gap: 8px 26px; align-items: center; padding: 14px 0; }
.rls li:first-child { padding-top: 2px; }
.rls b { display: block; font-size: 14.5px; line-height: 20px; }
.rls b a { color: inherit; text-decoration: none; }
.rls b a:hover { text-decoration: underline; text-underline-offset: 3px; }
.rls small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.rls .mx1 { display: grid; grid-template-columns: minmax(0, 1fr) 160px; gap: 16px; width: 100%; }
.rls .mx1 > :first-child { width: 100%; max-width: none; }
.setl + .sets { margin-top: 12px; }
#p-wspc-state .banner__act { flex-wrap: wrap; }  /* two counters that were lost are two buttons, wider than a phone */
#p-wspc-state .banner__act:has(> :nth-child(2)) { grid-column: 1 / -1; }  /* and they stand under what they are about, which else has no width left */
@media (max-width: 760px) {
  .cnr li { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .rls li { grid-template-columns: minmax(0, 1fr) auto; }
  .rls .mx1 { grid-column: 1 / -1; grid-row: 2; grid-template-columns: minmax(0, 1fr); gap: 5px; }
}
`;
