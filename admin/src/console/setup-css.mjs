/**
 * Setting pi-dispatch up (issue #1762): the WorkSetupCalm and WorkFirstRunCalm cards' own rules (`design/tools/gen_work47.py` CSS47), which
 * bundle.css has none of, then the console's own for what a question opens. Its pages have no menu and no search.
 */
export const SETUP_CSS = `
.wlc { min-height: 100vh; background: var(--canvas); }
.wlc-top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 22px 32px; font-size: 14px; }
.wlc-top .wf-brand { margin: 0; padding: 0; }
.wlc-c { width: min(640px, calc(100% - 32px)); margin: 0 auto; padding: 48px 0 64px; display: grid; gap: 22px; }
.wlc-p { padding: 34px 36px; }
.wlc-p h1 { margin: 0; font-size: 28px; line-height: 35px; font-weight: 800; letter-spacing: -.01em; }
.wlc-s { margin: 8px 0 0; color: var(--ink-muted); font-size: 15.5px; line-height: 23px; }
.wlc-p .tk__acts { margin-top: 24px; }
.wlc-k { margin: 18px 0 0; font-size: 14.5px; }
.wlc-l { margin: 22px 0 0; padding: 0; list-style: none; }
.wlc-l li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; min-height: 44px; padding: 14px 0; border-top: 1px solid var(--line); }
.wlc-l li:first-child { border-top: 0; }
.wlc-l li > span:first-child { flex: 1 1 150px; }
.wlc-l b { display: block; font-size: 17px; line-height: 23px; font-weight: 650; }
.wlc-l small { display: block; color: var(--ink-muted); font-size: 14px; line-height: 19px; }
.wlc-l .wlc-in { display: flex; align-items: center; gap: 6px; color: var(--ok-ink, var(--ink)); font-weight: 600; }
.wlc-g { display: flex; align-items: center; justify-content: center; gap: 12px; margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.wlc-b0 { fill: var(--surface-3); }
.wlc-b1 { fill: var(--ink-muted); }
.wlc-way { display: flex; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wlc-way li { box-sizing: border-box; width: 8px; height: 8px; border-radius: 4px; border: 1.5px solid var(--ink-muted); }
.wlc-way .wlc-was { background: var(--ink-muted); }
.wlc-way .wlc-on { width: 24px; border: 0; background: var(--running); }
.wlc-m { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; }
.wlc-m li { display: flex; gap: 12px; align-items: flex-start; max-width: 88%; }
.wlc-m p { margin: 3px 0 0; color: var(--ink-muted); font-size: 15px; line-height: 22px; }
.wlc-m .wlc-you { justify-self: end; }
.wlc-m .wlc-you p { margin: 0; padding: 8px 15px; border-radius: 16px; background: var(--surface); color: var(--ink); }
.wlc-m .brandpill__m { flex: none; }
.wlc-b { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; }
.wlc-w { display: flex; gap: 10px; margin-top: 22px; }
.wlc-w input { flex: 1; min-width: 0; padding: 11px 16px; border: 1.5px solid var(--ink-faint); border-radius: 14px; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 15px; }
.wlc-w .btn { flex: none; }
.wlc-c2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 20px; }
.wlc-o { position: relative; display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 10px 14px; border-radius: 14px; background: var(--surface-2); font-size: 14.5px; line-height: 20px; cursor: pointer; }
.wlc-o input { position: absolute; inset: 0; opacity: 0; margin: 0; width: 100%; height: 100%; cursor: pointer; }
.wlc-o:focus-within { outline: 2px solid var(--focus, var(--running)); outline-offset: 2px; }
.wlc-t { margin: 0 0 14px; padding: 16px 18px; border-radius: 16px; background: var(--surface-2); color: var(--ink); font: 14px/23px var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
/* The card draws a pick that is on with a class; here the box itself says it. */
.wlc-o:has(input:checked) { background: var(--surface); box-shadow: inset 0 0 0 2px var(--ink); font-weight: 650; }
.wlc-o span { min-width: 0; overflow-wrap: anywhere; }
/* The console's own: what a question opens, an answer that is a button, and long names. */
.wlc-top > * { flex: none; }
.wlc-c:focus { outline: none; }
.wlc-p .act { margin: 0; }
.wlc-p .btn { white-space: normal; }
.wlc-l li > span:first-child, .wlc-m p, .wlc-m button { min-width: 0; overflow-wrap: anywhere; }
.wlc-m .act { margin: 0; }
.wlc-m .wlc-you button { padding: 8px 15px; border: 0; border-radius: 16px; background: var(--surface); color: var(--ink); font: inherit; font-size: 15px; line-height: 22px; text-align: left; cursor: pointer; }
.wlc-m .wlc-you button:hover { box-shadow: inset 0 0 0 1px var(--ink-faint); }
.wlc-r { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
.wlc-x { box-sizing: border-box; width: 100%; margin-top: 20px; padding: 12px 16px; border: 1.5px solid var(--ink-faint); border-radius: 14px; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 15px; line-height: 22px; resize: vertical; }
.wlc-d { margin: 18px 0 0; }
.wlc-d > summary { width: max-content; max-width: 100%; color: var(--ink-muted); font-size: 14.5px; line-height: 24px; cursor: pointer; }
.wlc-d__b { padding-top: 4px; }
.wlc-d--on { margin: 0; } .wlc-d--on > .wf-card { margin-top: 14px; }
.wlc-d--on > summary, details.wlc-g > summary { margin: 0 auto; }
details.wlc-g { display: block; } details.wlc-g > summary { display: flex; align-items: center; justify-content: center; gap: 12px; width: max-content; max-width: 100%; min-height: 24px; list-style: none; cursor: pointer; }
details.wlc-g > summary::-webkit-details-marker { display: none; } details.wlc-g > .wf-card { margin-top: 14px; color: var(--ink); font-size: 14.5px; text-align: left; }
.wlc-cf { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; margin-top: 16px; }
.wlc-ch { display: grid; flex: 1 1 200px; gap: 6px; font-size: 14px; line-height: 20px; } .wlc-ch input { box-sizing: border-box; width: 100%; padding: 9px 14px; border: 1.5px solid var(--ink-faint); border-radius: 12px; background: var(--surface-2); color: var(--ink); font: inherit; }
.wlc-p .cl { margin-top: 18px; } .wlc-p .diff { margin-top: 10px; } .wlc-p .wf-sys__l { margin: 14px 0 0; }
.wlc-c .su-n h2 { margin: 0 0 4px; font-size: 20px; line-height: 27px; font-weight: 800; }
.wlc-c .nt-s { margin-top: 22px; } .wlc-c .nt-s li > span { min-width: 0; overflow-wrap: anywhere; } .wlc-c .nt-s .btn, .wlc-c .nt-s .lgn-in__live:not(:empty) { margin-top: 10px; }
@media (max-width: 760px) {
  .wlc-top { padding: 16px; }
  .wlc-c { padding: 16px 0 40px; }
  .wlc-p { padding: 24px 20px; }
  .wlc-p h1 { font-size: 24px; line-height: 30px; }
  .wlc-c2 { grid-template-columns: minmax(0, 1fr); }
  .wlc-w { flex-wrap: wrap; }
  .wlc-w input { flex: 1 1 100%; }
  .wlc-top { flex-wrap: wrap; gap: 8px 16px; }
  .wlc-m li { max-width: 96%; }
}
`;
