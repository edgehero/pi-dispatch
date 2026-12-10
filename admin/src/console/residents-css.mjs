/**
 * Issue #1136, made calmer by issue #1167: the Residents tab of Fleet and a resident's own page. The published card rules
 * are copied intact from design/tools/gen_resident_page.py: the tab's (ResidentsScreen, ResidentsViewer, ResidentsPhone
 * and ResidentsCompact draw them) and a resident's page's (ResidentDetail, ResidentPage and ResidentPageStates), as
 * `RESIDENTS_CSS` and `RESIDENT_CSS` serve them (console-fleet-design-css.test.mjs holds each card to its copy); then a
 * few rules for what the console's own data draws beside them.
 */

/** The parts both pages draw: a status line, a sentence with its tone's glyph, a fold. */
const SHARED = `
.lp-strip { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; padding: 12px 16px; border-radius: var(--radius-lg); background: var(--surface); font-size: 13.5px; line-height: 20px; color: var(--ink-muted); }
.lp-strip > span { display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: wrap; }
.lp-strip b { color: var(--ink); font-weight: 650; }
.lp-strip .lp-strip__att { color: var(--attention-ink); }
.lp-line { display: inline-flex; align-items: flex-start; gap: 8px; min-width: 0; font-size: 14px; line-height: 20px; color: var(--ink); }
.lp-line > span { min-width: 0; overflow-wrap: anywhere; }
.lp-line .ic { flex: none; margin-top: 2px; color: var(--ink-muted); }
.lp-line.tone-attention .ic { color: var(--attention-ink); }
.lp-line.tone-ok .ic { color: var(--ok-ink); }
.lp-line.tone-failed .ic { color: var(--failed-ink); }
.lp-line.tone-refused .ic { color: var(--refused-ink); }
.lp-line.tone-running .ic { color: var(--running-ink); }
.lp-fold { padding: 10px 0; border-top: 1px solid var(--line); }
.lp-fold:first-child { border-top: 0; padding-top: 0; }
.lp-fold summary { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; cursor: pointer; font-size: 13px; color: var(--ink-muted); }
.lp-fold summary b { color: var(--ink); }
.lp-fold__b { margin-top: var(--space-3); min-width: 0; }
.lp-fold--card { border: 0; padding: 0; }
.rs-st td:first-child { white-space: nowrap; }
.stack > [data-panel] { min-width: 0; }
`;

export const RESIDENTS_DESIGN_CSS = `${SHARED}
.rs-needs { display: grid; gap: 8px; }
.rs-need { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; border-radius: var(--radius-md); background: var(--attention-tint); }
.rs-need p { font-size: 14px; line-height: 20px; color: var(--ink); }
.rs-need .tile { background: var(--surface); }
.rs-need--q { background: var(--parked-tint); }
.rs-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
.rs-grid + .rc-pair, .rc-pair + .rc-pair, .rc-pair + .rs-grid { margin-top: var(--space-5); }
.rs-card { display: grid; align-content: start; gap: 10px; min-width: 0; }
.rs-head { display: flex; align-items: center; gap: 10px; }
.rs-head h2 { font-size: 16px; font-weight: 700; min-width: 0; overflow-wrap: anywhere; }
.rs-head .badge { margin-left: auto; }
.rs-purpose { font-size: 16px; line-height: 23px; font-weight: 650; color: var(--ink); }
.rc-page { padding: 8px 10px; border-radius: var(--radius-md); background: var(--surface-2); }
.rc-page .lp-line { font-size: 13px; }
.rc-say .lp-line { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rs-act { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
.rc-pair { display: grid; gap: var(--space-3); }
.rc-pair__h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: 14px; font-weight: 500; }
.rc-pair__h > span { font-size: 12px; color: var(--ink-muted); }
.rc-pair__g { display: grid; grid-template-columns: minmax(0, 1fr) 28px minmax(0, 1fr); gap: var(--space-3); align-items: start; }
.rc-arrow { display: grid; place-items: center; height: 100%; color: var(--ink-muted); }
@media (max-width: 1100px) { .rs-grid { grid-template-columns: minmax(0, 1fr); } .rc-pair__g { grid-template-columns: minmax(0, 1fr); } .rc-arrow { transform: rotate(90deg); height: 20px; } }
@media (max-width: 760px) {
  .rs-need { grid-template-columns: auto minmax(0, 1fr); }
  .rs-need > .btn, .rs-need > form { grid-column: 2; justify-self: start; }
  .rs-st td.act { grid-column: 1 / -1; text-align: left; }
}
`;

