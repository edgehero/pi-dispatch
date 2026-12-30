/** Add a machine (issue #1762): the WorkHostAddCalm card's own rules (`design/tools/gen_work47.py` CSS47), which bundle.css has none of. */
export const HOST_JOIN_CSS = `
.wlc-s { margin: 8px 0 0; color: var(--ink-muted); font-size: 15.5px; line-height: 23px; }
.wlc-t { margin: 0 0 14px; padding: 16px 18px; border-radius: 16px; background: var(--surface-2); color: var(--ink); font: 14px/23px var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.jn { padding: 34px 36px; max-width: 820px; }
.jn h2 { margin: 0; font-size: 24px; line-height: 31px; font-weight: 800; }
.jn-t { margin: 22px 0 18px; font-size: 15px; line-height: 25px; }
.jn-w { display: flex; gap: 12px; align-items: flex-start; margin: 28px 0 0; padding-top: 22px; border-top: 1px solid var(--line); font-size: 15px; line-height: 21px; }
.jn-w small { display: block; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.jn-c { white-space: nowrap; }
.calm > [data-panel] > .wf-card { max-width: 820px; }
.jn-n > div { min-width: 0; }
.jn-n h3 { overflow-wrap: anywhere; }
.jn .jn-l.wf-fold { margin: 0; border-top: 1px solid var(--line); border-radius: 0; background: none; }
.jn .wlc-s + .jn-l.wf-fold { margin-top: 18px; }
.jn .jn-l + .jn-w { margin-top: 0; }
.jn .jn-l > summary { padding: 11px 0; }
.jn .jn-l[open] { padding-bottom: 16px; }
.jn .jn-l .jn-t { margin: 2px 0 0; }
.jn .jn-l .tk__acts { margin-top: 12px; }
#p-whac-then .cl a.btn { gap: 8px; }
.jn .tk__acts { margin-top: 18px; }
.jn-ok { display: flex; align-items: center; gap: 6px; color: var(--ok-ink, var(--ink)); font-weight: 600; }
@media (max-width: 988px) { #p-whac-then .cl--act.cl--say li > form, #p-whac-then .cl--act.cl--say li > .jn-ok { margin-left: 30px; } }
@media (max-width: 760px) { .jn { padding: 24px 20px; } }
`;
