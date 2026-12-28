import { MIX_FIT } from "./pool-mix.mjs";

/**
 * A model pool drawn (issue #1683): its mix, a pool as a line of a list, its models and what each merged for each automation. The WorkPoolMix,
 * WorkPools, WorkPool and WorkPoolPick cards' own rules, with the calm page's list and its ways (#1675), which bundle.css has none of.
 */
export const POOL_CSS = `
.cl a:not(.btn)::after, .ways a::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.mr a, .pl a, .pu a { position: relative; }
.mr.mr a, .mr.mr .mr__h, .pl.pl a, .pu.pu a, .pu.pu .pu__h { padding-right: 24px; }
.mr a::after, .pl a::after, .pu a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.cl a:hover b, .cl a:hover > span, .ways a:hover b { text-decoration: underline; text-underline-offset: 3px; }
.calm, .pk-w, .cl, .ways, .mx__k, .mx1, .pk-o { overflow-wrap: anywhere; }
#p-wae-pool .btn, #p-wae-steps .btn { min-width: 0; height: auto; min-height: 38px; white-space: normal; overflow-wrap: anywhere; } #p-wae-pool .btn--sm, #p-wae-steps .btn--sm { min-height: 30px; }
.ways { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 32px; margin: 0; padding: 0; list-style: none; }
.ways li { border-top: 1px solid var(--line); }
.ways li:nth-child(-n + 3) { border-top: 0; }
.ways a { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.ways a > span:not(.mk) { flex: 1; min-width: 0; }
.ways b { font-weight: 600; }
.ways small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ways a > .ic { flex: none; margin-top: 2px; }
.ways .mk { flex: none; }
.calm { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; min-width: 0; }
.calm .wf-head { margin-bottom: 4px; }
.calm .wf-sub { font-size: 16px; line-height: 24px; }
.calm .wf-sub .wf-ptag { vertical-align: 1px; margin-right: 6px; }
.calm .wf-card { padding: 24px; }
.calm .wf-cols { align-items: stretch; }
.calm .wf-cols > .wf-stack { align-content: stretch; }
.cl--say.cl--say a { align-items: flex-start; }
.cl--say a > span small.cl-x, .cl--say a > span > small { display: block; margin-top: 2px; font-weight: 400; line-height: 18px; }
.cl { display: grid; grid-template-columns: minmax(0, 1fr); margin: 0; padding: 0; list-style: none; }
.cl li { border-top: 1px solid var(--line); }
.wf-card__h + .cl li:first-child, .pg-say + .cl li:first-child { border-top: 0; }
.cl a { display: flex; align-items: center; gap: 12px; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.cl a > span:nth-child(2) { flex: 1; min-width: 0; font-weight: 600; }
.cl small { display: inline-flex; align-items: center; gap: 10px; color: var(--ink-muted); font-size: 13px; }
.cl .mk { flex: none; }
.calm .wf-card__end { gap: 6px 16px; }
.gl-pick { display: flex; flex-wrap: wrap; gap: 8px; }
.chip--on { background: var(--primary); color: var(--on-primary); }
.cl--act.cl--say li, .cl--act.cl--say a.btn { align-items: center; }
.cl--act li { display: flex; align-items: center; gap: 14px; }
.cl--act a:first-child { flex: 1; min-width: 0; }
.cl--act a.btn { flex: none; justify-content: center; min-width: 112px; padding: 0 12px; font-size: 13px; font-weight: 650; }
.mx__k + .setl, [data-mix] + .setl { margin-top: 14px; }
.setr[data-pool-row] { flex-wrap: nowrap; }
.setr[data-pool-row] > span { flex: 1; }
.setr[data-pool-row] > span > .wf-box { width: 100%; max-width: 360px; }
.setr > span > .field__check { display: inline-flex; gap: 9px; align-items: center; }
.setr > span > .field__check + small { margin-left: 24px; }
.calm .act > .tk__acts, .calm .act > .setl + .tk__acts { margin-top: 14px; }
.calm .setl .setr { padding: 11px 0; }
.cl--say a > .ic { margin-top: 2px; }
.mx { display: grid; grid-template-columns: 48px minmax(0, 1fr); align-items: center; margin: 4px 0 0; }
.mx, .pl__m { container: mix / inline-size; }
.mx__l { overflow-wrap: normal; color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 600; }
.mx__b { display: block; width: 100%; overflow: visible; }
.mx__b rect { stroke: var(--surface); stroke-width: 2; }
.mx__g--plan rect { fill: var(--running); }
.mx__g--paid rect { fill: var(--ink); }
.mx__g--out rect { fill: var(--surface-2); stroke: var(--line-strong); stroke-width: 1.5; stroke-dasharray: 5 4; }
.mx__g--rest rect { fill: var(--surface-3); }
.mx__b text { font-size: 13px; font-weight: 700; }
.mx__g--plan text { fill: var(--on-running); }
.mx__g--paid text { fill: var(--surface); }
.mx__g--out text { fill: var(--ink); }
.mx__b .mx__v { font-size: 12.5px; font-weight: 600; }
.mx__b .mx__v--one { font-size: 13px; font-weight: 700; }
.mx__c.mx__c { display: none; font-size: 12px; }
.mx__n--s { display: none; }
.mx__j { display: block; width: 100%; height: 20px; }
.mx__w--plan { fill: var(--running); opacity: .22; }
.mx__w--paid { fill: var(--ink); opacity: .18; }
.mx__w--out { fill: var(--surface-3); }
.mx__k { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 12px 0 0 48px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.mx__k > span { display: inline-flex; align-items: center; gap: 7px; }
.mx__k b { color: var(--ink); }
.mx__k i { flex: none; width: 13px; height: 13px; border-radius: 4px; }
.mx__i--plan { background: var(--running); }
.mx__i--paid { background: var(--ink); }
.mx__i--out { background: var(--surface-2); outline: 1.5px dashed var(--line-strong); outline-offset: -1.5px; }
.mx1 { display: inline-grid; grid-template-columns: 150px auto; gap: 12px; align-items: center; }
.mx1 small { color: var(--ink-muted); font-size: 13px; line-height: 18px; white-space: nowrap; }
.mx-l { display: none; }
.mr ul { display: grid; margin: 0; padding: 0; list-style: none; }
.mr a, .mr__h { display: grid; align-items: center; gap: 18px; color: var(--ink); text-decoration: none; }
.mr--3 a { grid-template-columns: 20px minmax(0, 1fr) auto; }
.mr--3 ul { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 44px; }
.mr--3 .mr__d { text-align: right; }
.mx__k + .mr { margin-top: 14px; }
.mr--3 li:nth-child(2) { border-top: 0; }
.mr li + li { border-top: 1px solid var(--line); }
.mr a { padding: 10px 0; font-size: 14.5px; line-height: 20px; }
.mr small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; }
.mr__n { min-width: 0; overflow-wrap: anywhere; }
.mr--3 .mr__c { grid-template-columns: minmax(0, 1fr) 88px; }
.mr a > .ic { color: var(--ok-ink); }
.mb { display: block; width: 100%; overflow: visible; }
.mb__t { fill: var(--surface-3); }
.mb__f--ok { fill: var(--ok); }
.pl { display: grid; margin: 0; padding: 0; list-style: none; }
.pl li + li { border-top: 1px solid var(--line); }
.pl a { display: grid; grid-template-columns: 170px minmax(0, 1fr) 270px; gap: 6px 28px; align-items: start; padding: 14px 0; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; }
.pl li:first-child a { padding-top: 6px; }
.pl small { display: block; margin-top: 5px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; }
.pl small b { color: var(--ink); }
.pl__n b { font-size: 16px; }
.pl__n small { margin-top: 2px; }
.pl__u small { margin-top: 2px; }
.pu ul { margin: 0; padding: 0; list-style: none; }
.pu li + li { border-top: 1px solid var(--line); }
.pu a, .pu__h { display: grid; grid-template-columns: minmax(0, 1.5fr) repeat(4, minmax(0, 1fr)); gap: 22px; align-items: center; color: var(--ink); text-decoration: none; }
.pu--2 a, .pu--2 .pu__h { grid-template-columns: minmax(0, 1.5fr) repeat(2, minmax(0, 1fr)); }
.pu--3 a, .pu--3 .pu__h { grid-template-columns: minmax(0, 1.5fr) repeat(3, minmax(0, 1fr)); }
.pu--5 a, .pu--5 .pu__h { grid-template-columns: minmax(0, 1.5fr) repeat(5, minmax(0, 1fr)); }
.pu--6 a, .pu--6 .pu__h { grid-template-columns: minmax(0, 1.5fr) repeat(6, minmax(0, 1fr)); }
.pu a { padding: 11px 0; font-size: 14.5px; line-height: 20px; }
.pu__h { margin: 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.pu small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; }
.pu__n small { display: block; margin-top: 2px; }
.pu__c b { font-size: 14px; }
.pu__c b small { margin-left: 6px; }
.pu__few { color: var(--ink-muted); font-weight: 500; }
.pu__c .mb { margin-bottom: 1px; }
.pk-l { margin: 16px 0 6px; color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 600; }
.pk-f { display: grid; gap: 14px; max-width: 320px; margin-bottom: 14px; }
.setr > .pk-two { display: flex; flex: none; gap: 14px; align-items: center; }
.pk-lim { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center; }
.pk-lim { align-items: end; }
.pk-lim .field__check { padding-bottom: 9px; }
.pk-mx { margin: 14px 0 4px; }
.pk-o.pk-o { display: grid; grid-template-columns: auto minmax(0, 1fr) auto 90px; gap: 10px 14px; align-items: center; }
.pk-o .mx1.mx1 { grid-template-columns: minmax(0, 1fr); gap: 5px; width: 160px; }
.pk-o > span:nth-child(2) { display: grid; gap: 2px; font-size: 14px; }
.pk-n { min-width: 58px; text-align: right; white-space: nowrap; }
#p-wpls-many .gl-pick { margin-bottom: 4px; }
.pk-o .mx1, #p-wpp-named .mx1, #p-wpl-project .mx1, #p-wpls-many .mx1 { grid-template-columns: 150px 158px; font-size: 13px; }
#p-wpp-named .mx1--drawn small { white-space: normal; }
.mr--one ul { grid-template-columns: minmax(0, 1fr); }
.mr--one li:nth-child(2) { border-top: 1px solid var(--line); }
.mr--one a { padding-block: 8px; }
.pu__n .wf-ptag { margin-left: 4px; }
.pk-u { text-align: right; }
dd > span > .mx1 { display: grid; grid-template-columns: minmax(0, 150px); gap: 4px; margin: 4px 0 2px; }
dd > span > .mx1 small { white-space: normal; }
.pk-lim + .tk__acts, #p-wae-pool .wf-opts + .tk__acts, .pk-lim ~ .tk__acts, #p-wae-steps .setl + .tk__acts { margin-top: 14px; }
.cl--pool.cl--pool a { flex-wrap: wrap; gap: 6px 12px; }
.cl--pool a > .mx1 { flex: 0 0 100%; padding-left: 28px; grid-template-columns: 120px minmax(0, 1fr); font-size: 13px; }
/* 1150 px of page is a window of about 1400 px beside the sidebar, 1040 px one of about 1300 (shell-geometry.mjs). */
@media (max-width: 1150px) {
  .pl a { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; } .pl__m { grid-column: 1 / -1; grid-row: 2; } .pl__u { text-align: right; }
}
@media (max-width: 1040px) {
  .mx .mx__n, .mx .mx__v { display: none; } .mx__c.mx__c { display: block; } .mx-l { display: inline; color: var(--ink-muted); font-weight: 600; margin-right: 6px; }
}
@media (max-width: 760px) {
  .ways { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 18px; } .ways li:nth-child(3) { border-top: 1px solid var(--line); } .ways small { display: none; } .ways a { gap: 9px; padding: 7px 0; font-size: 14px; line-height: 19px; }
  .calm, .calm .wf-cols, .calm .wf-stack { gap: 12px; } .calm .wf-card { padding: 20px 18px; } .calm { gap: 14px; } .calm .wf-card { padding: 18px; } .calm > .wf-top { display: none; }
  .cl--act.cl--say li { flex-wrap: wrap; gap: 0; padding-bottom: 12px; } .cl--act.cl--say a:first-child { flex: 1 0 100%; padding-bottom: 8px; } .cl--act.cl--say a.btn { min-width: 0; margin-left: 30px; }
  .mx { grid-template-columns: 42px minmax(0, 1fr); } .mx__j { height: 14px; } .mx__k { margin: 8px 0 0; gap: 3px 14px; font-size: 12.5px; } .mx1 { grid-template-columns: 90px auto; justify-content: start; } .mx1 small { white-space: normal; } .cl--say a:has(.mx1) { flex-wrap: wrap; } .cl--say .mx1 { flex: 1 0 calc(100% - 26px); margin-left: 26px; }
  .mr a { padding: 10px 0; } .mr--5 .mr__d { grid-column: 3; grid-row: 2; } .mr__d { text-align: right; white-space: nowrap; } .mr__d b { font-size: 13px; } .mr--5 .mr__d b + small { display: none; } .mr--3 a { padding: 6px 0; } .mr--3 .mr__n small { display: none; } .mr--3 .mr__d { display: flex; gap: 8px; align-items: center; } .mr--3 a { grid-template-columns: 20px minmax(0, 1fr) fit-content(55%); gap: 10px; } .mr--3 .mr__d b { white-space: normal; } .mr--3 ul { grid-template-columns: minmax(0, 1fr); } .mr--3 li:nth-child(2) { border-top: 1px solid var(--line); } .mr--3 .mr__c--out.mr__c--out { grid-template-columns: auto; justify-content: end; } .mr--3 .mr__c--out .mb { display: none; } .mr--5 .mr__c .mb { display: none; }
  .pl a { padding: 12px 0; } .pl__u small { display: none; } .pl .mx__v--one.mx__v--one { display: none; }
  .pu__h { display: none; } .pu a { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px 10px; } .pu__n { grid-column: 1 / -1; } .pu__c .mb { display: none; } .pu__c::before { content: attr(data-l) " "; color: var(--ink-muted); font-size: 13px; font-weight: 600; } .pu__c b small { display: block; margin: 0; } .pu__c .pu__few { font-size: 13px; } .pk-o.pk-o { grid-template-columns: auto minmax(0, 1fr) auto; } .pk-o .mx1.mx1 { grid-column: 2 / -1; grid-row: 2; } .pk-o .mx1.mx1, #p-wpp-named .mx1.mx1, #p-wpl-project .mx1.mx1, #p-wpls-many .mx1.mx1 { grid-template-columns: 72px auto; } #p-wpls-many .pk-n { order: -1; } #p-wpls-many .cl a > .ic { order: -3; } #p-wpls-many .cl a > span:not(.mx1) { order: -2; flex: 1 1 0; } .pk-u { grid-column: 3; grid-row: 1; }
}
${MIX_FIT}
`;