export const RESIDENT_DETAIL_DESIGN_CSS = `${SHARED}
.titlebar__end { display: flex; align-items: center; gap: 10px; }
.lp-strip .lp-strip__say { flex-basis: 100%; }
.c2-list + .lp-qs { margin-top: var(--space-4); }
.lp-q .qform__act { display: flex; flex-wrap: wrap; gap: 8px; }
.lp-sum { margin-bottom: var(--space-4); padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); }
.lp-sum .lp-line { font-weight: 600; }
.lp-note { margin-bottom: var(--space-4); }
.lp-nums { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; margin-bottom: var(--space-4); }
.lp-n { display: grid; gap: 2px; padding: 10px 12px; border-radius: var(--radius-md); border: 1px solid var(--line); min-width: 0; }
.lp-n b { font-size: 24px; line-height: 28px; font-weight: 750; font-variant-numeric: tabular-nums; }
.lp-n span { font-size: 12px; line-height: 16px; color: var(--ink-muted); overflow-wrap: anywhere; }
.lp-n.tone-attention { background: var(--attention-tint); border-color: transparent; }
.lp-n.tone-failed { background: var(--failed-tint); border-color: transparent; }
.lp-n.tone-ok { background: var(--ok-tint); border-color: transparent; }
.lp-h { margin: var(--space-4) 0 var(--space-2); font-size: 13px; font-weight: 700; color: var(--ink); overflow-wrap: anywhere; }
.lp-h .code, .lp-text .code { white-space: normal; overflow-wrap: anywhere; }
.lp-count { display: inline-grid; place-items: center; min-width: 20px; height: 20px; margin-left: 4px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 12px; }
.lp-qs { display: grid; gap: 8px; margin-bottom: var(--space-4); }
.lp-qs .lp-h { margin-top: 0; margin-bottom: 0; }
.lp-q { display: grid; gap: 8px; padding: 12px 14px; border-radius: var(--radius-md); box-shadow: inset 3px 0 0 var(--parked); background: var(--surface-2); min-width: 0; }
.lp-q--done { box-shadow: inset 3px 0 0 var(--ok); }
.lp-q__h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-size: 12.5px; color: var(--ink-muted); }
.lp-q__t { font-size: 14px; line-height: 21px; color: var(--ink); overflow-wrap: anywhere; }
.lp-q__s { font-size: 13px; line-height: 19px; color: var(--ink-muted); overflow-wrap: anywhere; }
.lp-q__s b { color: var(--ink); }
.lp-num { font-variant-numeric: tabular-nums; }
.lp-st { display: inline-flex; align-items: center; gap: 6px; }
.lp-st .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ink-faint); flex: none; }
.lp-st.tone-ok .dot { background: var(--ok); }
.lp-st.tone-attention .dot { background: var(--attention); }
.lp-st.tone-failed .dot { background: var(--failed); }
.lp-more { margin-top: var(--space-3); }
.lp-more summary { cursor: pointer; font-size: 13px; color: var(--ink-muted); overflow-wrap: anywhere; }
.lp-list { margin: var(--space-2) 0 0 18px; display: grid; gap: 4px; font-size: 13px; line-height: 19px; list-style: disc; overflow-wrap: anywhere; }
.lp-text { margin-top: var(--space-3); font-size: 14px; line-height: 21px; color: var(--ink); overflow-wrap: anywhere; }
.lp-foot { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-4); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.lp-foot .ic { flex: none; margin-top: 2px; }
.lp-foot > span { min-width: 0; overflow-wrap: anywhere; }
.ld-list { display: grid; gap: 12px; }
.ld-row { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 2px 14px; align-items: baseline; font-size: 14px; line-height: 20px; }
.ld-k { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 650; color: var(--ink-muted); }
.ld-v { min-width: 0; overflow-wrap: anywhere; }
.ld-v small { display: block; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.ld-v .code { white-space: normal; overflow-wrap: anywhere; font-size: 12.5px; }
.lp-models { display: grid; gap: 2px; }
.lp-models small { display: inline; color: var(--ink-muted); font-size: 12px; }
.lp-models .lp-tag { font-size: 11px; font-weight: 700; }
.lp-pool summary { cursor: pointer; }
.lp-pool .lp-models { margin-top: 4px; }
.lp-egress { display: grid; gap: 6px; margin-top: 6px; }
.rs-v { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; min-width: 0; }
.rs-v small { flex-basis: 100%; font-size: 12px; color: var(--ink-muted); }
.c2-list { display: grid; gap: 8px; }
.c2-list > li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.c2-list > li > .ic { margin-top: 1px; }
.c2-list b { color: var(--ink); font-weight: 650; }
.rd-why { display: block; font-size: 13px; line-height: 18px; color: var(--ink); max-width: 260px; }
.rd-code { display: block; margin-top: 2px; font-size: 11.5px; color: var(--ink-muted); }
.rd-how { display: block; font-size: 12px; line-height: 17px; color: var(--ink-muted); }
.rd-foot { display: flex; gap: 8px; align-items: flex-start; padding: var(--space-3) var(--space-5) var(--space-4); border-top: 1px solid var(--line); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.rd-foot .ic { flex: none; margin-top: 2px; }
.rd-fields { font-family: var(--font-mono); font-size: 12px; color: var(--ink-muted); }
.tbl td > time { white-space: nowrap; }
pre.rd-entry { display: block; margin: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12px; line-height: 18px; white-space: pre; overflow-x: auto; max-width: 100%; }
.rd-entry-n { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-3); font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.rd-entry-n .ic { flex: none; margin-top: 2px; color: var(--ink); }
.rd-entry-n b { color: var(--ink); }
.rd-act { display: inline-flex; align-items: center; gap: 6px; font-weight: 650; color: var(--ink); }
@media (max-width: 760px) {
  .titlebar__end { flex-wrap: wrap; }
  .lp-nums { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ld-row { grid-template-columns: minmax(0, 1fr); }
  .rd-why { max-width: none; }
  .rd-foot { padding: var(--space-3) var(--space-4) var(--space-4); }
  .tbl.tbl--stack td > time { white-space: normal; }
}
`;

