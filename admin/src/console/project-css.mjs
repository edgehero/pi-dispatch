/**
 * What a project's Settings and its sections have beside the design system (issues #751 and #1709): a line that opens under itself, the
 * fields a member of the council opens, and the bar that says something is not saved, in the published Pulse tokens.
 */
export const PROJECT_CSS = `
.ask1__w { flex-wrap: wrap; gap: 4px 8px; margin: 0 0 8px; }
.ask1__w > span { min-width: 0; overflow-wrap: anywhere; }
.rq-q { overflow-wrap: anywhere; }
.pg-say { margin: 10px 0 0; overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
.ask1__t { margin: 0; }
.pg-say + .ask1__t { margin-top: 4px; }
.pg-say + .tk__acts, .ask1__t + .tk__acts { margin-top: 14px; }
.ask1__t + .act { margin-top: 12px; }
.wf-card:has(> .opn) { position: relative; }
.wf-card:has(> .opn) > .wf-card__h, .wf-card:has(> .opn) > .ask1__w { padding-right: 112px; }
.opn > summary { position: absolute; top: 24px; right: 24px; list-style: none; cursor: pointer; font-size: 14px; line-height: 20px; }
.opn > summary::-webkit-details-marker { display: none; }
.opn__b { display: grid; gap: 12px; margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--line); }
.cl-o > summary { display: flex; align-items: flex-start; gap: 12px; padding: 11px 0; font-size: 14.5px; line-height: 20px; list-style: none; cursor: pointer; }
.cl-o > summary::-webkit-details-marker { display: none; }
.cl-o > summary > .ic { flex: none; margin-top: 2px; }
.cl-o > summary > span:nth-child(2) { flex: 1; min-width: 0; font-weight: 600; }
.cl-o > summary > span > small { display: block; margin-top: 2px; font-weight: 400; line-height: 18px; }
.cl-o > summary::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.cl-o[open] > summary::after { transform: rotate(135deg); }
.cl--act > li > .act, .cl--act > li > .btn { flex: none; }
.cl--act > li > .wf-fold { flex-basis: 100%; margin-bottom: 10px; }
.cl--act > li:has(> .wf-fold) { flex-wrap: wrap; }
.cl small b { color: var(--ink); }
.meterrow + .cl li:first-child { border-top: 1px solid var(--line); }
.wf-cols--even > .wf-stack > [data-panel], .wf-cols--even > .wf-stack > [data-panel] > .wf-card { height: 100%; }
.wf-cols--even:has(> .wf-stack > [data-panel]:empty) { grid-template-columns: minmax(0, 1fr); }
.wf-cols--even > .wf-stack:has(> [data-panel]:empty) { display: none; }
.cst-one { display: grid; gap: 10px; margin: 0 0 12px; padding: 14px; border-radius: 14px; background: var(--surface-2); }
.cst-q { display: block; margin-top: 6px; }
.cst-w { width: min(100%, 360px); }
.opn__b > .wf-props > div:has(.cst-w) { grid-column: 1 / -1; }
.cst-save { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 10px 14px; padding: 14px 18px; border-radius: 22px; background: var(--surface); }
.cst-save[hidden] { display: none; }
.cst-save p { flex: 1; min-width: 0; margin: 0; color: var(--ink-muted); }
@media (max-width: 988px) {
  .opn > summary { top: 20px; right: 18px; }
  .cl--act.cl--say > li > .act { margin-left: 30px; }
}
`;
