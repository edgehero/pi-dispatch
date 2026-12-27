/**
 * The rules of the parts of a project (issue #1668): the WorkProgress card's own, which bundle.css has none of. `PROGRESS_CSS` is what the four
 * pages share (`progress-parts.mjs`), `PROGRESS_PAGE_CSS` what the Progress tab alone draws.
 */
export const PROGRESS_CSS = `
.pg-rs { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.pg-r { display: grid; grid-template-columns: 96px minmax(0, 1fr) 124px; gap: 12px; align-items: center; min-width: 0; }
.pg-rs--sm .pg-r, .pg-r--sm { grid-template-columns: 84px minmax(0, 1fr) 104px; gap: 10px; }
.pg-n { min-width: 0; overflow-wrap: anywhere; font-size: 14px; line-height: 20px; font-weight: 600; color: var(--ink); text-decoration: none; }
.pg-b { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 3px; min-width: 0; }
.pg-s { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-width: 0; height: 28px; overflow: hidden; border-radius: 8px; font-size: 12px; line-height: 16px; font-style: normal; white-space: nowrap; color: var(--tone-ink); }
.pg-s--2, .pg-s--3 { background: var(--tone-tint); }
.pg-s b { overflow: hidden; font-weight: 650; }
.pg-s--0 { background: var(--surface-2); }
.pg-s--q { color: var(--ink-muted); }
.pg-s--u { box-shadow: inset 0 0 0 1px var(--line); border-radius: 0; opacity: .7; }
.pg-s--1 { box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.pg-s--4 { background: var(--tone); color: var(--on-tone); }
.pg-s--x { background: var(--tone); color: var(--on-tone); }
.pg-w1 { grid-column: span 1; } .pg-w2 { grid-column: span 2; } .pg-w3 { grid-column: span 3; } .pg-w4 { grid-column: span 4; } .pg-w5 { grid-column: span 5; }
.pg-w6 { grid-column: span 6; } .pg-w7 { grid-column: span 7; } .pg-w8 { grid-column: span 8; } .pg-w9 { grid-column: span 9; } .pg-w10 { grid-column: span 10; }
.pg-b--y { grid-template-columns: repeat(52, minmax(0, 1fr)); gap: 1px; }
.pg-b--y .pg-s { border-radius: 4px; } .pg-b--y .pg-w1 .ic, .pg-b--y .pg-w2 .ic { display: none; }
.pg-w11 { grid-column: span 11; } .pg-w12 { grid-column: span 12; } .pg-w13 { grid-column: span 13; } .pg-w14 { grid-column: span 14; } .pg-w15 { grid-column: span 15; } .pg-w16 { grid-column: span 16; } .pg-w17 { grid-column: span 17; } .pg-w18 { grid-column: span 18; } .pg-w19 { grid-column: span 19; } .pg-w20 { grid-column: span 20; } .pg-w21 { grid-column: span 21; } .pg-w22 { grid-column: span 22; } .pg-w23 { grid-column: span 23; } .pg-w24 { grid-column: span 24; } .pg-w25 { grid-column: span 25; } .pg-w26 { grid-column: span 26; } .pg-w27 { grid-column: span 27; } .pg-w28 { grid-column: span 28; } .pg-w29 { grid-column: span 29; } .pg-w30 { grid-column: span 30; } .pg-w31 { grid-column: span 31; } .pg-w32 { grid-column: span 32; } .pg-w33 { grid-column: span 33; } .pg-w34 { grid-column: span 34; } .pg-w35 { grid-column: span 35; } .pg-w36 { grid-column: span 36; } .pg-w37 { grid-column: span 37; } .pg-w38 { grid-column: span 38; } .pg-w39 { grid-column: span 39; } .pg-w40 { grid-column: span 40; } .pg-w41 { grid-column: span 41; } .pg-w42 { grid-column: span 42; } .pg-w43 { grid-column: span 43; } .pg-w44 { grid-column: span 44; } .pg-w45 { grid-column: span 45; } .pg-w46 { grid-column: span 46; } .pg-w47 { grid-column: span 47; } .pg-w48 { grid-column: span 48; } .pg-w49 { grid-column: span 49; } .pg-w50 { grid-column: span 50; } .pg-w51 { grid-column: span 51; } .pg-w52 { grid-column: span 52; }
.pg-now { display: flex; align-items: flex-start; gap: 6px; color: var(--tone-ink, var(--ink-muted)); font-size: 13px; line-height: 17px; }
.pg-now .ic { flex: none; margin-top: 1px; }
.pg-now span { display: grid; }
.pg-now small, .pg-pc small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.pg-r--h { margin-bottom: 6px; }
.pg-r--h .pg-n, .pg-r--h .pg-now { color: var(--ink-faint); font-size: 12px; font-weight: 500; }
.pg-wk { display: grid; justify-content: center; padding: 4px 0; border-radius: var(--radius-pill); font-size: 12px; line-height: 16px; color: var(--ink-muted); text-decoration: none; white-space: nowrap; }
.pg-wk--off { visibility: hidden; }
.pg-wk--on { background: var(--primary); color: var(--on-primary); font-weight: 650; }
.pg-k { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 12px 0 0; font-size: 13px; line-height: 20px; color: var(--ink-muted); }
.pg-k span { display: inline-flex; align-items: center; gap: 6px; }
.pg-k .pg-s, .pg-ms .pg-s { width: 20px; height: 20px; border-radius: 6px; }
.pg-ms { display: inline-flex; flex-wrap: wrap; gap: 3px; }
.pg-pc { display: grid; gap: 6px; font-size: 13.5px; line-height: 19px; }
.pg-pc > span:last-child { display: grid; }
.pg-f { display: grid; gap: 6px; margin: 0; min-width: 0; }
.pg-f figcaption { font-size: 12px; line-height: 16px; color: var(--ink-muted); }
.pg-pic { display: block; width: 100%; height: auto; aspect-ratio: 8 / 5; overflow: visible; }
img.pg-pic { object-fit: cover; object-position: top; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface-2); }
.pg-i0 { fill: var(--surface); stroke: var(--line); }
.pg-top { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 18px; align-items: center; margin-bottom: 16px; }
.pg-top p { margin: 0; }
.pg-say { overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
.pg-hs { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; }
.pg-hs li { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 10px; align-items: start; }
.pg-hs li > :first-child { justify-self: start; }
@media (max-width: 760px) {
  .pg-r, .pg-rs--sm .pg-r, .pg-r--sm { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; }
  .pg-b { grid-column: 1 / -1; grid-row: 2; }
  .pg-rs { gap: 14px; }
  .pg-now span { display: flex; gap: 6px; }
  .pg-w1 b, .pg-w2 b, .pg-w3 b { display: none; }
  .pg-b--y .pg-s b, .pg-b--y .pg-w3 .ic { display: none; }
  .pg-wk--on { min-width: max-content; padding: 4px 8px; justify-self: center; }
  .pg-r--h:not(.pg-r--sm) .pg-wk--odd { visibility: hidden; }
  .pg-r--h .pg-n, .pg-r--h .pg-now { display: none; }
  .pg-top { grid-template-columns: minmax(0, 1fr); }
}
`;
export const PROGRESS_PAGE_CSS = `
.pg-h { margin-top: 0; }
.pgp { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.pgb { align-items: end; margin-top: 10px; }
.pgb .pg-n { display: grid; align-self: center; }
.pgb .pg-n small { color: var(--ink-muted); font-size: 12px; font-weight: 500; }
.pgb .pg-now { align-self: center; color: var(--ink); }
.pgb__c { display: block; width: 100%; border-radius: 8px; }
.pgb__c--on { background: var(--surface-2); }
.pgb__c text { font-size: 12px; fill: var(--ink-muted); font-variant-numeric: tabular-nums; }
.pgb__new { fill: var(--ok); } .pgb__repair { fill: var(--ok-tint); stroke: var(--ok); } .pgb__upkeep { fill: var(--idle); } .pgb__own { fill: var(--attention); } .pgb__ask { fill: var(--ink-muted); }
.pgk { width: 14px; height: 14px; border-radius: 4px; }
.pgk--new { background: var(--ok); } .pgk--repair { background: var(--ok-tint); box-shadow: inset 0 0 0 1px var(--ok); } .pgk--upkeep { background: var(--idle); } .pgk--own { background: var(--attention); }
.pgb__none { fill: var(--surface); stroke: var(--line-strong); stroke-dasharray: 3 3; }
.pgk--none { box-shadow: inset 0 0 0 1px var(--line-strong); }
.pg-lb { display: grid; gap: 6px; margin: 0 0 12px; padding: 0; list-style: none; }
.pg-lb li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.pg-new { min-width: 0; margin: 0; padding: 14px 0 0; border: 0; border-top: 1px solid var(--line); }
.pg-new__f { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 12px 16px; margin-top: 10px; }
.pg-new__f > * { min-width: 0; }
#p-wpg-parts td { white-space: normal; }
#p-wpg-parts td small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.pgw { display: grid; grid-template-columns: minmax(0, 340px) minmax(0, 1fr); gap: 24px; align-items: start; }
.pgw .pg-say { margin: 0 0 12px; }
@media (max-width: 760px) { .pgp { grid-template-columns: repeat(2, minmax(0, 1fr)); } .pgp .pg-f:nth-child(1) { display: none; } .pgw { grid-template-columns: minmax(0, 1fr); } .pg-new__f { grid-template-columns: minmax(0, 1fr); } }
`;
