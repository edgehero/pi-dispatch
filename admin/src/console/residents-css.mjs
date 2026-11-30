/**
 * Issue #1136: the Residents tab of Fleet and a resident's own page. The published card rules are copied intact from
 * design/tools/gen_residents.py: ResidentsScreen's (also ResidentsViewer's and ResidentsPhone's) and ResidentDetail's,
 * which draws its own before the tab's, as `RESIDENT_CSS` serves them (console-fleet-design-css.test.mjs holds each card
 * to its copy); then a few rules for what the console's own data draws beside them.
 */

export const RESIDENTS_DESIGN_CSS = `
.rs-kp { display: flex; flex-wrap: wrap; gap: 6px; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
#p-rs-spend .pbar { margin: 0 0 var(--space-3); }
.rs-needs { display: grid; gap: 8px; }
.rs-need { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; border-radius: var(--radius-md); background: var(--attention-tint); }
.rs-need p { font-size: 14px; line-height: 20px; color: var(--ink); }
.rs-need .tile { background: var(--surface); }
.rs-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
.rs-card { display: grid; align-content: start; gap: 12px; }
.rs-card--held { box-shadow: inset 0 0 0 1.5px var(--attention); }
.rs-head { display: flex; align-items: center; gap: 10px; }
.rs-head h2 { font-size: 16px; font-weight: 700; }
.rs-head .badge { margin-left: auto; }
.rs-purpose { font-size: 16px; line-height: 23px; font-weight: 650; color: var(--ink); }
.rs-where { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; font-size: 12px; color: var(--ink-muted); }
.rs-where b { color: var(--ink); }
.rs-rows { display: grid; gap: 6px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); }
.rs-row { display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 8px; align-items: start; font-size: 13px; line-height: 19px; }
.rs-row dt { color: var(--ink-muted); font-weight: 650; }
.rs-row dd { margin: 0; min-width: 0; color: var(--ink); }
.rs-row dd .faint { margin-left: 6px; }
.rs-v { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; min-width: 0; }
.rs-v small { flex-basis: 100%; font-size: 12px; color: var(--ink-muted); }
.rs-v .code, .rs-model .code { white-space: normal; overflow-wrap: anywhere; font-size: 12px; }
.rs-models { display: grid; gap: 2px; justify-items: start; }
.rs-model { display: inline-flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.rs-model small { font-size: 11px; font-weight: 700; color: var(--ink-muted); }
.rs-m { display: grid; grid-template-columns: 84px minmax(0, 1fr) auto; gap: 10px; align-items: center; font-size: 12px; color: var(--ink-muted); }
.rs-m .pbar { width: 100%; display: block; }
.rs-m b { color: var(--ink); font-variant-numeric: tabular-nums; }
.rs-m--none { grid-template-columns: 84px minmax(0, 1fr); }
.rs-held { display: flex; flex-wrap: wrap; }
.rs-held .chip, .rs-kp .chip { height: auto; min-height: 26px; padding: 4px 10px; white-space: normal; }
.rs-act { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
.rs-st td:first-child { white-space: nowrap; }
@media (max-width: 1100px) { .rs-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .rs-need { grid-template-columns: auto minmax(0, 1fr); }
  .rs-need > .btn, .rs-need > form { grid-column: 2; justify-self: start; }
  .rs-st td.act { grid-column: 1 / -1; text-align: left; }
}
`;

export const RESIDENT_DETAIL_DESIGN_CSS = `
.titlebar__end { display: flex; align-items: center; gap: 10px; }
.rd-kp { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
#p-rd-spend .pbar { margin: 0 0 var(--space-3); }
.rd-why { display: block; font-size: 13px; line-height: 18px; color: var(--ink); max-width: 260px; }
.rd-code { display: block; margin-top: 2px; font-size: 11.5px; color: var(--ink-muted); }
.rd-how { font-size: 12px; line-height: 17px; color: var(--ink-muted); max-width: 260px; }
.rd-foot { display: flex; gap: 8px; align-items: flex-start; padding: var(--space-3) var(--space-5) var(--space-4); border-top: 1px solid var(--line); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.rd-foot .ic { flex: none; margin-top: 2px; }
.rd-fields { font-family: var(--font-mono); font-size: 12px; color: var(--ink-muted); }
.tbl td > time { white-space: nowrap; }
.fact dd .code { white-space: normal; overflow-wrap: anywhere; font-size: 12px; }
.fact dd small { display: block; margin-top: 2px; font-size: 12px; color: var(--ink-muted); }
pre.rd-entry { display: block; margin: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12px; line-height: 18px; white-space: pre; overflow-x: auto; max-width: 100%; }
.rd-entry-n { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-3); font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rd-entry-n .ic { flex: none; margin-top: 2px; color: var(--ink); }
.rd-entry-n b { color: var(--ink); }
.rd-act { display: inline-flex; align-items: center; gap: 6px; font-weight: 650; color: var(--ink); }
@media (max-width: 760px) {
  .titlebar__end { flex-wrap: wrap; }
  .rd-why, .rd-how { max-width: none; }
  .rd-foot { padding: var(--space-3) var(--space-4) var(--space-4); }
  .tbl.tbl--stack td > time { white-space: normal; }
}
`;

/**
 * What the console's own data needs beside the cards' rules: a card's notes, a closed code, a table cell's wrap, and on
 * a phone the feed's and the audit's stacked cells one to a line, since a job id that never breaks ran over the cell
 * beside it and a time squeezed into the other column broke at every dash.
 */
const RESIDENTS_RUNTIME_CSS = `
.rs-note { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rs-row dd .code, .rs-need .code { white-space: normal; overflow-wrap: anywhere; }
.rs-st td.wide .code { white-space: normal; overflow-wrap: anywhere; }
.rd-feed td, .rd-audit td { overflow-wrap: anywhere; }
@media (max-width: 760px) {
  #p-rd-feed .tbl--stack td, #p-rd-audit .tbl--stack td { grid-column: 1 / -1; }
}
`;

/** The Residents tab's rules, as `page-css.mjs` serves them. */
export const RESIDENTS_CSS = `${RESIDENTS_DESIGN_CSS}${RESIDENTS_RUNTIME_CSS}`;

/** A resident's page's rules: the detail card's, then the tab's (its cards, meters and models), then the adaptations. */
export const RESIDENT_CSS = `${RESIDENT_DETAIL_DESIGN_CSS}${RESIDENTS_DESIGN_CSS}${RESIDENTS_RUNTIME_CSS}`;
