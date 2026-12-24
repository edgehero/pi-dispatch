/** Run cards and the browser-owned transcript slots (#747), scoped to the run page by page-css.mjs. */
import { QCARD_CSS } from "./parked-css.mjs";
import { WORKSPACE_CSS } from "./workspace-css.mjs";
export const RUN_CSS = `${QCARD_CSS}${WORKSPACE_CSS}
/* Keep fact values readable inside a narrow desktop card as well as on a phone. */
.facts, .facts--3 { grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); }
.facts--1 { grid-template-columns: minmax(0, 1fr); }
.fact { grid-template-columns: minmax(0, min(128px, 40%)) minmax(0, 1fr); }
.wf-head h1 { overflow-wrap: anywhere; word-break: break-word; font-family: var(--font-mono); font-size: 26px; }
/* Issue #882, the RunEnded card's: the short link on the id's line, after it, wrapping under the id when the line is full. */
#p-wr-crumbs { display: contents; }
#p-wr-title { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: var(--space-4); row-gap: 2px; min-width: 0; }
#p-wr-title h1 { min-width: 0; }
.run-path { min-width: 0; font-family: var(--font-mono); font-size: 14px; font-weight: 500; color: var(--ink-muted); text-underline-offset: 3px; overflow-wrap: anywhere; }
.run-path:hover { color: var(--ink); }
.wf-sub [data-panel] { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.wf-sub .act { margin-left: auto; }
.card { min-width: 0; }
.banner { min-width: 0; grid-template-columns: auto minmax(0, 1fr); }
.banner__act { grid-column: 1 / -1; min-width: 0; max-width: 100%; flex-wrap: wrap; }
.banner__act > * { min-width: 0; max-width: 100%; }
.banner__act form.act { margin: 0; }
.banner__act .card__sub { flex-basis: 100%; overflow-wrap: anywhere; }
.banner__act .btn { height: auto; min-height: 38px; white-space: normal; overflow-wrap: anywhere; text-align: center; }
.card h3 { margin: 18px 0 8px; font-size: 14px; }
.card p { overflow-wrap: anywhere; }
.card .note, .card .card__sub { color: var(--ink-muted); }
.card .warn { color: var(--attention-ink); }
.card pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.card .fact dt { min-width: 0; overflow-wrap: anywhere; }
.card .mono { font-family: var(--font-mono); overflow-wrap: anywhere; }
.card .plain { list-style: none; padding: 0; }
.card .scroll { max-width: 100%; overflow-x: auto; }
.card .grid { font-size: 12px; }
.card .table-wrap { max-width: 100%; overflow-x: auto; }
.card table { width: 100%; border-collapse: collapse; font-size: 12px; }
.card th, .card td { padding: 8px; border-bottom: 1px solid var(--line); text-align: left; overflow-wrap: break-word; }
.card th { white-space: nowrap; }
.card form.act { display: block; margin-top: 10px; }
.card textarea { width: 100%; min-height: 90px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink); padding: 10px; }
.card button { max-width: 100%; }
.phases { list-style: none; padding: 0; }
/* Issue #1309: This work's list heading is the WorkRun card's (bundle.css .wf-h3), which .card h3 above would size. */
/* And the card's spacing between its parts (its .wf-card is a grid with a 12px gap; a run page card is a block). */
.card h3.wf-h3 { margin: var(--space-4) 0 var(--space-3); font-size: 12px; }
.card .wf-att + .wf-sys__l, .card .wf-steps + .wf-sys__l { margin-top: var(--space-3); }
.run-at { font-size: 12px; color: var(--ink-faint); white-space: nowrap; }
.rowpill .end { display: inline-flex; align-items: center; gap: 8px; }
/* While it has not ended, what it is doing comes first (the WorkRunLive card); what becomes of it waits below. */
.run-main:has(#p-wr-did:empty) > :is(#p-workspace, #p-wr-review, #p-wr-work, #p-wr-could, #p-artifacts, #p-run-merge, #p-actions) { order: 1; }
.run-phase { margin: 0 0 8px; font-size: 13px; font-weight: 650; color: var(--ink-muted); }
.run-note { display: flex; align-items: center; gap: 8px; margin-top: var(--space-4); padding: 10px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.run-inbox { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; line-height: 18px; }
#p-inbox .rows { margin-top: var(--space-3); }
#p-inbox .rowpill { border-radius: var(--radius-md); }
.tx__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; font-size: 12px; }
.tx { max-height: 70vh; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
.tx__e { min-width: 0; }
.tx__e [hidden] { display: none; }
.tx__k { flex-wrap: wrap; }
.tx__k .code { white-space: nowrap; overflow-wrap: normal; }
.tx__e pre { white-space: pre-wrap; }
.tx__line { margin: 0; font-family: var(--font-mono); font-size: 12px; font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
.tx__outcome { margin: 2px 0 0; font-size: 12px; font-weight: 600; color: var(--ink-muted); }
.tx__outcome:empty { display: none; }
.tx__e--error .tx__outcome { color: var(--failed-ink); }
[data-call-result] > details { margin-top: 6px; }
.tx__failed { color: var(--failed-ink); }
/* Issue #1356 (the WorkLive card's Stale): the quiet line under the bar is bundle.css's state tile (.stt), spaced from the
   entries; the shell's [hidden] rule keeps it out until the script shows it. */
.tx__quiet { margin: 0 0 var(--space-3); }
[data-run-question] { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 18px; line-height: 1.5; }
.run-track { overflow-x: auto; max-width: 100%; }
.run-track svg { display: block; min-width: 500px; width: 100%; }
.run-track text { fill: var(--ink); font-size: 13px; font-family: var(--font-mono); }
.run-track__attempt { fill: var(--failed-tint); stroke: var(--failed); }
.run-track__done { fill: var(--surface-2); stroke: var(--line); }
.run-track__next { fill: var(--running-tint); stroke: var(--running); }
.run-track__wait { stroke: var(--ink-muted); stroke-dasharray: 3 4; }
.run-cp circle { fill: var(--running); }
.run-cp--failed circle { fill: var(--failed); }
.run-cp--skipped circle { fill: var(--surface); stroke: var(--ink-muted); }
#p-transcript:empty + #transcript, #p-transcript:has([data-tx-none]) + #transcript { display: none; }
/* Issue #1360, the WorkRun card: an ended run's title is its task's words, not an id. What pi did holds the transcript's line and its
   box, which no update swaps; while the run has not ended that panel is empty, and the frame is the Live card, its box open with no fold. */
.wf-head h1.run-t { font-family: inherit; font-size: 34px; }
/* One column no wider than its place: a table or a step of 64 characters with no space folds, and pushes nothing aside. */
.run-main, .run-side, #p-wr-did, .run-did__b { grid-template-columns: minmax(0, 1fr); }
#p-wrl-progress .wf-card, #p-wrl-progress .wf-stack, #p-wrl-refused .wf-card { grid-template-columns: minmax(0, 1fr); }
#p-wrl-progress, .run-side .ptag { overflow-wrap: anywhere; }
.run-side .ptag { height: auto; min-height: 20px; max-width: 100%; white-space: normal; }
#p-wr-acts { display: flex; flex-wrap: wrap; gap: 8px; }
#p-wr-did:not(:empty), .run-did__b { display: grid; gap: 12px; }
.run-did__b > p { overflow-wrap: anywhere; }
.run-did__b h3, .wf-side2 .wf-fold h3 { margin-top: 4px; font-size: 12px; font-weight: 750; letter-spacing: .05em; text-transform: uppercase; color: var(--ink-faint); }
.run-files .run-thumb { order: 1; flex-basis: 100%; }
.run-files img { max-width: 100%; height: auto; border-radius: 8px; }
#p-artifacts .wf-card > :is(p, ul.plain) { font-size: 12.5px; color: var(--ink-muted); }
.run-did:has(> #p-wr-did:empty):has(> #p-transcript:empty) { display: none; }
#p-transcript:not(:empty) { display: grid; gap: 12px; }
.run-did:has(> #p-wr-did:empty) > .run-transcript { background: none; }
.run-did:has(> #p-wr-did:empty) > .run-transcript[open] > summary { display: none; }
.run-did > .run-transcript > .card { padding: 2px 12px 12px; background: none; box-shadow: none; }
.ld-items li > span { min-width: 0; overflow-wrap: anywhere; }
.run-note { white-space: pre-wrap; }
/* Issue #1360: a machine's name may be 64 letters, and a button that names it wraps inside its card, as any long word does. */
.wf-card p { overflow-wrap: anywhere; }
.wf-card .btn { max-width: 100%; height: auto; min-height: 30px; padding-block: 5px; white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 640px) { .wf-head h1 { font-size: 20px; } .wf-head h1.run-t { font-size: 28px; } .card th, .card td { padding: 5px; } }
`;
