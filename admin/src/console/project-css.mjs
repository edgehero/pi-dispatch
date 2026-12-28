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
