/**
 * An always-on automation, drawn calm (issue #1712): the WorkResidentCalm, WorkResidentMessagesCalm, WorkResidentEditCalm and
 * WorkResidentHistoryCalm cards' own rules, which bundle.css has none of. The last part is the console's own.
 */
export const RESIDENTS_CSS = `
.hx { display: flex; justify-content: space-between; margin: 6px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.nt-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 18px; padding: 14px 18px 14px 24px; border-radius: 22px; background: var(--surface); }
.nt-foot > span { display: flex; flex-wrap: wrap; gap: 8px; }
.nt-foot .field__check { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14.5px; }
.mg { display: grid; gap: 10px; margin: 0 0 14px; padding: 0; list-style: none; }
.mg li { justify-self: start; max-width: 88%; font-size: 14px; line-height: 20px; }
.mg p { margin: 2px 0; padding: 9px 13px; border-radius: 14px; background: var(--surface-2); }
.mg small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.mg .mg--you { justify-self: end; text-align: right; }
.mg .mg--you p { background: var(--running-tint); text-align: left; }
.mg-b { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
.mg-b .textarea { width: 100%; height: 42px; min-height: 0; }
#p-wrsc-gets .sets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 36px; }
#p-wrsc-gets .sets li:nth-child(2) { border-top: 0; }
.gt-f { color: var(--ink-muted); font-size: 14px; }
.nm { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0 0 14px; padding: 0; list-style: none; }
.nm li { display: grid; gap: 2px; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
.nm b { font-size: 24px; line-height: 28px; font-weight: 800; }
.nm span { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.rn { margin: 0; padding: 0; list-style: none; }
.rn li + li { border-top: 1px solid var(--line); }
.rn a { display: grid; grid-template-columns: 26px minmax(0, 1fr) 150px 84px; gap: 14px; align-items: center; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.rn .ic, .rn .mk { justify-self: center; }
.rn-t { min-width: 0; }
.rn-t .wf-ptag { margin-right: 8px; }
.rn-t b { font-weight: 650; }
.rn-t small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.rn-c { font-size: 13.5px; }
.rn-a { color: var(--ink-muted); font-size: 13px; text-align: right; }
.sl-k { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin: 14px 0 0; color: var(--ink-muted); font-size: 12.5px; }
.sl-k span { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.sl-k i { width: 16px; height: 10px; border-radius: 3px; }
.alw { display: grid; grid-template-columns: minmax(0, 1fr) 64px 200px 64px minmax(0, 1fr); align-items: stretch; }
.alw-c { display: grid; grid-template-rows: auto repeat(3, 1fr); gap: 10px; }
.alw-c h3 { margin: 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 500; }
.alw-n { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 12px; align-items: center; padding: 12px 16px; border-radius: 16px; background: var(--surface-2); color: var(--ink); text-decoration: none; }
.alw-n > b { font-size: 24px; line-height: 28px; font-weight: 800; text-align: right; font-variant-numeric: tabular-nums; }
.alw-n strong { display: block; font-size: 14.5px; line-height: 20px; font-weight: 650; }
.alw-n small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.alw-n--out { background: var(--running-tint); }
.alw-n--you { background: var(--parked-tint); }
.alw-n--no { background: none; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.alw-w { display: block; width: 100%; height: calc(100% - 28px); margin-top: 28px; }
.alw-p { fill: none; stroke: var(--line-strong); stroke-width: 2; vector-effect: non-scaling-stroke; }
.alw-p--you { stroke: var(--parked); }
.alw-p--no { stroke-dasharray: 4 4; }
.alw-m { align-self: center; display: grid; justify-items: center; gap: 3px; margin-top: 28px; padding: 22px 12px; border-radius: 22px; box-shadow: inset 0 0 0 2px var(--ink); text-align: center; }
.alw-i { display: grid; place-items: center; width: 40px; height: 40px; margin-bottom: 6px; border-radius: 50%; background: var(--ink); color: var(--surface); }
.alw-m strong { font-size: 17px; line-height: 23px; }
.alw-m small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.mg--you .tk__acts { justify-content: flex-end; margin-top: 2px; }
.rwk { margin: 0; padding: 0; list-style: none; }
.rwk a { display: grid; grid-template-columns: 48px minmax(0, 1fr) 52px; gap: 12px; align-items: center; padding: 3px 0; color: var(--ink); font-size: 13.5px; line-height: 20px; text-decoration: none; }
.rwk b { font-weight: 550; }
.rwk svg { display: block; overflow: visible; }
.rwk span { text-align: right; font-variant-numeric: tabular-nums; }
.rwk .rwk-all { color: var(--failed); font-weight: 700; }
.rwk-t { fill: var(--surface-2); }
.rwk-r { fill: var(--running); }
.rwk-p { fill: var(--surface-3); }
.rwk-k { fill: var(--running-tint); stroke: var(--running); stroke-dasharray: 3 3; }
.rwk-e { stroke: var(--surface); stroke-width: 2; }
.rwk-e--you { fill: var(--parked); }
.rwk-e--bad { fill: var(--failed); }
.rwk-e--was { fill: var(--ink); }
.rwk-h.rwk-h { margin: 2px 64px 0 60px; }
.rwk-k1 { background: var(--running); }
.rwk-k2 { background: var(--running-tint); box-shadow: inset 0 0 0 1px var(--running); }
.rwk-k3 { background: var(--surface-3); }
.sl-k .rwk-k4, .sl-k .rwk-k5, .sl-k .rwk-k6 { width: 10px; border-radius: 50%; }
.rwk-k4 { background: var(--parked); }
.rwk-k5 { background: var(--failed); }
.rwk-k6 { background: var(--ink); }
#p-wrsc-gets .sets { grid-template-columns: minmax(0, 1fr); }
.rwk-2 { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 40px; align-items: start; }
.rqt { width: 100%; border-collapse: collapse; font-size: 14px; line-height: 20px; }
.rqt th { padding: 0 12px 6px 0; color: var(--ink-muted); font-size: 13px; font-weight: 500; text-align: left; }
.rqt td { padding: 6px 12px 6px 0; border-top: 1px solid var(--line); }
.rq-st { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; font-size: 14.5px; line-height: 21px; }
.rq-st .field__check { align-items: flex-start; white-space: normal; font-size: inherit; line-height: inherit; }
.rq-st input { flex: none; margin-top: 4px; }
.lgl { margin: 0; padding: 0; list-style: none; font-size: 13.5px; line-height: 19px; }
.lgl li { display: grid; grid-template-columns: 66px minmax(0, 1fr); gap: 12px; padding: 6px 0; }
.lgl time { color: var(--ink-muted); font-variant-numeric: tabular-nums; }
.lgl span { overflow-wrap: anywhere; }
.sets { margin: 0; padding: 0; list-style: none; }
.sets li + li { border-top: 1px solid var(--line); }
.sets a { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 20px 9px 0; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; }
.sets a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.sets a > span { flex: none; max-width: 60%; }
.sets b { font-weight: 650; text-align: right; }
.sets small { color: var(--ink-muted); font-size: 13.5px; text-align: right; }
.sets a:hover span { text-decoration: underline; text-underline-offset: 3px; }
@media (max-width: 760px) {
  .nt-foot { padding: 14px 16px; }
  .nt-foot > span { width: 100%; }
  .nt-foot .btn--primary { flex: 1 1 100%; order: -1; }
  #p-wrsc-gets .sets { grid-template-columns: minmax(0, 1fr); }
  .nm { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rn a { grid-template-columns: 26px minmax(0, 1fr) auto; }
  .rn-c { display: none; }
  .alw { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .alw-w { display: none; }
  .alw-c { grid-template-rows: none; gap: 5px; }
  .alw-n { padding: 5px 14px; }
  .alw-m { grid-template-columns: auto auto; justify-content: center; align-items: center; gap: 0 12px; margin: 0; padding: 10px 14px; text-align: left; }
  .alw-i { grid-row: 1 / 3; margin: 0; }
  .alw-m br { display: none; }
  .alw-m small::before { content: ""; }
  #p-wrsc-week .rwk a { padding: 1px 0; }
  .rwk-2 { grid-template-columns: minmax(0, 1fr); gap: 20px; }
  .rwk a { grid-template-columns: 44px minmax(0, 1fr) 46px; gap: 9px; }
  .rwk-h.rwk-h { margin: 2px 55px 0 53px; }
  .rwk-h span:nth-child(even) { display: none; }
  .sets a { padding-block: 6px; }
}
.rg-part { display: contents; } .rg-part > section:not(:target):not(:has(:target)):not([data-part-open]) { display: none; } .rg-part > section { scroll-margin-top: 12px; }
.nt-l:not(:has(section:not(:empty))) { display: none; } .nt-l:not(:has(section:not(:empty))) + .nt-l, .nt:not(:has(> .nt-l:last-child section:not(:empty))) > .nt-l:first-child { grid-column: 1 / -1; } .nt:not(:has(section:not(:empty))) { display: none; }
@media (min-width: 761px) { .nt-l .ways.ways { grid-template-columns: minmax(0, 1fr); } }
.sets { margin: 0; padding: 0; list-style: none; } .sets b, .sets small { min-width: 0; overflow-wrap: anywhere; }
.rsc-st { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 20px; } .rsc-st__l { flex: 1 1 320px; min-width: 0; display: flex; gap: 12px; align-items: flex-start; } .rsc-st__l > div { min-width: 0; } .rsc-st__l .mk { flex: none; } .rsc-st p { margin: 0; overflow-wrap: anywhere; font-size: 15px; line-height: 22px; } .rsc-st p + p { margin-top: 6px; }
.pg-say, .mg li, .lgl span, .nm span, .alw-n span, .alw-m strong { min-width: 0; overflow-wrap: anywhere; }
.mg-b .act { flex: 1 1 auto; min-width: 0; display: flex; gap: 10px; align-items: flex-end; margin: 0; } .mg-b .act .textarea { flex: 1 1 auto; min-width: 0; }
.cl small, .wf-card small, .wf-sys__l { min-width: 0; overflow-wrap: anywhere; }
.alw-c.alw-c { grid-template-rows: auto; grid-auto-rows: minmax(0, 1fr); } .alw-w.alw-w { height: 0; min-height: calc(100% - 28px); } .alw-n.alw-n { align-self: center; min-height: 72px; } .alw-n > b .ic { vertical-align: middle; } .alw-c > .wf-sys__l { align-self: center; }
@media (max-width: 760px) { .alw-c.alw-c { grid-auto-rows: auto; } .alw-n.alw-n { min-height: 0; } }
.rsc-st + .wf-card { margin-top: 18px; } .rsc-st .st-i { flex: none; }
#p-wrsc-page .pg-say { margin: 0; font-size: 18px; line-height: 26px; font-weight: 700; }
`;