/**
 * A resident's page (issue #1167): up to `stackMax` px of viewport its living page's tables ("Its page", `#p-lp-page`)
 * are stacked as bundle.css stacks a table on a phone. The card stands in the main column of `.cols`, beside
 * `--side-w` (470 px), so it is the viewport less 534 px: at 1,024 px 490, its table's box 450. The cards' own table
 * (Latest decisions) needs 564 px with every word whole, so drawn as a table there it split words mid-letter ("sort ed
 * afte r") or scrolled inside its box, where the page's width check does not look. From 1,200 px the box is 626 px. A
 * media query, as the overview's and the audit log's (page-css.mjs `OVERVIEW_LAYOUT`, `AUDIT_LAYOUT`): the card is the
 * viewport less fixed parts, and a container query needs a browser newer than the console's floor.
 */
export const RESIDENT_PAGE_LAYOUT = Object.freeze({ stackMax: 1199 });

/**
 * What the console's own data needs beside the cards' rules: a closed code that wraps, a table cell's wrap, a rows list
 * that wraps its pill, the Messages panel's box, line under it and thread rows spaced as WorkResident's `p-wrs2-messages`
 * draws them (issue #1266: its card's rules are the Work layout's, which #1359 brings), and on a phone the feed's and the audit's stacked cells one to a line, since a job id that never
 * breaks ran over the cell beside it and a time squeezed into the other column broke at every dash. A living page's
 * cell breaks a word only where that word is wider than its line, and its tables stack up to
 * `RESIDENT_PAGE_LAYOUT.stackMax` by bundle.css's own `.tbl--stack` rules confined to its card (page-css.mjs
 * `stackRules`, which the stylesheet test holds them to).
 */
