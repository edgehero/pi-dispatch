/**
 * System, Fleet, Jobs, Locks, Venues and Network, drawn calm (issue #1714): the WorkSystemCalm, WorkFleetCalm, WorkJobsCalm,
 * WorkLocksCalm, WorkVenuesCalm and WorkNetworkCalm cards' own rules, which bundle.css has none of. The last part is the console's:
 * a card draws a button as a link, and here one that changes something is a form.
 */
export const FLEET_CSS = `
.mslot a { position: relative; }
.mslot a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.mslot a::after { top: 20px; right: 16px; margin: 0; }
.mslot { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 4px 0 8px; padding: 0; list-style: none; }
.mslot a, .mslot__f { display: grid; gap: 3px; align-content: start; min-height: 92px; padding: 14px 16px; border-radius: 16px; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; }
.mslot small { color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.mslot span:not(.wf-ptag) { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.mslot__s--run a { background: var(--running-tint); }
.mslot__s--held a { background: var(--attention-tint); }
.mslot__s--free .mslot__f { border: 1.5px dashed var(--line-strong); }
.mslot__s--free b { color: var(--ink-muted); font-weight: 500; }
@media (max-width: 760px) {
  .mslot { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .mslot a, .mslot__f { min-height: 0; padding: 11px 14px; }
}
.mrow { margin: 0; padding: 0; list-style: none; }
.mrow a:not(.btn) { display: grid; grid-template-columns: 70px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 12px 0; color: var(--ink); font-size: 15px; text-decoration: none; }
.mrow li + li { border-top: 1px solid var(--line); }
.mrow-more > summary { list-style: none; cursor: pointer; width: max-content; padding: 10px 0; text-decoration: underline; } .mrow-more > summary::-webkit-details-marker { display: none; }
.mrow-more > .mrow { border-top: 1px solid var(--line); }
.mrow small { color: var(--ink-muted); font-size: 13.5px; }
.sq { display: flex; gap: 5px; }
.sq i { width: 30px; height: 22px; border-radius: 6px; }
.sq--run { background: var(--running); }
.sq--held { background: var(--attention); }
.sq--free { border: 1.5px dashed var(--line-strong); }
.mcl { display: grid; gap: 18px; }
.mc .wf-card__h { flex-wrap: wrap; }
.mc h2 a { color: var(--ink); text-decoration: none; }
.mc-s { color: var(--tone-ink); font-size: 14px; font-weight: 650; }
.mc-a { margin-left: auto; }
.mc-w { margin: -6px 0 10px; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.mc .mslot { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.mc .mslot a, .mc .mslot__f { min-height: 74px; padding: 11px 14px; font-size: 13.5px; line-height: 18px; }
.mc-m { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 32px; }
.mc-l { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 10px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
@media (max-width: 760px) {
  .mcl { gap: 12px; }
  .mc .mslot { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .mc-m { grid-template-columns: minmax(0, 1fr); }
}
.bz { display: grid; margin: 0; padding: 0; list-style: none; }
.bz li + li { border-top: 1px solid var(--line); }
.bz a:not(.btn) { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) 40px; gap: 16px; align-items: center; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.bz small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.bz b { text-align: right; }
.bz svg { display: block; }
.bz-t { fill: var(--surface-3); }
.bz-f { fill: var(--running); }
.bz--a li { display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 18px; align-items: center; }
.bz--a .btn { justify-self: end; }
.kn-w { margin: 0 0 10px; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.rch { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 30px; margin: 2px 0 0; padding: 0; list-style: none; }
.rch--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.rch--2 b { white-space: nowrap; }
.rch li { position: relative; }
.rch a { display: grid; align-content: start; gap: 4px; height: 100%; padding: 14px 16px; border-radius: 16px; background: var(--running-tint); color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.rch b { font-size: 26px; line-height: 30px; font-weight: 800; }
.rch small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.rch li:not(:last-child)::after { content: "+"; position: absolute; right: -21px; top: 50%; margin-top: -12px; color: var(--ink-muted); font-size: 18px; line-height: 24px; font-weight: 700; }
.rch li:nth-last-child(2)::after { content: "\\2212"; }
.rch .rch--no a { background: var(--surface-3); }
@media (max-width: 760px) {
  .bz a:not(.btn) { grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) 34px; gap: 12px; }
  .bz--a li { grid-template-columns: minmax(0, 1fr); gap: 0; padding-bottom: 10px; }
  .bz--a .btn { justify-self: start; }
  .rch { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .rch li::after { display: none; }
}
.jb { display: grid; grid-template-columns: minmax(0, 1fr) minmax(120px, auto); column-gap: 14px; margin: 0; padding: 0; list-style: none; }
.jb li { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-columns: subgrid; align-items: center; }
.jb li + li { border-top: 1px solid var(--line); }
.jb a:not(.btn) { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 110px; gap: 16px; align-items: center; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.jb-t .wf-ptag { margin-right: 8px; }
.jb-w, .jb-m { color: var(--ink-muted); font-size: 13.5px; }
.jb-m { text-align: right; overflow-wrap: anywhere; }
.jb .btn { justify-self: end; }
.jb--held { background: var(--attention-tint); border-radius: 12px; }
.jb .jb--held a:not(.btn) { padding-left: 12px; }
.jb--held .btn { margin-right: 10px; }
.mrow--b li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; }
.mrow--b a:not(.btn) { display: flex; flex-wrap: wrap; gap: 2px 14px; }
.mrow--b b { flex: 0 1 auto; min-width: 62px; }
.mrow--b a > span { flex: 0 0 66px; }
.mrow--b a > small { flex: 1 1 140px; }
.lk { margin: 0; padding: 0; list-style: none; }
.lk > li { display: grid; grid-template-columns: 180px minmax(0, 1fr) auto; gap: 20px; align-items: center; padding: 16px 0; }
.lk > li + li { border-top: 1px solid var(--line); }
.lk-n a { color: var(--ink); text-decoration: none; font-size: 16px; }
.lk small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.lk-r { display: flex; flex-wrap: wrap; gap: 22px; }
.lk-j { position: relative; min-width: 128px; padding: 10px 14px; border-radius: 14px; background: var(--surface-2); font-size: 14px; line-height: 19px; }
.lk-j + .lk-j::before { content: "\\2039"; position: absolute; left: -15px; top: 50%; margin-top: -12px; color: var(--ink-muted); font-size: 20px; line-height: 22px; }
.lk-j--run { background: var(--running-tint); }
.lk-j--you { background: var(--parked-tint); }
.lk-j--free { background: none; border: 1.5px dashed var(--line-strong); }
.lk-b { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.vn > div { display: grid; grid-template-columns: minmax(0, 1.6fr) repeat(5, minmax(0, 1fr)); gap: 12px; align-items: center; padding: 13px 0; border-top: 1px solid var(--line); }
.vn > .vn-h { border-top: 0; padding-top: 0; color: var(--ink-muted); font-size: 13px; line-height: 17px; }
.vn a { color: var(--ink); text-decoration: none; font-size: 15.5px; }
.vn small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.vn em { display: none; }
.vn i { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 50%; }
.vn-y { background: var(--ok); color: var(--surface); }
.vn-n { background: var(--surface-3); color: var(--ink-muted); }
.vn-saw { display: block; margin-top: 4px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.vn-half { background: var(--attention-tint); color: var(--attention-ink); }
@media (max-width: 760px) {
  .jb { display: block; }
  .jb li { grid-template-columns: minmax(0, 1fr); gap: 0; padding-bottom: 10px; }
  .jb a:not(.btn) { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; }
  .jb-t { grid-column: 1 / -1; }
  .jb .btn { justify-self: start; }
  .jb--held .btn { margin-left: 10px; }
  .lk > li { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .lk-r { gap: 8px; }
  .lk-j { min-width: 0; flex: 1 1 100%; }
  .lk-j + .lk-j { margin-left: 18px; }
  .lk-j + .lk-j::before { left: -14px; }
  .lk-b { justify-content: flex-start; }
  .vn > .vn-h { display: none; }
  .vn > div { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 14px; }
  .vn > div > :first-child { grid-column: 1 / -1; }
  .vn [role=cell] { display: flex; align-items: center; gap: 8px; flex-direction: row-reverse; justify-content: flex-end; font-size: 13px; }
  .vn em { display: inline; font-style: normal; color: var(--ink-muted); }
  .vn i { width: 20px; height: 20px; flex: none; }
}
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; }
.flt .chip:not(.chip--on) { background: var(--surface); }
.rg-part { display: contents; } .rg-part > section:not(:target):not(:has(:target)):not([data-part-open]) { display: none; } .rg-part > section { scroll-margin-top: 12px; }
.pg-say { margin: 0; overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
.mslot small .wf-ptag { margin-right: 6px; }
.cl--act .act { flex: none; margin: 0; }
.cl--act .act .btn { justify-content: center; min-width: 112px; }
.cl--act a.btn, .cl--act .act .btn { max-width: 260px; height: auto; min-height: 32px; padding-block: 5px; white-space: normal; overflow-wrap: anywhere; }
.cl small .code { white-space: normal; overflow-wrap: anywhere; }
#p-wsc-look a.btn > .ic { display: none; }  /* its line has the arrow */
.jb .act { justify-self: end; margin: 0; }
.mrow--b .act { margin: 0; }
.mcl, .jb, .lk, .mrow, .bz, .rch, .vn, .sets { overflow-wrap: anywhere; }
.vn small a { font-size: inherit; line-height: inherit; }
.mc .mc-w a { color: inherit; }
/* Network (issue #1875): each site on its line, its preview under it as wide as the list, and the search. */
.bz--a li[hidden] { display: none; }
.bz-act { justify-self: end; }
.bz-act .act { margin: 0; }
.bz--a li > .cslot { grid-column: 1 / -1; padding: 4px 0 16px; }
.pv.pv--in { padding: 18px 20px; border-radius: 18px; background: var(--surface-2); }
.pv--in h2.pg-say { margin: 0 0 14px; font-size: 17px; line-height: 24px; }
.pv--in .ops--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0 0 12px; }
.pv--in .ops--2 li { display: block; margin: 0; padding: 0; border: 0; }
.pv--in .ops--2 .op { height: 100%; background: var(--surface); }
.pv--in .ops--2 .op--on.op--on { box-shadow: inset 0 0 0 2px var(--ink); }
.pv--in .ops--2 .op--on .op__r { box-shadow: inset 0 0 0 5.5px var(--ink); }
.pv--in .pv-on { margin: 0 0 8px; }
.pv--in .pv-w { display: flex; gap: 8px; align-items: flex-start; color: var(--ink); }
.pv--in .pv-b { margin-top: 12px; }
.pv--in .btn { justify-self: auto; }
#p-wnc-ref .wf-card__end { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
#p-wnc-ref .wf-box[type=search] { width: 190px; }
.wnet-slot > td { padding: 4px 0 16px; }
@media (max-width: 760px) {
  .bz-act { justify-self: start; }
  .pv.pv--in { padding: 16px; }
  .pv--in .ops--2 { grid-template-columns: minmax(0, 1fr); }
  #p-wnc-ref .wf-card__end { flex: 1 1 100%; margin: 0; }
  #p-wnc-ref .wf-box[type=search] { width: 100%; }
}
@media (max-width: 988px) {
  .cl--act.cl--say .act { margin-left: 30px; }
  .cl--act.cl--say .act .btn { min-width: 0; }
  .jb .act { justify-self: start; }
  .jb .jb--held a:not(.btn) { padding-right: 12px; }
}
`;
