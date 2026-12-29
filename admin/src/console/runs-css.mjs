/**
 * Runs, a run, a run at work, Outcomes, Zero touch, Kept pages, a kept page and Sandboxes, drawn calm (issue #1713): the WorkRunsCalm,
 * WorkRunCalm, WorkRunLiveCalm, WorkOutcomesCalm, WorkZeroTouchCalm, WorkKeptPagesCalm, WorkKeptPageCalm and WorkSandboxesCalm cards' own rules,
 * which bundle.css has none of. The last part is the console's: a card draws one sample, and here a part of a bar is as wide as its share.
 */
export const RUNS_CSS = `
.way li > a::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.way li > a > span { flex: 1; min-width: 0; }
.pn-gone .pg-i0 { fill: none; stroke-dasharray: 4 4; }
.way { display: grid; margin: 0; padding: 0; list-style: none; }
.way li { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; align-items: center; }
.way li + li:not(:last-child) { border-top: 1px solid var(--line); }
.way a { display: flex; align-items: center; gap: 12px; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; }
.way a span { display: grid; }
.way small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.way li > svg { display: block; width: 100%; overflow: visible; }
.way text { font-size: 12px; fill: var(--ink-muted); }
.way .way-t { font-weight: 700; fill: var(--ink); }
.way .way-l + li { border-top: 0; }
.way-b { fill: var(--running); }
.flt--in { margin-bottom: 8px; }
.flt--in .chip:not(.chip--on) { background: var(--surface-2); }
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; }
.flt .chip:not(.chip--on) { background: var(--surface); }
.tp-d.tp-d { font-size: 7px; }
.tp-d--on.tp-d--on { fill: var(--ink); font-weight: 700; }
.ba { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.ba > figure { margin: 0; }
.way--run li { grid-template-columns: 330px minmax(0, 1fr) 36px; padding: 8px 0; }
.way--run li + li:not(#x) { border-top: 1px solid var(--line); }
.way--run .mn { text-align: right; font-size: 13px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
.ices { display: grid; gap: 5px; margin: 4px 0 0; padding: 0; list-style: none; }
.ices li { display: grid; grid-template-columns: 148px minmax(0, 1fr); gap: 14px; align-items: center; }
.ices li > small { color: var(--ink-muted); font-size: 13.5px; line-height: 18px; }
.ices li > div { display: flex; gap: 3px; height: 46px; }
.ice { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 0 14px; border-radius: 10px; overflow: hidden; color: var(--ink); font-size: 14px; line-height: 18px; text-decoration: none; white-space: nowrap; }
.ice b { font-size: 20px; }
.ice span { overflow: hidden; text-overflow: ellipsis; }
.ice:hover span { text-decoration: underline; text-underline-offset: 3px; }
.ice--all { flex: 31 0 0; background: var(--surface-3); }
.ice--merged { flex: 24 0 6px; background: var(--ok); color: var(--on-ok); }
.ice--open { flex: 4 0 0; background: var(--running-tint); color: var(--running-ink); }
.ice--closed { flex: 3 0 0; background: color-mix(in srgb, var(--ink) 20%, var(--surface)); color: var(--ink); }
.ice--stable { flex: 18 0 0; background: color-mix(in srgb, var(--ok) 34%, var(--surface)); }
.ice--watched { flex: 5 0 0; background: var(--ok-tint); color: var(--ok-ink); }
.ice--reverted { flex: 1 0 0; justify-content: center; padding: 0; background: var(--failed); color: var(--on-failed, var(--surface)); }
.ice--reverted span, .ice--closed span { display: none; }
.ice--none { flex: 7 0 3px; }
.ice-k { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 12px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.ice-k span { display: inline-flex; align-items: center; gap: 6px; }
.ice-k i { flex: none; width: 12px; height: 12px; border-radius: 3px; }
#p-woc-held .ice-k { padding-left: 162px; }
.oc-f.oc-f { margin: 20px 0 0; padding-top: 16px; border-top: 1px solid var(--line); gap: 8px 26px; }
.spk { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.spk a { display: grid; grid-template-columns: 116px minmax(0, 1fr) 112px; gap: 14px; align-items: center; padding: 6px 0; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.spk li + li { border-top: 1px solid var(--line); }
.spk svg { display: block; overflow: visible; }
.spk line { stroke: var(--running); stroke-width: 2.5; stroke-linecap: round; }
.spk circle { fill: var(--running); stroke: var(--surface); stroke-width: 2; }
.spk__t { font-weight: 600; }
.spk__v b { display: block; font-size: 19px; line-height: 24px; }
.spk__v small { color: var(--ink-muted); font-size: 12.5px; line-height: 16px; }
.fr { display: grid; gap: 9px; margin: 0; padding: 0; list-style: none; }
.fr li { display: grid; grid-template-columns: 56px minmax(0, 1fr) 52px; gap: 12px; align-items: center; font-size: 13.5px; line-height: 20px; }
.fr small { color: var(--ink-muted); font-size: 13px; }
.fr b { text-align: right; }
.fr svg { display: block; }
.fr text { fill: var(--ink); font-size: 12px; font-weight: 700; }
.fr .fr-t--p { fill: var(--on-ok); }
.fr--p { fill: var(--ok); background: var(--ok); }
.fr--u { fill: color-mix(in srgb, var(--ink) 20%, var(--surface)); background: color-mix(in srgb, var(--ink) 20%, var(--surface)); }
.fr--o { fill: var(--attention); background: var(--attention); }
.fr .fr-t--o { fill: var(--on-attention, var(--ink)); }
.fr--n { fill: none; stroke: var(--ink-faint); stroke-dasharray: 3 3; }
i.fr--n { box-shadow: inset 0 0 0 1.5px var(--ink-faint); }
.oc { display: grid; margin: 8px 0 0; padding: 0; list-style: none; }
.oc li + li { border-top: 1px solid var(--line); }
.oc a, .oc-h { position: relative; display: grid; grid-template-columns: 84px minmax(0, 1fr) 64px 130px 80px 84px; gap: 18px; align-items: center; padding: 8px 22px 8px 0; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.oc-h.oc-h { padding-block: 4px; border: 0; color: var(--ink-muted); font-size: 12.5px; }
.oc li:nth-child(2) { border-top: 0; }
.oc a > :nth-child(n + 3), .oc-h > :nth-child(n + 3) { text-align: right; }
.oc small { margin-left: 8px; color: var(--ink-muted); font-size: 12.5px; }
.oc-b { display: block; }
.oc a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.oc--merged { fill: var(--ok); }
.oc--open { fill: color-mix(in srgb, var(--running) 45%, var(--surface)); }
.oc--closed { fill: color-mix(in srgb, var(--ink) 20%, var(--surface)); }
.mg-b { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
.mg-b .textarea { width: 100%; height: 42px; min-height: 0; }
#p-wrsc-gets .sets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 36px; }
#p-wrsc-gets .sets li:nth-child(2) { border-top: 0; }
.bc { display: flex; gap: 6px; }
.bc a { display: grid; grid-template-columns: auto 1fr; gap: 8px 7px; align-items: baseline; min-width: 92px; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; }
.bc svg { grid-column: 1 / -1; display: block; }
.bc b { font-size: 20px; line-height: 24px; }
.bc span { color: var(--ink-muted); }
.bc--ok { flex: 24; }
.bc--you { flex: 3; }
.bc--bad { flex: 3; }
.bc--no { flex: 3; }
.bc--run { flex: 3; }
.bc--ok rect { fill: var(--ok); }
.bc--you rect { fill: var(--parked); }
.bc--bad rect { fill: var(--failed); }
.bc--run rect { fill: var(--running); }
.bc--no rect { fill: color-mix(in srgb, var(--ink) 22%, var(--surface)); }
.rn-p { margin: 12px 0 0; color: var(--ink-muted); font-size: 14px; }
.wf-card__h .rn-p { margin: 0; }
.rn-p b { color: var(--ink); }
.rn-f { margin-bottom: 8px; }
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
.bz { display: grid; margin: 0; padding: 0; list-style: none; }
.bz li + li { border-top: 1px solid var(--line); }
.bz a:not(.btn) { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) 40px; gap: 16px; align-items: center; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.bz small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.bz b { text-align: right; }
.bz svg { display: block; }
.bz-t { fill: var(--surface-3); }
.bz-f { fill: var(--running); }
.bz-f--bad { fill: var(--failed); }
.bz-f--ok { fill: var(--ok); }
.bz-f--you { fill: var(--parked); }
.bz--s li + li { border-top: 0; }
.bz--s a:not(.btn) { grid-template-columns: 170px minmax(0, 1fr) 44px; padding: 6px 0; }
.bz--s .bz-n { display: flex; align-items: center; gap: 10px; }
.bz--s small { white-space: nowrap; }
.lvd { display: grid; margin: 0; padding: 0 0 8px; border-radius: 14px; background: var(--surface-2); font: 12.5px/22px var(--font-mono); overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
.lvd span { padding: 1px 14px; }
.lvd-h.lvd-h { padding: 8px 14px; color: var(--ink-muted); }
.lvd-m { background: var(--failed-tint); }
.lvd-p { background: var(--ok-tint); }
#p-wrlc-live .mg-b { margin-top: 6px; }
.kn-w { margin: 0 0 10px; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.kn-b { margin: 0 0 12px; padding: 14px 18px; border-radius: 14px; background: var(--surface-2); font-size: 15.5px; line-height: 23px; font-weight: 600; }
.fx { display: inline-flex; align-items: center; gap: 6px; }
.fx i { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 10px; background: var(--surface-3); color: var(--ink); font-style: normal; font-weight: 700; font-size: 14px; }
.fx .fx--ok { background: var(--ok); color: var(--surface); }
.fx .fx--no { background: var(--attention-tint); color: var(--attention-ink); }
.spk.spk--1 a { grid-template-columns: 96px minmax(0, 1fr) 104px; }
.bz--p .bz-n { display: flex; align-items: center; gap: 10px; }
#p-wrsc-gets .sets { grid-template-columns: minmax(0, 1fr); }
.kpg { margin: 0; padding: 0; list-style: none; }
.kpg { display: grid; grid-template-columns: repeat(auto-fill, minmax(196px, 1fr)); gap: 14px; margin: 16px 0; }
.kpg a { display: grid; gap: 1px; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.kpg svg { display: block; width: 100%; margin-bottom: 9px; border-radius: 14px; background: var(--surface-2); }
.kpg rect { fill: var(--line-strong); }
.kpg .th-b { fill: var(--failed-tint); stroke: var(--failed); }
.kpg b { overflow-wrap: anywhere; }
.kpg small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.up .rn-t b { display: block; font-size: 15px; line-height: 21px; }
.sets { margin: 0; padding: 0; list-style: none; }
.sets li + li { border-top: 1px solid var(--line); }
.sets a { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 20px 9px 0; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; }
.sets a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.sets a > span { flex: none; max-width: 60%; }
.sets b { font-weight: 650; text-align: right; }
.sets small { color: var(--ink-muted); font-size: 13.5px; text-align: right; }
.sets a:hover span { text-decoration: underline; text-underline-offset: 3px; }
@media (max-width: 760px) {
  .wkp .pg-f { max-width: 220px; }
  .way li { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 8px 0; }
  .way li > svg { height: 26px; }
  .way .way-l { padding: 10px 0 0; }
  .way .way-l > svg { display: none; }
  .way .way-b { transform: translateY(-9px); }
  .way .way-w { display: none; }
  .flt .seg { width: 100%; box-sizing: border-box; }
  .flt .seg button { flex: 1 1 auto; padding: 0 6px; font-size: 12.5px; }
  .way--run li { grid-template-columns: minmax(0, 1fr) 36px; }
  .way--run li > svg { grid-column: 1; }
  .ices li { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .ices li > div { height: 42px; }
  .ice { padding: 0 8px; }
  .ice--open span, .ice--watched span { display: none; }
  #p-woc-held .ice-k { padding-left: 0; }
  .spk a { grid-template-columns: 84px minmax(0, 1fr) 96px; gap: 10px; }
  .oc a { grid-template-columns: 64px minmax(0, 1fr) 24px 52px; gap: 10px; }
  .oc-h { display: none; }
  .oc a > :nth-child(n + 5) { display: none; }
  .oc a small { display: none; }
  #p-wrsc-gets .sets { grid-template-columns: minmax(0, 1fr); }
  .bc { flex-wrap: wrap; }
  .bc a { min-width: 0; flex: 1 1 28%; }
  .bc .bc--ok { flex: 1 1 100%; }
  .rn a { grid-template-columns: 26px minmax(0, 1fr) auto; }
  .rn-c { display: none; }
  .bz a:not(.btn) { grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) 34px; gap: 12px; }
  .bz--s a:not(.btn) { grid-template-columns: 150px minmax(0, 1fr) 40px; }
  .rn-f .seg { max-width: 100%; overflow-x: auto; }
  .bz--p .bz-n { flex-wrap: wrap; gap: 2px 8px; }
  .tb .bz-n { grid-column: 1 / -1; font-weight: 600; }
  .kpg { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .up .rn-t { grid-area: 1 / 2; }
  .sets a { padding-block: 6px; }
}
.rg-part { display: contents; } .rg-part > section:not(:target):not(:has(:target)):not([data-part-open]) { display: none; } .rg-part > section { scroll-margin-top: 12px; }
.pg-say { margin: 0; overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
.flt .chip:not(.chip--on) { background: var(--surface); }
.bc a, .bc div { flex: 3; } .bc div { display: grid; grid-template-columns: auto 1fr; gap: 8px 7px; align-items: baseline; min-width: 92px; font-size: 14px; line-height: 20px; }
.rn li > div { display: grid; grid-template-columns: 26px minmax(0, 1fr) 150px 84px; gap: 14px; align-items: center; padding: 11px 0; font-size: 14.5px; line-height: 20px; }
.rn-t { overflow-wrap: anywhere; } .rn .gl-m, .rn .mk { justify-self: center; } .rn-a { white-space: nowrap; }
.wr-on { margin-bottom: 8px; }
.bc .bc--w3 { flex: 3; } .bc .bc--w4 { flex: 4; } .bc .bc--w5 { flex: 5; } .bc .bc--w6 { flex: 6; } .bc .bc--w7 { flex: 7; } .bc .bc--w8 { flex: 8; } .bc .bc--w9 { flex: 9; } .bc .bc--w10 { flex: 10; } .bc .bc--w11 { flex: 11; } .bc .bc--w12 { flex: 12; } .bc .bc--w13 { flex: 13; } .bc .bc--w14 { flex: 14; } .bc .bc--w15 { flex: 15; } .bc .bc--w16 { flex: 16; } .bc .bc--w17 { flex: 17; } .bc .bc--w18 { flex: 18; } .bc .bc--w19 { flex: 19; } .bc .bc--w20 { flex: 20; } .bc .bc--w21 { flex: 21; } .bc .bc--w22 { flex: 22; } .bc .bc--w23 { flex: 23; } .bc .bc--w24 { flex: 24; }
@media (max-width: 760px) { .rn li > div { grid-template-columns: 26px minmax(0, 1fr) auto; } .bc .bc--ok { flex: 1 1 100%; } .bc a:not(.bc--ok), .bc div { flex: 1 1 28%; } }
.kpg-p { box-shadow: inset 0 0 0 1px var(--line); display: flex; align-items: center; justify-content: center; position: relative; width: 100%; aspect-ratio: 12 / 7; margin-bottom: 9px; border-radius: 14px; background: var(--surface-2); color: var(--ink-muted); overflow: hidden; }
.kpg-p img { width: 100%; height: 100%; object-fit: cover; object-position: top; }
.kpg-p iframe { position: absolute; top: 0; left: 0; width: 400%; height: 400%; border: 0; background: #fff; transform: scale(.25); transform-origin: 0 0; pointer-events: none; }
.kp-n { display: flex; align-items: center; gap: 8px; margin: 12px 0 0; color: var(--ink-muted); font-size: 14px; line-height: 20px; } .kp-n[hidden] { display: none; } .kp-n .ic { flex: none; }
.ew-f { display: grid; align-items: start; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; } .cl-b { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; } .cl--act .act { flex: none; margin: 0; } .cl small .code, .cl .code { white-space: normal; overflow-wrap: anywhere; }
.cl--act a.btn, .cl--act .act .btn { max-width: 260px; height: auto; min-height: 32px; white-space: normal; }
@media (max-width: 760px) { .ew-f { grid-template-columns: minmax(0, 1fr); } .cl-b { justify-content: flex-start; } }
.ices .ice--n1 { grid-column: span 1; } .ices .ice--n2 { grid-column: span 2; } .ices .ice--n3 { grid-column: span 3; } .ices .ice--n4 { grid-column: span 4; } .ices .ice--n5 { grid-column: span 5; } .ices .ice--n6 { grid-column: span 6; } .ices .ice--n7 { grid-column: span 7; } .ices .ice--n8 { grid-column: span 8; } .ices .ice--n9 { grid-column: span 9; } .ices .ice--n10 { grid-column: span 10; } .ices .ice--n11 { grid-column: span 11; } .ices .ice--n12 { grid-column: span 12; } .ices .ice--n13 { grid-column: span 13; } .ices .ice--n14 { grid-column: span 14; } .ices .ice--n15 { grid-column: span 15; } .ices .ice--n16 { grid-column: span 16; } .ices .ice--n17 { grid-column: span 17; } .ices .ice--n18 { grid-column: span 18; } .ices .ice--n19 { grid-column: span 19; } .ices .ice--n20 { grid-column: span 20; } .ices .ice--n21 { grid-column: span 21; } .ices .ice--n22 { grid-column: span 22; } .ices .ice--n23 { grid-column: span 23; } .ices .ice--n24 { grid-column: span 24; } .ices .ice--n25 { grid-column: span 25; } .ices .ice--n26 { grid-column: span 26; } .ices .ice--n27 { grid-column: span 27; } .ices .ice--n28 { grid-column: span 28; } .ices .ice--n29 { grid-column: span 29; } .ices .ice--n30 { grid-column: span 30; } .ices .ice--n31 { grid-column: span 31; } .ices .ice--n32 { grid-column: span 32; } .ices .ice--n33 { grid-column: span 33; } .ices .ice--n34 { grid-column: span 34; } .ices .ice--n35 { grid-column: span 35; } .ices .ice--n36 { grid-column: span 36; } .ices .ice--n37 { grid-column: span 37; } .ices .ice--n38 { grid-column: span 38; } .ices .ice--n39 { grid-column: span 39; } .ices .ice--n40 { grid-column: span 40; } .ices .ice--n41 { grid-column: span 41; } .ices .ice--n42 { grid-column: span 42; } .ices .ice--n43 { grid-column: span 43; } .ices .ice--n44 { grid-column: span 44; } .ices .ice--n45 { grid-column: span 45; } .ices .ice--n46 { grid-column: span 46; } .ices .ice--n47 { grid-column: span 47; } .ices .ice--n48 { grid-column: span 48; }
.ice--unknown { background: var(--surface-3); color: var(--ink-muted); } .ice--late { background: var(--attention-tint); color: var(--attention-ink); } i.ice--none { background: none; }
.oc-p { justify-content: space-between; margin-bottom: 14px; } .oc-p .seg { max-width: 100%; overflow-x: auto; scrollbar-width: none; } .wf-chips + .wf-card { margin-top: 14px; }
.oc-n { min-width: 0; overflow-wrap: anywhere; font-weight: 600; } .oc--w a, .oc--w .oc-h { grid-template-columns: 190px minmax(0, 1fr) 64px 130px 80px 84px; }
.oc-f a { color: inherit; text-decoration: none; } .oc-f a:hover { text-decoration: underline; text-underline-offset: 3px; }
#p-woc-table .wf-card__end, #p-woc-table .flt { min-width: 0; max-width: 100%; } #p-woc-table .seg { flex-wrap: wrap; } #p-woc-table th { white-space: normal; } #p-woc-list td:nth-child(2) { min-width: 160px; overflow-wrap: anywhere; } #p-woc-list td:nth-child(3) { min-width: 92px; }
.nt-l:not(:has(section:not(:empty))) { display: none; } .nt-l:not(:has(section:not(:empty))) + .nt-l, .nt:not(:has(> .nt-l:last-child section:not(:empty))) > .nt-l:first-child { grid-column: 1 / -1; } .nt:not(:has(section:not(:empty))) { display: none; }
@media (max-width: 760px) { .oc--w a { grid-template-columns: 120px minmax(0, 1fr) 24px 52px; } .ices li { grid-template-columns: minmax(0, 1fr); gap: 4px; } }
.ices li > div { display: grid; grid-template-columns: repeat(48, minmax(0, 1fr)); gap: 0; } .ices li > div > :not(:last-child) { margin-right: 3px; }  /* a part stands under the one it is of */
.ice--s { justify-content: center; padding: 0 2px; } .ices .ice span { display: inline; } .ices .ice.ice--s span { display: none; } .ices .ice--reverted:not(.ice--s) { padding: 0 14px; }
@media (min-width: 761px) { .nt-l .ways.ways { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) { .ices .ice:not(.ice--merged, .ice--all) span, .ices .ice--m span { display: none; } .ices .ice:not(.ice--all, .ice--merged), .ices .ice--m { justify-content: center; padding: 0 2px; } }
.ice-k .ice-w { display: none; } @media (max-width: 760px) { .ice-k .ice-w { display: inline-flex; } .oc-f.oc-f { gap: 6px 18px; } }
.way--run li { grid-template-columns: 330px minmax(0, 1fr) 60px; } .way--run li > i:empty { display: block; } .way--run a, .sp b { min-width: 0; overflow-wrap: anywhere; } .sp__s { min-width: 0; }
@media (max-width: 760px) { .way--run li { grid-template-columns: minmax(0, 1fr) 60px; } .way--run li > i { display: none; } }
.cl small, .wf-card small, .wf-sys__l { min-width: 0; overflow-wrap: anywhere; } .cl a > small, .cl li > small { flex: 0 1 auto; }
section:has(> [data-made][hidden]) { display: none; }
`;