const RESIDENTS_RUNTIME_CSS = `
.rs-need .code, .lp-strip .code, .rc-say .code { white-space: normal; overflow-wrap: anywhere; }
.rs-st td.wide .code { white-space: normal; overflow-wrap: anywhere; }
.rd-feed td, .rd-audit td { overflow-wrap: anywhere; }
#p-lp-page td { overflow-wrap: break-word; }
#p-lp-pages .rowpill { flex-wrap: wrap; border-radius: var(--radius-md); }
#p-lp-pages .rowpill .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
#p-lp-messages form.act { display: grid; gap: var(--space-2); justify-items: start; margin-bottom: var(--space-2); }
#p-lp-messages form.act .textarea { justify-self: stretch; }
#p-lp-messages .field__hint { display: block; margin-bottom: var(--space-4); }
#p-lp-messages .c2-list { gap: var(--space-3); }
#p-lp-messages .c2-list > li > div { display: grid; gap: var(--space-1); min-width: 0; }
#p-lp-messages .c2-list > li > div > form.act { margin: var(--space-1) 0 0; }
@media (max-width: ${RESIDENT_PAGE_LAYOUT.stackMax}px) {
#p-lp-page .tbl--stack thead{display: none;}
#p-lp-page .tbl--stack,#p-lp-page .tbl--stack tbody{display: block;}
#p-lp-page .tbl--stack tr{display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; padding: 12px var(--space-4); border-bottom: 1px solid var(--line);}
#p-lp-page .tbl--stack td{display: block; padding: 0 !important; border: 0;}
#p-lp-page .tbl--stack td[data-l]::before{content: attr(data-l) " "; color: var(--ink-faint); font-size: 11px; font-weight: 650;}
#p-lp-page .tbl--stack .num{text-align: left;}
#p-lp-page .tbl--stack .wide{grid-column: 1 / -1;}
#p-lp-page .tbl--stack .hide-phone{display: none;}
#p-lp-page .tbl--stack tr.row--failed{background: var(--failed-tint);}
#p-lp-page .tbl--stack tr.row--attention{background: var(--attention-tint);}
#p-lp-page .tbl--stack tr.row--failed td,#p-lp-page .tbl--stack tr.row--attention td,#p-lp-page .tbl--stack tbody tr:hover td{background: transparent;}
#p-lp-page .tbl--stack td { grid-column: 1 / -1; }
}
@media (max-width: 760px) {
  .rd-feed .tbl--stack td, .rd-audit .tbl--stack td { grid-column: 1 / -1; }
}
`;

/**
 * Issue #1168: Overview's Residents card (OverviewResidents, and OverviewScreen, OverviewAllClear and OverviewPhone that
 * draw it), copied intact from design/tools/gen_overview.py's `RESIDENTS_CSS`: the chips' grid, one chip per row on a
 * phone, each chip a link that wraps a long name or sentence, and the sentence with its tone's glyph as the residents'
 * pages draw it, since the overview serves none of their rules.
 */
export const OVERVIEW_RESIDENTS_CSS = `
.ov-rs { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
.ov-r { display: grid; min-width: 0; }
.ov-r__a { display: grid; align-content: start; gap: 4px; min-width: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); color: var(--ink); text-decoration: none; }
.ov-r__a:hover { background: var(--surface-3); }
.ov-r__top { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
.ov-r__top .code, .ov-r__line .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.ov-r__st { font-size: 12px; color: var(--ink-muted); }
.ov-r__q { margin-left: auto; padding: 1px 8px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.ov-r__line { min-width: 0; }
.ov-r__host { font-family: var(--font-mono); font-size: 12px; color: var(--ink-muted); overflow-wrap: anywhere; }
.ov-rs + .card__sub { margin-top: var(--space-3); }
.lp-line { display: inline-flex; align-items: flex-start; gap: 8px; min-width: 0; font-size: 13px; line-height: 19px; color: var(--ink); }
.lp-line > span { min-width: 0; overflow-wrap: anywhere; }
.lp-line .ic { flex: none; margin-top: 2px; color: var(--ink-muted); }
.lp-line.tone-attention .ic { color: var(--attention-ink); }
.lp-line.tone-ok .ic { color: var(--ok-ink); }
.lp-line.tone-failed .ic { color: var(--failed-ink); }
.lp-line.tone-refused .ic { color: var(--refused-ink); }
.lp-line.tone-running .ic { color: var(--running-ink); }
@media (max-width: 760px) { .ov-rs { grid-template-columns: minmax(0, 1fr); } }
`;

/** The Residents tab's rules, as `page-css.mjs` serves them. */
export const RESIDENTS_CSS = `${RESIDENTS_DESIGN_CSS}${RESIDENTS_RUNTIME_CSS}`;

/** A resident's page's rules: the page cards' own, then the adaptations. */
export const RESIDENT_CSS = `${RESIDENT_DETAIL_DESIGN_CSS}${RESIDENTS_RUNTIME_CSS}`;
