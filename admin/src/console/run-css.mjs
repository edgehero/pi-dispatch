/** Run cards and the browser-owned transcript slots (#747), scoped to the run page by page-css.mjs. */
import { QCARD_CSS } from "./parked-css.mjs";
export const RUN_CSS = `${QCARD_CSS}
/* Ids and commands wrap inside a card on a phone rather than widening it. */
.code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
/* Keep fact values readable inside a narrow desktop card as well as on a phone. */
.facts, .facts--3 { grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); }
.facts--1 { grid-template-columns: minmax(0, 1fr); }
.fact { grid-template-columns: minmax(0, min(128px, 40%)) minmax(0, 1fr); }
.wf-head h1 { overflow-wrap: anywhere; word-break: break-word; font-family: var(--font-mono); font-size: 26px; }
/* Issue #882: the short link on the id's line, after it, wrapping under the id when the line is full. */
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
/* The table of a run's tool calls, in the cards of the one layout too (#1360). */
:is(.card, .wf-card) .scroll { max-width: 100%; overflow-x: auto; }
:is(.card, .wf-card) table.grid { width: 100%; border-collapse: collapse; font-size: 12px; }
:is(.card, .wf-card) .grid :is(th, td) { padding: 8px; border-bottom: 1px solid var(--line); text-align: left; overflow-wrap: break-word; }
:is(.card, .wf-card) .grid th { white-space: nowrap; }
.card form.act { display: block; margin-top: 10px; }
.card textarea { width: 100%; min-height: 90px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink); padding: 10px; }
.card button { max-width: 100%; }
.phases { list-style: none; padding: 0; }
/* Issue #1309: This work's list heading is the WorkRunCalm card's (bundle.css .wf-h3), which .card h3 above would size. */
/* And the card's spacing between its parts (its .wf-card is a grid with a 12px gap; a run page card is a block). */
.card h3.wf-h3 { margin: var(--space-4) 0 var(--space-3); font-size: 12px; }
.card .wf-att + .wf-sys__l, .card .wf-steps + .wf-sys__l { margin-top: var(--space-3); }
.rowpill .end { display: inline-flex; align-items: center; gap: 8px; }
.run-phase { margin: 0 0 8px; font-size: 13px; font-weight: 650; color: var(--ink-muted); }
.run-note { display: flex; align-items: center; gap: 8px; margin-top: var(--space-4); padding: 10px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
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
/* A run's title is its task's words, not an id. */
.wf-head h1.run-t { font-family: inherit; font-size: 34px; }
/* One column no wider than its place: a table or a step of 64 characters with no space folds, and pushes nothing aside. */
#p-wrl-progress .wf-card, #p-wrl-progress .wf-stack, #p-wrl-refused .wf-card { grid-template-columns: minmax(0, 1fr); }
#p-wrl-progress { overflow-wrap: anywhere; }
#p-wr-acts { display: flex; flex-wrap: wrap; gap: 8px; }
.run-did__b > p { overflow-wrap: anywhere; }
.run-did__b h3, .wf-side2 .wf-fold h3 { margin-top: 4px; font-size: 12px; font-weight: 750; letter-spacing: .05em; text-transform: uppercase; color: var(--ink-faint); }
.run-did__b { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); }
/* Issue #1713: the transcript's box, which no update swaps. In short it is what pi did, a line each: a call by what it did, what pi said, and what a
   person told it. Opened by its link (:target) it is the transcript whole. An ended run's stands nowhere until it is opened, and then after the page. */
.run-did:has(> #p-transcript:empty):has(> #p-chat:empty), #p-transcript:empty + #transcript, #p-transcript:has([data-tx-none]) + #transcript { display: none; }
/* A message half typed as the run ends holds its panel (script.mjs hold), so the box stays, and where it was, until the message is sent or dropped. */
.run-did:has([data-tx-over]):not(:has(#transcript:target), :has(> #p-chat > .held)) { display: none; }
.run-main:has([data-tx-over]):not(:has(#p-chat > .held)) { order: 1; }
.run-transcript > .card { padding: 0; background: none; box-shadow: none; }
.run-did:not(:has(#transcript:target)) .run-short, .run-did:has(#transcript:target) .run-whole { display: none; }
.run-did:has(#transcript:target) .tx__say { display: none; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__bar { display: none; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx { max-height: 330px; gap: 0; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__e { display: grid; grid-template-columns: 44px 24px minmax(0, 1fr); gap: 4px 10px; align-items: start; padding: 7px 0; background: none; box-shadow: none; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__e[hidden], .run-did:not(:has(#transcript:target)) .run-transcript .tx__e:is([data-kind="user"], [data-kind="tool-result"], [data-kind="skill"], [data-kind="compaction"], [data-kind="note"], [data-kind="skipped"]) { display: none; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__t, .run-did:has(#transcript:target) .tx__at { display: none; }
.tx__at { order: -1; font-size: 13px; line-height: 20px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__k { justify-content: center; font-size: 0; line-height: 20px; color: var(--ink-muted); }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__k > :not(.ic) { display: none; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__e--error .tx__k { color: var(--failed-ink); }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__e details, .run-did:not(:has(#transcript:target)) .run-transcript .tx__line, .run-did:not(:has(#transcript:target)) .run-transcript .tx__trunc, .run-did:not(:has(#transcript:target)) .run-transcript .tx__e:not(.tx__e--error) .tx__outcome { display: none; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__body { padding: 0; }
.run-did:not(:has(#transcript:target)) .run-transcript .tx__e .tx__body > pre { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; margin: 0; padding: 0; overflow: hidden; background: none; box-shadow: none; font: 14px/20px inherit; font-family: inherit; }
.tx__say { display: grid; margin: 0; font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
.tx__say small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.run-did > #p-chat > .wf-card, .run-did > #p-chat > .wf-card .wf-set { padding: 0; background: none; box-shadow: none; }
.run-did > #p-chat > .wf-card > .wf-card__h:has(+ .wf-set) { display: none; }
.mg-b .textarea { min-height: 42px; } .mg-k { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 8px; } .mg-k .seg label { font-size: 12px; }
.run-said { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; white-space: pre-line; } .run-said:empty { display: none; }
.ba--1 { grid-template-columns: minmax(0, 1fr); } .ba figure img { display: block; width: 100%; max-height: 260px; border-radius: 14px; object-fit: cover; object-position: top; box-shadow: inset 0 0 0 1px var(--line); } .ba figcaption { margin-top: 8px; color: var(--ink-muted); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
[data-made][hidden] { display: none; } [data-made-diff] .lvd { max-height: 220px; overflow: auto; }
.run-files .run-thumb { order: 1; flex-basis: 100%; }
.run-files img { max-width: 100%; height: auto; border-radius: 8px; }
#p-artifacts .wf-card > :is(p, ul.plain) { font-size: 12.5px; color: var(--ink-muted); }
#p-transcript:not(:empty) { display: grid; gap: 12px; }
.ld-items li > span { min-width: 0; overflow-wrap: anywhere; }
.run-note { white-space: pre-wrap; }
/* Issue #1360: a machine's name may be 64 letters, and a button that names it wraps inside its card, as any long word does. */
.wf-card p { overflow-wrap: anywhere; }
.wf-card .btn { max-width: 100%; height: auto; min-height: 30px; padding-block: 5px; white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 640px) { .wf-head h1 { font-size: 20px; } .wf-head h1.run-t { font-size: 28px; } :is(.card, .wf-card) .grid :is(th, td) { padding: 5px; } }
`;
