/**
 * Settings > Secrets, Access, Updates, Audit log and Defaults for every job, drawn calm (issue #1722): the WorkSecretsCalm,
 * WorkAccessCalm, WorkUpdatesCalm, WorkAuditLogCalm and WorkDefaultsCalm cards' own rules, which bundle.css has none of. The last part
 * is the console's: a card draws a button as a link, and here one that changes something is a form.
 */
export const SETTINGS_CALM_CSS = `
#p-dev-invite form .btn { justify-self: start; }  /* the button under one box, not as wide as the box */
.rn { margin: 0; padding: 0; list-style: none; }
.rn li + li { border-top: 1px solid var(--line); }
.rn a { display: grid; grid-template-columns: 26px minmax(0, 1fr) 150px 84px; gap: 14px; align-items: center; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.rn .ic, .rn .mk { justify-self: center; }
.rn-t { min-width: 0; }
.rn-t b { font-weight: 650; }
.rn-t small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.rn-a { color: var(--ink-muted); font-size: 13px; text-align: right; }
.sx a { grid-template-columns: 24px minmax(0, 1fr) minmax(0, 1.2fr) 110px; }
.sx-u { color: var(--ink-muted); font-size: 14px; }
.sx-bad.sx-bad { color: var(--failed); font-weight: 600; }
.mst { display: grid; align-items: start; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; margin: 6px 0 0; padding: 0; list-style: none; }
.mst li { position: relative; display: grid; align-content: start; justify-items: center; padding: 0 8px; text-align: center; }
.mst i { position: relative; z-index: 1; display: grid; place-items: center; width: 46px; height: 46px; margin-bottom: 10px; border-radius: 50%; background: var(--running-tint); color: var(--running); }
.mst li + li::before { content: ""; position: absolute; top: 22px; left: calc(-50% + 30px); width: calc(100% - 60px); border-top: 2px solid var(--line-strong); }
.mst b { font-size: 14.5px; line-height: 20px; }
.mst small { margin-top: 3px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ac, .up, .au9 { margin: 0; padding: 0; list-style: none; }
.ac li { display: grid; grid-template-columns: 34px minmax(0, 1fr) 150px 210px; gap: 14px; align-items: center; padding: 10px 0; font-size: 14.5px; line-height: 20px; }
.ac li + li, .up li + li { border-top: 1px solid var(--line); }
.ac small, .up small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ac-i { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--surface-3); font-size: 12px; font-weight: 700; }
.ac-r { color: var(--ink-muted); font-size: 14px; }
.ac-b { text-align: right; white-space: nowrap; }
.acm { width: 100%; border-collapse: collapse; font-size: 14.5px; line-height: 20px; }
.acm th { font-weight: 450; text-align: left; }
.acm thead th { padding: 0 0 8px; color: var(--ink-muted); font-size: 13px; }
.acm td, .acm thead th:not(:first-child) { width: 104px; text-align: center; }
.acm thead th:not(:first-child) { padding: 0 5px 8px; overflow-wrap: anywhere; }
.acm tbody th, .acm td { padding: 10px 0; border-top: 1px solid var(--line); }
.acm small { font-size: 13px; }
.acm i { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; }
.acm-y { background: var(--ok); color: var(--surface); }
.acm-n { box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.up li { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto 190px; gap: 16px; align-items: center; padding: 13px 0; }
.up > li > .ic, .up > li > .mk { justify-self: center; }
.up .rn-t b { display: block; font-size: 15px; line-height: 21px; }
.up-b { text-align: right; }
.up-v { display: flex; align-items: center; gap: 8px; color: var(--ink-muted); }
.up-v i { padding: 4px 11px; border-radius: 999px; background: var(--surface-2); font-size: 13.5px; line-height: 19px; font-style: normal; font-variant-numeric: tabular-nums; }
.up-v .up-to { background: var(--ok-tint); color: var(--ok-ink); font-weight: 650; }
.up-v .up-bad { background: var(--failed-tint); color: var(--failed-ink); font-weight: 650; }
.au9 { margin-top: 6px; }
.au9-f { margin: 4px 0 0 -10px; }
.au9 li { display: grid; grid-template-columns: minmax(48px, max-content) 32px minmax(0, 1fr); gap: 12px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); font-size: 14.5px; line-height: 20px; }
.au9 time { color: var(--ink-muted); font-size: 13.5px; font-variant-numeric: tabular-nums; }
.au9 b { font-weight: 650; }
.au9-bad > span:last-child { color: var(--failed-ink); }
.pg-say { overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
#p-walc-whole .pg-say { display: flex; align-items: center; gap: 10px; }
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; }
.flt--in { margin-bottom: 8px; }
.ew-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; }
@media (max-width: 760px) {
  .rn a { grid-template-columns: 26px minmax(0, 1fr) auto; }
  .sx a { grid-template-columns: 24px minmax(0, 1fr) auto; }
  .sx-u { grid-column: 2 / -1; grid-row: 2; }
  .mst b { font-size: 13.5px; }
  .mst small { font-size: 12.5px; }
  .mst li { padding: 0 4px; }
  .ac li { grid-template-columns: 34px minmax(0, 1fr) auto; }
  .ac-b { grid-column: 2 / -1; text-align: left; }
  .ac-b:empty { display: none; }
  .acm td, .acm thead th:not(:first-child) { width: 66px; font-size: 13px; }
  .up li { grid-template-columns: 24px minmax(0, 1fr); gap: 8px 14px; }
  .up li > :first-child { grid-area: 1 / 1; }
  .up .rn-t { grid-area: 1 / 2; }
  .up .up-v, .up-b { grid-column: 2; text-align: left; }
  .flt .seg { width: 100%; box-sizing: border-box; }
}
.rg-part { display: contents; }
.rg-part > section:not(:target):not(:has(:target)) { display: none; }
.rg-part > section { scroll-margin-top: 12px; }
.rn-t, .sx-u, .ac li > span, .au9 li > span, .up .rn-t { overflow-wrap: anywhere; }
.rn-a time { white-space: normal; }
.acm thead td { border-top: 0; }
.ac-b form, .up-b form { display: inline; }
.flt--in .search { background: var(--surface-2); }
.ew-top .search:focus-within, .flt--in .search:focus-within { outline: 2px solid var(--focus); outline-offset: 2px; }
.ew-top form, .flt form { min-width: 0; }
#p-wdfc-xchange form.act .wf-cols + .btn { margin-top: 12px; }
#p-walc-log .wf-say, #p-wupc-list .wf-say { display: flex; align-items: center; gap: 10px; }
#p-wdfc-pick { display: grid; gap: 18px; }
#p-walc-whole .wf-say { display: flex; align-items: center; gap: 10px; }
@media (max-width: 760px) {
  .ew-top form, .flt form, .ew-top .search, .flt .search { width: 100%; }
  .au9 li { display: flex; flex-wrap: wrap; }
  .au9 time { flex: 0 0 auto; min-width: 48px; }
  .au9 .ac-i { flex: 0 0 32px; }
  .au9 li > span:last-child { flex: 1 1 150px; min-width: 0; }
}
`;
