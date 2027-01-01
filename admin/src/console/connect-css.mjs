/**
 * Settings, its Connections and What jobs hold, drawn calm (issue #1717): the WorkSettingsCalm, WorkConnectionsCalm, WorkLoginsCalm,
 * WorkMcpSignInCalm, WorkCredentialsCalm and (issue #1756) WorkSignInAgain cards' own rules, which bundle.css has none of. The last part is the console's: parts of a bar in
 * their own measure, long names, and the parts a line opens.
 */
export const CONNECT_CSS = `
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
.kn-w { margin: 0 0 10px; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.lgc { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
.lgc > li { display: flex; flex-direction: column; padding: 18px 20px; border-radius: 18px; background: var(--surface-2); }
.lgc-h { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; }
.lgc h3 { margin: 0; font-size: 16px; line-height: 23px; }
.lgc h3 a { color: var(--ink); text-decoration: none; }
.lgc h3 a:hover { text-decoration: underline; }
.lgc h3 small { margin-left: 8px; color: var(--ink-muted); font-weight: 450; font-size: 13px; }
.lgc-s { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; }
.lgc-s--ok { color: var(--ok); }
.lgc-s--wait { color: var(--attention-ink, var(--ink)); }
.lgc-p { margin: 0 0 10px; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.lgc-q { margin: 2px 0 8px; font-size: 14px; line-height: 20px; }
.lgc-u { margin: auto 0 0; padding-top: 10px; font-size: 14px; line-height: 20px; }
.lgc-u small { margin-right: 8px; color: var(--ink-muted); font-size: 13px; }
.lgc .tk__acts { margin-top: 12px; }
.lgc-k { display: flex; align-items: center; gap: 9px; margin: 14px 0 0; color: var(--ink-muted); font-size: 13px; }
.lgc-k i { width: 2px; height: 14px; background: var(--ink); }
.lgu, .msv, .hld { margin: 0; padding: 0; list-style: none; }
.lgu a { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 34px; align-items: center; padding: 6px 0; color: var(--ink); text-decoration: none; }
.ck { display: grid; gap: 12px; margin: 14px 0 6px; padding: 0; list-style: none; }
.ck li { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; font-size: 15px; line-height: 21px; }
.ck i { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 50%; background: var(--ok); color: var(--surface); }
.ck small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ck .ck--no i { background: var(--failed); }
.ck .ck--to i { background: var(--surface-3); color: var(--ink); }
.fm-n { position: relative; display: block; padding: 7px 13px; border-radius: 12px; background: var(--surface-2); font-size: 14px; line-height: 19px; overflow-wrap: anywhere; }
.fm-n b { font-weight: 600; }
.fm-n small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 16px; }
.fm-n + .fm-n::before { content: ""; position: absolute; left: -28px; top: 50%; width: 20px; border-top: 2px solid var(--line-strong); }
.fm-n + .fm-n::after { content: ""; position: absolute; left: -15px; top: 50%; width: 7px; height: 7px; margin-top: -3.5px; border: solid var(--ink-muted); border-width: 1.8px 1.8px 0 0; transform: rotate(45deg); }
.fm-n--k { background: var(--running-tint); }
.fm-n--bad { background: var(--failed-tint); }
.fm-n--off { background: none; color: var(--ink-muted); box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.msv li + li { border-top: 1px solid var(--line); }
.msv a { display: grid; grid-template-columns: 210px minmax(0, 1fr) 250px; gap: 34px; align-items: center; padding: 11px 0; color: var(--ink); text-decoration: none; }
.msv-u { display: flex; flex-wrap: wrap; gap: 8px; }
.msv-u > small { color: var(--ink-muted); font-size: 13.5px; }
.msv-u .fm-n + .fm-n::before, .msv-u .fm-n + .fm-n::after { display: none; }
.msv-t { text-align: right; font-size: 14px; line-height: 19px; }
.msv-t b { display: block; font-weight: 600; }
.msv-t small { color: var(--ink-muted); font-size: 13px; }
.mst { display: grid; align-items: start; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; margin: 6px 0 0; padding: 0; list-style: none; }
.mst li { position: relative; display: grid; align-content: start; justify-items: center; padding: 0 8px; text-align: center; }
.mst i { position: relative; z-index: 1; display: grid; place-items: center; width: 46px; height: 46px; margin-bottom: 10px; border-radius: 50%; background: var(--running-tint); color: var(--running); }
.mst li + li::before { content: ""; position: absolute; top: 22px; left: calc(-50% + 30px); width: calc(100% - 60px); border-top: 2px solid var(--line-strong); }
.mst b { font-size: 14.5px; line-height: 20px; }
.mst small { margin-top: 3px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.hld li + li { border-top: 1px solid var(--line); }
.hld a, .hld-h { display: grid; grid-template-columns: 210px repeat(3, minmax(0, 1fr)); gap: 20px; align-items: start; padding: 14px 0; color: var(--ink); text-decoration: none; }
.hld .hld-h { padding: 0 0 8px; color: var(--ink-muted); font-size: 13px; }
.hld-h + li { border-top: 0; }
.hld-n { display: grid; justify-items: start; gap: 5px; font-size: 14.5px; line-height: 20px; }
.hld-c { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 9px; font-size: 14.5px; line-height: 20px; }
.hld-c .ic { margin-top: 3px; }
.hld-c b { font-weight: 600; }
.hld-c small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.hld-c--ok .ic { color: var(--ok); }
.hld-c--warn .ic { color: var(--attention); }
.hld-c--bad { color: var(--failed); }
.hld-c--no { color: var(--ink-muted); }
.hld-c--no b { font-weight: 450; }
.hlr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 12px 0 0; padding: 0; list-style: none; }
.hlr a { display: grid; padding: 12px 15px; border-radius: 14px; border-left: 4px solid var(--line-strong); background: var(--surface-2); color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.hlr small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.hlr--ok a { border-color: var(--ok); }
.hlr--ok span { color: var(--ok); }
.hlr--bad a { border-color: var(--failed); }
.hlr--bad span { color: var(--failed); font-weight: 600; }
@media (max-width: 760px) {
  .hlr, .lgc { grid-template-columns: minmax(0, 1fr); }
  .bc { flex-wrap: wrap; }
  .bc a { min-width: 0; flex: 1 1 28%; }
  .bc .bc--ok { flex: 1 1 100%; }
  .lgu a { gap: 30px; }
  .msv a { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .fm-n + .fm-n::before { left: -22px; width: 14px; }
  .msv-u .fm-n:first-child::before, .msv-u .fm-n:first-child::after { display: none; }
  .msv-t { text-align: left; }
  .mst b { font-size: 13.5px; }
  .mst small { font-size: 12.5px; }
  .mst li { padding: 0 4px; }
  .hld-h.hld-h { display: none; }
  .hld a { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .hld-c--no { display: none; }
  .hld-c > span::before { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
  .hld-c:nth-child(2) > span::before { content: "For the model"; }
  .hld-c:nth-child(3) > span::before { content: "For the code"; }
  .hld-c:nth-child(4) > span::before { content: "Secrets"; }
  .lgc .meterrow { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; }
  .lgc .meterrow .pbar { grid-column: 1 / -1; grid-row: 2; width: 100%; }
  .lgc .meterrow__l { display: flex; gap: 8px; align-items: baseline; }
}
${Array.from({ length: 22 }, (_, i) => `.bc .bc-w${i + 3} { flex: ${i + 3}; }`).join("\n")}
.bc--non { flex: 3; }
.bc--non rect { fill: none; stroke: var(--line-strong); stroke-width: 1.5; }
.hld a, .hlr a, .bc span { min-width: 0; overflow-wrap: anywhere; }
.hld-c .sr { position: absolute; }
.cl--act .lgn-in { min-width: 0; }
.cl--act li:has([data-host-login-live]:not([hidden])) { flex-wrap: wrap; }
.cl--act .lgn-in:has([data-host-login-live]:not([hidden])) { flex: 1 0 100%; }
.cl--act [data-host-login-live]:not([hidden]) { display: grid; gap: 10px; justify-items: start; margin: 12px 0; overflow-wrap: anywhere; }
.cl--act [data-host-login-live] p { margin: 0; }
.cl--act .lgn-in__ask { display: grid; gap: 8px; justify-items: start; width: 100%; }
.cl--act .lgn-in__ask .input { width: 100%; }
#p-wlgc-agent .cl--act li { flex-wrap: nowrap; gap: 14px; padding-bottom: 0; }  /* one short button, which stands beside its line on a page of one column too */
#p-wlgc-agent .cl--act a:first-child { flex: 1; padding-bottom: 11px; }
#p-wlgc-agent .cl--act li > :is(.act, a.btn) { margin-left: 0; }
@media (max-width: 420px) {
  #p-wlgc-agent .cl--act li { flex-wrap: wrap; gap: 0; padding-bottom: 12px; }
  #p-wlgc-agent .cl--act a:first-child { flex: 1 0 100%; padding-bottom: 8px; }
  #p-wlgc-agent .cl--act li > :is(.act, a.btn) { margin-left: 30px; }
}
#p-wlgc-next .act, #p-wlgc-groups .act { min-width: 0; max-width: 100%; }
#p-wlgc-next .act > .btn, #p-wlgc-groups .act > .btn { max-width: 100%; height: auto; min-height: 30px; padding-block: 5px; white-space: normal; overflow-wrap: anywhere; text-align: left; }
.lgc > li, .lgc h3, .lgc-p, .lgc-u, #p-wlgc-shows td { min-width: 0; overflow-wrap: anywhere; }
.lgc .lgn-in, .lgc .act { min-width: 0; max-width: 100%; }
.lgu a > .fm-n { min-width: 0; }
#p-wlgc-shows .code, .lgc .code { white-space: normal; overflow-wrap: anywhere; }
.setr a:has(> .wf-sw) { display: inline-flex; border-radius: 999px; }
.msv a, .msv-u, .msv-t { min-width: 0; overflow-wrap: anywhere; }
.sbs { margin: 0 0 14px; padding: 0; list-style: none; }
.sbs li + li { border-top: 1px solid var(--line); }
.sbs a { display: grid; grid-template-columns: 210px minmax(0, 1fr) 130px; gap: 24px; align-items: center; padding: 12px 0; color: var(--ink); text-decoration: none; font-size: 15px; line-height: 20px; }
.sbs a:hover b { text-decoration: underline; text-underline-offset: 3px; }
.sbs small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.sb-n { min-width: 0; overflow-wrap: anywhere; }
.sb-b { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
.sb-b > small { grid-column: 1 / -1; }
.sbs svg { display: block; width: 100%; margin-top: 3px; }
.sb-t { min-width: max-content; text-align: right; font-size: 13.5px; }
.sb-t small { width: 0; min-width: 100%; }
.sb-t--wait { font-weight: 600; }
@media (max-width: 760px) {
  .sbs a { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; }
  .sb-b { grid-column: 1 / -1; grid-row: 2; }
}
.cl .stv--ok { color: var(--ok-ink); }
.cl .stv--bad { color: var(--failed-ink); font-weight: 650; }
/* What is wrong wraps before it takes the room of the name beside it. */
.cl--say a > .stv--ok, .cl--say a > .stv--bad { max-width: 46%; text-align: right; line-height: 18px; }
.cl--say small time { white-space: normal; }  /* or the comma after it starts a line of its own */
.st-t:not([hidden]) { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; font-size: 15px; font-weight: 600; }
.cl .sf-v { max-width: 45%; overflow-wrap: anywhere; text-align: right; }
.lgc-e { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; margin: auto 0 0; padding-top: 12px; font-size: 14px; line-height: 20px; }
.lgc-e > span { display: inline-flex; align-items: center; gap: 7px; }
.lgc-e--soon > span { color: var(--attention-ink, var(--ink)); font-weight: 600; }
.lgc-e--out > span { color: var(--failed-ink); font-weight: 600; }
.lgc-e .btn { margin: 0; }
.lgc > li:has(.lgc-e) .lgc-u { margin-top: 0; }
.sia { display: grid; margin: 0; padding: 0; list-style: none; }
.sia li { display: grid; grid-template-columns: minmax(0, 250px) minmax(60px, 1fr) 130px 150px; align-items: center; gap: 0 22px; min-height: 62px; padding: 8px 0; box-sizing: border-box; border-top: 1px solid var(--line); }
.sia li:first-child { border-top: 0; }
.sia b { font-size: 15px; line-height: 21px; font-weight: 600; overflow-wrap: anywhere; }
.sia small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.sia .btn { justify-self: end; }
.sia-soft { opacity: .35; }
.mrow-more > summary { list-style: none; cursor: pointer; width: max-content; padding: 10px 0; text-decoration: underline; } .mrow-more > summary::-webkit-details-marker { display: none; }
.sia-k { display: flex; align-items: center; gap: 9px; margin: 12px 0 0; color: var(--ink-muted); font-size: 13px; }
.sia-k i { width: 22px; height: 10px; border-radius: 5px; background: var(--ok); opacity: .35; }
.sia-b { display: grid; gap: 14px; margin: 0 0 16px; padding: 12px 14px 20px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface-2); text-align: center; }
.sia-b span { overflow: hidden; padding: 7px 12px; border-radius: 999px; background: var(--surface); box-shadow: 0 0 0 2px var(--running); font: 13px/18px var(--font-mono, monospace); text-align: left; text-overflow: ellipsis; white-space: nowrap; }
.sia-b b { color: var(--ink-muted); font-size: 14px; font-weight: 500; }
[id^="p-wsia-"] .pg-say { margin: 0 0 12px; overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
[id^="p-wsia-"] .nt-s .tk__acts, [id^="p-wsia-"] .nt-s .lgn-in__live:not(:empty), [data-host-login-start] { margin: 8px 0 6px; }
[id^="p-wsia-"] .nt-s li > span { min-width: 0; overflow-wrap: anywhere; }
[id^="p-wsia-"] .ask1__t { margin: 0 0 12px; }
[id^="p-wsia-"] .lgn-in__ask { display: grid; gap: 8px; justify-items: start; } [id^="p-wsia-"] .lgn-in__ask .input { width: 100%; }
[data-host-login-start][hidden], [data-host-login-done][hidden] { display: none; }
@media (max-width: 760px) {
  .sia li { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 14px; padding: 14px 0; }
  .sia .pbar { grid-column: 1 / -1; order: 3; }
  .sia .btn { grid-column: 1 / -1; order: 4; justify-self: start; }
  .sia-d { text-align: right; }
}
.rg-part { display: contents; }
.rg-part > section:not(:target):not(:has(:target)):not([data-part-open]) { display: none; }
.rg-part > section { scroll-margin-top: 12px; }
`;
