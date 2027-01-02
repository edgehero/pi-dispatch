/**
 * The rules of the goals' two pages (issue #1674): the WorkGoals and WorkGoalPage cards' own, which bundle.css has none of. Each page's rules are confined to it
 * (`pageCss`), so the names the cards share with the roadmap's timeline (`.gt-`) are this page's alone here.
 */
/** What a change does to each goal's slack, a line a goal: under pi's proposal and under a move on the Roadmap. */
const EFFECT_CSS = `.ask1 { display: grid; gap: 6px; } .ask1 p { margin: 0; } .ask1__s { font-size: 16.5px; line-height: 23px; font-weight: 700; overflow-wrap: anywhere; } .ask1__w { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ef { display: grid; gap: 9px; align-content: start; margin: 0; padding: 0; list-style: none; }
.ef li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 0 8px; align-items: center; font-size: 14px; line-height: 20px; } .ef li > span:first-child { overflow-wrap: anywhere; } .ef .ic { color: var(--ink-faint); } .ef li > span:nth-child(2), .ef small { color: var(--ink-muted); } .ef b { color: var(--tone-ink); } .ef small { grid-column: 1 / -1; font-size: 12.5px; line-height: 17px; }
.ef-l { display: inline-flex; flex-wrap: wrap; gap: 0 8px; align-items: center; vertical-align: top; } .ef-l > b { overflow-wrap: anywhere; } .ef-l > b:last-child { color: var(--tone-ink); }
@media (max-width: 760px) { .ef li { grid-template-columns: auto auto minmax(0, 1fr); } .ef li > span:first-child { grid-column: 1 / -1; } }`;
/** The two steps a goal ends in (issue #1723, the cards' `ENDS_CSS`): the strip on top of its page, the two marks with their days at the end of a row, and the seven blocks between them. */
const STEPS_CSS = `.pf { display: inline-flex; gap: 2px; margin-right: 7px; vertical-align: 1px; } .pf i { width: 9px; height: 7px; border-radius: 2px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line-strong); } .pf i.on { background: var(--ok); box-shadow: none; }
.ge { display: grid; gap: 7px; align-content: start; margin: 0; padding: 10px 0; list-style: none; } .ge-1 { display: flex; align-items: flex-start; gap: 8px; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ge-1 b { color: var(--ink); font-weight: 600; } .ge-1 small { display: block; font-size: 12px; line-height: 17px; }
.ge-m { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 6px; color: var(--ink-faint); box-shadow: inset 0 0 0 1px var(--line-strong); } .ge-m .ic { width: 12px; height: 12px; } .ge-1--on .ge-m { box-shadow: none; background: var(--ok-tint); color: var(--ok-ink); } .ge-1--on .ge-m--2 { background: var(--ok); color: var(--on-ok, var(--surface)); }
.gk.gk.gk { padding: 18px 24px; } .gk ol { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; padding: 0; list-style: none; } .gk-s { position: relative; display: grid; align-content: start; gap: 7px; color: var(--ink-muted); font-size: 14px; line-height: 20px; } .gk-s b { color: var(--ink); font-weight: 700; } .gk-s small { display: block; font-size: 12.5px; line-height: 18px; }
.gk-s:not(:last-child)::after { content: ""; position: absolute; left: 34px; right: 8px; top: 12px; height: 3px; border-radius: 2px; background: var(--line); } .gk-s--on:not(:last-child)::after { background: var(--ok); } .gk-s--on:has(+ .gk-s--now)::after { background: var(--running); }
.gk-s .ge-m { width: 26px; height: 26px; border-radius: 9px; } .gk-s .ge-m .ic { width: 15px; height: 15px; } .gk-s--on .ge-m { box-shadow: none; background: var(--ok-tint); color: var(--ok-ink); } .gk-s--on .ge-m--2 { background: var(--ok); color: var(--on-ok, var(--surface)); } .gk-s:first-child .ge-m { background: var(--surface-2); color: var(--ink); } .gk-s--now .ge-m { box-shadow: inset 0 0 0 2px var(--running); color: var(--running-ink); }
@media (max-width: 760px) { .gk.gk.gk { padding: 11px 18px; } .gk ol { grid-template-columns: minmax(0, 1fr); gap: 8px; } .gk-s { grid-template-columns: 26px minmax(0, 1fr); gap: 12px; } .gk-s:last-child:not(.gk-s--now) small { display: none; } .gk-s:not(:last-child)::after { left: 12px; right: auto; top: 30px; bottom: -10px; width: 3px; height: auto; } .ge { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 0; } .ge-1 { gap: 6px; font-size: 12.5px; } .ge .pf { margin-right: 5px; } .ge .pf i { width: 7px; } }
.ge-1 span, .gk-s span { min-width: 0; overflow-wrap: anywhere; }`;
/** The most goals of one page that a person can point at: each has its number, and a rule of its own. */
export const HOVER_GOALS = 25;
/**
 * What stays while a person points at a task or a goal, or has it under the keyboard (the cards' `HOVER_CSS`): the rest goes to a quarter of its strength at once, and the sheet comes after a
 * quarter of a second. No script. Without a mouse, and on a phone, nothing changes: the goal is the row of the task.
 */
const HOVER_CSS = `.gof-u { transition: opacity .12s; }
@media (hover: hover) and (min-width: 761px) {
${Array.from({ length: HOVER_GOALS }, (_, i) => `.gof:not(.rm-lanes--dragging):has(.gof-o${i}:hover) .gof-u:not(.gof-k${i}), .gof:not(.rm-lanes--dragging):has(.gof-o${i}:focus-visible) .gof-u:not(.gof-k${i}) { opacity: .26; }`).join("\n")}
}
.gtip { position: absolute; z-index: 5; left: 0; top: calc(100% + 6px); display: grid; gap: 3px; box-sizing: border-box; width: 272px; max-width: 100vw; padding: 12px 14px; border-radius: 14px; background: var(--surface); box-shadow: 0 0 0 1px var(--line-strong), 0 10px 26px rgb(0 0 0 / .18); font-size: 14px; line-height: 19px; visibility: hidden; opacity: 0; transition: opacity .12s, visibility .12s; pointer-events: none; overflow-wrap: anywhere; }
.gtip b { display: flex; align-items: flex-start; gap: 8px; } .gtip small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .rg-c { position: relative; } .rg-g ~ .rg-c:nth-child(4) .gtip { left: auto; right: 0; }
.rm-item:has(> a:hover) > .gtip, .rm-item:has(> a:focus-visible) > .gtip { visibility: visible; opacity: 1; transition-delay: .25s; } .rm-lanes--dragging .gtip { display: none; }
@media (max-width: 760px) { .gof .gtip { display: none; } }
@media (hover: none) { .gof .gtip { display: none; } }
@media (prefers-reduced-motion: reduce) { .gof-u { transition: none; } .gtip { transition-duration: 0s; } }`;
/** The bars of both timelines: a goal that ends late is red, one that is completed or proven is a check, and a task's goal stands behind its bar, in the place of its words, while a person points at it. */
const TASK_BARS_CSS = `.tl9-ok { fill: var(--ok-tint); stroke: var(--ok); stroke-width: 1.6; } .tl9-goal .tl9-okp { fill: none; stroke: var(--ok-ink); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.tl9-f { display: none; }
@media (hover: hover) and (min-width: 761px) {
.tl9 li > a:is(:hover, :focus-visible) .tl9-f { display: inline; fill: var(--ink); font-weight: 650; } .tl9 li > a:is(:hover, :focus-visible) svg:has(.tl9-f) .tl9-w { display: none; } .tl9 li > a:is(:hover, :focus-visible) svg:has(.tl9-f--over) .tl9-b { opacity: .26; }
}
.tl9-goal.tl9-goal--late path { fill: var(--failed); }`;
export const TIMELINE_GOALS_CSS = `${TASK_BARS_CSS}
${HOVER_CSS}`;
export const GOALS_CSS = `
${STEPS_CSS}
.d7 { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; margin: 4px 0; padding: 0; list-style: none; } .d7 li { display: grid; gap: 2px; padding: 12px 12px 10px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); font-size: 14px; line-height: 19px; align-content: start; } .d7 small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.d7 i { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; margin-bottom: 6px; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--line-strong); color: var(--ink-faint); } .d7-ok.d7-ok, .d7-now.d7-now { background: var(--ok-tint); box-shadow: none; } .d7-ok i, .d7-now i { background: var(--ok); color: var(--on-ok, var(--surface)); box-shadow: none; } .d7 .d7-now { box-shadow: inset 0 0 0 2px var(--running); } .d7-to b { color: var(--ink-muted); font-weight: 600; }
.gsub { margin: 0; padding: 0; list-style: none; } .gsub > li { display: grid; grid-template-columns: minmax(0, 1fr) 190px; gap: 12px; align-items: center; } .gsub > li + li { border-top: 1px solid var(--line); } .gsub a { display: flex; align-items: center; gap: 12px; color: var(--ink); text-decoration: none; } .gsub a > span { display: grid; } .gsub a b { font-size: 15px; line-height: 20px; } .gsub a small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
@media (max-width: 760px) { .d7 { grid-template-columns: minmax(0, 1fr); gap: 6px; } .d7 li { grid-template-columns: 24px 62px minmax(0, 1fr); gap: 10px; align-items: center; padding: 6px 10px; } .d7 i { margin: 0; } .gsub > li { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 10px 0; } .gsub .ge { grid-template-columns: minmax(0, 1fr); padding: 8px 0 0 36px; } }
.pg-say { margin: 0; overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; } .pg-say + .ask1__t { margin: 4px 0 0; } .pg-say + .tk__acts, .ask1__t + .tk__acts, .wf-say + .tk__acts { margin-top: 12px; } .d7 li, .gsub b { min-width: 0; overflow-wrap: anywhere; } #p-wgd-took .facts { margin: 0; } #p-wgd-took .fact:last-child { padding-bottom: 0; border-bottom: 0; } #p-goal-track > .calm-lead { margin-bottom: 16px; } .wf-main.calm .wf-cols:not(:has(> .wf-stack > section:not(:empty))) { display: none; }
.wf-check { min-width: 0; max-width: 100%; overflow-wrap: anywhere; } .wf-check input { flex: none; }
#p-wgl-when .gl-m { width: 20px; height: 20px; border-radius: 6px; }
.wf-cols--even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
 .gl-pick a.chip--on { background: var(--ink); color: var(--surface); }

.way li > a::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }

.ha a:hover b { text-decoration: underline; text-underline-offset: 3px; }

.way { display: grid; margin: 0; padding: 0; list-style: none; } .way li { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; align-items: center; } .way li + li:not(:last-child) { border-top: 1px solid var(--line); }
.way a { display: flex; align-items: center; gap: 12px; min-width: 0; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; } .way a span { display: grid; flex: 1; min-width: 0; overflow-wrap: anywhere; } .way small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.way li > svg { display: block; width: 100%; overflow: visible; } .way text { font-size: 12px; fill: var(--ink-muted); } .way .way-t { font-weight: 700; fill: var(--ink); } .way-l b { color: var(--ink-muted); font-size: 12.5px; line-height: 22px; } .way .way-l + li { border-top: 0; }
.way-g { stroke: var(--line); stroke-width: 1; } .way-n { stroke: var(--running); stroke-width: 2; } .way-day { stroke: var(--ok); stroke-width: 2; }
.way-b, .way-b--work { fill: var(--running); } .way-b--you { fill: var(--parked); } .way-b--line { fill: var(--line-strong); }
@media (max-width: 1180px) { .wf-cols--even { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .ways small { display: block; }
  .way li { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 8px 0; } .way li > svg { height: 26px; } .way .way-l { padding: 10px 0 0; } .way .way-l > svg { display: none; } .way .way-b, .way-b--work { transform: translateY(-9px); } .way .way-w { display: none; }
}

.gm ul, .gm-list, .gm-list ul { margin: 0; padding: 0; list-style: none; }
.gm { display: grid; grid-template-columns: minmax(0, 5fr) minmax(60px, 2fr) minmax(0, 4fr); }
.gm__l, .gm__r { display: grid; gap: 10px; }
.gm__r { grid-auto-rows: 1fr; }
.gm__x { display: block; width: 100%; overflow: visible; }
.gm-l { fill: none; stroke: var(--ink-faint); stroke-width: 2; vector-effect: non-scaling-stroke; }
.gm-l--reached { stroke: var(--ok); } .gm-l--done { stroke: var(--ok); opacity: .5; } .gm-l--work { stroke: var(--running); } .gm-l--you { stroke: var(--parked); stroke-width: 3; } .gm-l--no { stroke-dasharray: 4 5; }
.gm-n, .gm-g { color: var(--ink); text-decoration: none; }
.gm-n { display: flex; align-items: center; gap: 12px; box-sizing: border-box; height: 56px; padding: 0 14px; border-radius: 14px; background: var(--surface-2); font-size: 14.5px; line-height: 20px; }
.gm-n > span:nth-child(2) { display: grid; flex: 1; min-width: 0; }
.gm-n small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.gm-g { display: grid; align-content: center; gap: 2px; box-sizing: border-box; height: 100%; padding: 14px 20px; border-radius: 18px; box-shadow: inset 0 0 0 1.5px var(--line); font-size: 13.5px; line-height: 19px; }
.gm-g b { font-size: 18px; line-height: 25px; font-weight: 750; }
.gm-g span, .gm-g__w { color: var(--ink-muted); } .gm-g .gm-g__s { color: var(--ok-ink); font-weight: 600; }
.gm-list { display: none; }
@media (max-width: 760px) {
  .gm { display: none; }
  .gm-list { display: grid; gap: 20px; } .gm-list > li { display: grid; gap: 10px; } .gm-list ul { display: grid; gap: 8px; }
  .gm-list .gm-g { height: auto; } .gm-list .gm-n { height: auto; min-height: 56px; padding: 9px 14px; }
}
.gl-2--in.gl-2--in { gap: 40px; align-items: center; } .gl-2 { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 18px; align-items: start; } .gl-2 > .wf-stack { display: grid; gap: 18px; } .sk-l { margin: 0 0 4px; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .sk { margin-bottom: 6px; } @media (max-width: 760px) { .gl-2, .gl-2 > .wf-stack { grid-template-columns: minmax(0, 1fr); gap: 12px; } }
.gt, .ha { margin: 0; padding: 0; list-style: none; } .gt > li { display: grid; grid-template-columns: 330px minmax(0, 1fr) 128px; gap: 18px; align-items: center; } .gt-r { border-top: 1px solid var(--line); min-height: 52px; } .gt-h + .gt-r { border-top: 0; } .gt-r--1, .gt-r--2 { border-top: 0; min-height: 44px; }
.gt-a { display: flex; align-items: center; gap: 10px; min-width: 0; color: var(--ink); text-decoration: none; } .gt-r--1 .gt-a { padding-left: 30px; } .gt-r--2 .gt-a { padding-left: 60px; } .gt-k { flex: none; display: inline-flex; width: 16px; color: var(--ink-muted); } .gt-t { display: grid; gap: 2px; min-width: 0; font-size: 14.5px; line-height: 19px; } .gt-r--0 .gt-t b { font-size: 15.5px; } .gt-r--1 .gt-t b, .gt-r--2 .gt-t b { font-weight: 600; font-size: 14px; } .gt-t small { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .gt-r--1 .gl-m, .gt-r--2 .gl-m { width: 20px; height: 20px; border-radius: 6px; } .gt-a:hover b { text-decoration: underline; text-underline-offset: 3px; }
.gt-r--1 .gt-t, .gt-r--2 .gt-t { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
.gt-x { display: block; width: 100%; overflow: visible; } .gt-x text { fill: var(--ink-muted); font-size: 12.5px; } .gt-m { stroke: var(--line); stroke-width: 1; } .gt-n { stroke: var(--running); stroke-width: 2; } .gt-b--work { fill: var(--running); opacity: .55; } .gt-b--you { fill: var(--parked); } .gt-b--late { fill: var(--failed); } .gt-b--reached { fill: var(--ok); } .gt-b--done { fill: var(--ok); opacity: .45; } .gt-d--ok.gt-d--ok { stroke: var(--ok); } .gt-d { fill: none; stroke: var(--line-strong); stroke-width: 1.2; stroke-dasharray: 4 4; } .gt-f { fill: var(--ink); } .gt-f--late { fill: var(--failed); }
.gt-e circle, .gt-e--made circle, .gt-e--moved circle { fill: var(--surface); stroke: var(--ink-muted); stroke-width: 1.6; } .gt-e path { fill: none; stroke: var(--ink); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; } .gt-e--reached circle { fill: var(--ok); stroke: var(--surface); } .gt-e--reached path { stroke: var(--on-ok, var(--surface)); stroke-width: 1.4; } .gt-e--done circle { fill: var(--ok-tint); stroke: var(--ok); } .gt-e--done path { stroke: var(--ok-ink); } .gt-e--back circle { fill: var(--failed); stroke: var(--surface); } .gt-e--back path { stroke: var(--surface); } .gt-e--you circle { fill: var(--parked); stroke: var(--surface); } .gt-e--you path { stroke: var(--surface); }
.gt-s { display: grid; justify-items: end; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; text-align: right; } .gt-s b { color: var(--ink); font-size: 14px; line-height: 18px; } .gt-s.tone-attention { color: var(--failed-ink, var(--attention-ink)); font-weight: 650; }
.gt-key { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 14px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .gt-key > span { display: inline-flex; align-items: center; gap: 6px; } .gt-key svg { overflow: visible; } .gt-kd { width: 3px; height: 14px; border-radius: 2px; background: var(--ink); } .gt-kn { width: 2px; height: 14px; background: var(--running); }
.gl-pick + .ha { margin-top: 8px; } .gl-pick .chip { border: 0; } .flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; } .ha a { position: relative; display: grid; grid-template-columns: 84px 24px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 8px 20px 8px 0; color: var(--ink); text-decoration: none; font-size: 14px; line-height: 19px; } .ha li + li { border-top: 1px solid var(--line); } .ha time { color: var(--ink-muted); font-size: 12.5px; font-variant-numeric: tabular-nums; } .ha small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ha em { max-width: 200px; color: var(--ink-muted); font-size: 13px; line-height: 17px; font-style: normal; text-align: right; } .ha b { font-weight: 600; }
.ha a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); } .gl-m--ev { background: var(--tone-tint); color: var(--tone-ink); }
.sk-b { fill: var(--running); opacity: .5; } .sk-b--low { fill: var(--parked); opacity: 1; } .gt-x .sk-t { fill: var(--ink); font-size: 13px; font-weight: 700; } .gt-x .sk-a { font-size: 12px; }
@media (max-width: 760px) { .gt > li { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 10px 0; } .gt > .gt-h { display: none; } .gt-r > .gt-x { grid-column: 1 / -1; grid-row: 2; } .gt-r--1, .gt-r--2 { padding: 4px 0; } .gt-r--1 .gt-a { padding-left: 16px; } .gt-r--2 .gt-a { padding-left: 32px; } .gt-r--1 .gt-t small, .gt-r--2 .gt-t small { display: none; } .ha a { grid-template-columns: 24px minmax(0, 1fr); gap: 2px 12px; } .ha time { grid-column: 2; grid-row: 1; } .ha i { grid-row: 1 / span 3; align-self: start; margin-top: 2px; } .ha em { grid-column: 2; grid-row: 1; justify-self: end; max-width: none; font-size: 12.5px; } .ha a > span { grid-column: 2; } }
.gt-g { display: flex; align-items: center; min-width: 0; } .gt-g .gt-a { flex: 1; } .gt-r--1 .gt-g { padding-left: 30px; } .gt-r--2 .gt-g { padding-left: 60px; } .gt-r--1 .gt-a.gt-a, .gt-r--2 .gt-a.gt-a { padding-left: 0; } a.gt-k { justify-content: center; width: 24px; height: 24px; margin: 0 2px 0 -8px; border-radius: 8px; } a.gt-k:hover { background: var(--surface-2); }
.gt-b--no { fill: var(--line-strong); } .gt-t b { overflow-wrap: anywhere; } .gl-m--late { background: var(--tone); color: var(--on-tone); } .gm-n.gm-n { height: auto; min-height: 56px; } .gm-l--late { stroke: var(--failed); stroke-width: 3; } .gm__x { height: 0; min-height: 100%; } .gm__l { grid-auto-rows: 1fr; align-items: center; } .calm > .wf-cols--even { grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); } .calm .wf-cols > .wf-stack:has(> section:empty) { display: none; } .ha time { white-space: normal; } .flt .select { width: auto; max-width: 100%; }
.gl-side { display: grid; gap: 10px; margin: 0; } .gl-side > *, .gl-row__n, .ha em, .gm-n, .gm-g, .gm-n > span, .gm-list > li, .gm-list ul { min-width: 0; overflow-wrap: anywhere; } .gm-list, .gm-list > li, .gm-list ul { grid-template-columns: minmax(0, 1fr); } .ha b, .ha small { overflow-wrap: anywhere; } .ha li > a:not([href]) { padding-right: 0; } .ha li > a:not([href])::after { display: none; }
@media (max-width: 760px) { .gm-list b, .gl-side b, .gl-row__n b, #p-wgp-needs .cl a > span:nth-child(2), .gt-t b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; } #p-wgp-needs .cl a { flex-wrap: wrap; gap: 2px 12px; } #p-wgp-needs .cl a > span:nth-child(2) { flex: 1 1 auto; max-width: calc(100% - 62px); } #p-wgp-needs .cl a > small { max-width: calc(100% - 26px); } #p-wgp-needs .cl a::after { margin-left: auto; } .gt-r--1 .gt-g { padding-left: 14px; } .gt-r--2 .gt-g { padding-left: 28px; } }
@media (max-width: 760px) { .ha em { grid-column: 2; grid-row: auto; justify-self: start; text-align: left; } .gl-2--in.gl-2--in { row-gap: 16px; } .way.way li { padding: 6px 0; } .way.way .way-l { padding: 6px 0 0; } }
.gpp { display: grid; margin: 0; padding: 0; list-style: none; } .gpp li { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; } .gpp li:first-child { border-top: 0; padding-top: 0; } .gpp li > :last-child { display: grid; min-width: 0; overflow-wrap: anywhere; } .gpp small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.bx { flex: none; appearance: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; margin: 0; border-radius: 6px; box-shadow: inset 0 0 0 1.5px var(--ink-faint); cursor: pointer; } .bx:checked { background: var(--primary); box-shadow: none; } .bx:checked::after { content: ""; width: 5px; height: 10px; margin-top: -3px; border: solid var(--on-primary); border-width: 0 2px 2px 0; transform: rotate(45deg); } .bx:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
#p-wgl-may td { white-space: normal; } #p-wgl-may td .act { display: inline-flex; margin-right: 6px; vertical-align: middle; } #p-wgl-tips .stt .wf-fold { margin-top: 4px; } #p-wgl-may .wf-h3 { margin: 8px 0 0; color: var(--ink); font-size: 15px; letter-spacing: 0; text-transform: none; } #p-wgl-proposal .ef { margin: 8px 0 16px; } #p-wgl-proposal .gpp { margin-bottom: 14px; } #p-wgl-asked .gpp { margin: 6px 0 4px; } #p-wgl-asked .ef { margin: 8px 0 16px; } #p-wgl-asked form .tk__acts { margin-top: 12px; } #p-wgl-asked .ask1 + .ask1, #p-wgl-asked .ask1 + .stt { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--line); }
${EFFECT_CSS}
`;

/**
 * The rules of a project's Roadmap by goal (issue #1674): the WorkRoadmapCalm card's own, and of the calm page's what it uses. Confined to the page (`pageCss`), and apart from the
 * goals pages' for their `.gt-` rules, which would draw over its timeline.
 */
export const ROADMAP_CSS = `
.calm > section > .wf-card, .calm .wf-stack > section > .wf-card { padding: 24px; }
.wf-cols--even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.rg-two > .wf-stack > section, .rg-two > .wf-stack > section > .wf-card { height: 100%; box-sizing: border-box; align-content: start; }
.rg-two:has(> .wf-stack > section:empty) { grid-template-columns: minmax(0, 1fr); } .rg-two > .wf-stack:has(> section:empty) { display: none; }
.rg-part { display: contents; } .rg-part > section:not(:target):not(:has(:target)):not([data-part-open]) { display: none; } .rg-part > section { scroll-margin-top: 12px; }
 .ways span { flex: 1; min-width: 0; overflow-wrap: anywhere; } .ways .ic { flex: none; margin-top: 1px; color: var(--ink-muted); }
.rg-g > a:hover b, .rg-h a:hover, a.rg-i:hover > span { text-decoration: underline; text-underline-offset: 3px; }
  .gl-m--line { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--tone-ink); }
.rg { display: grid; gap: 10px; } .rg-r { display: grid; grid-template-columns: 220px repeat(3, minmax(0, 1fr)); gap: 10px; } .rg-r--all { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.rg-r--h { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rg-r--h b { margin-right: 4px; color: var(--ink); font-size: 14.5px; } .rg-r--h > span { padding-left: 12px; }
.rg-g { display: grid; gap: 3px; align-content: start; justify-items: start; min-width: 0; padding: 12px 8px 12px 0; } .rg-g > a { color: var(--ink); text-decoration: none; } .rg-g b { font-size: 15px; line-height: 20px; overflow-wrap: anywhere; } .rg-g small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.rg-g .wf-ptag { max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; } .rg-h a { display: block; color: var(--ink-muted); overflow-wrap: anywhere; } .rg-say { margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; }
.rg-c { display: grid; align-content: start; min-width: 0; padding: 10px 12px; border-radius: 14px; background: var(--surface-2); } .rg-c--0 { box-sizing: border-box; background: none; border: 1px dashed var(--line); }
.rm-items { display: grid; gap: 9px; align-content: start; margin: 0; padding: 0; list-style: none; } .rg-c .rm-items { min-height: 20px; height: 100%; } .rg-l { display: none; } .rg-more { margin-top: 9px; font-size: 13px; }
.rm-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 4px; align-items: start; border-radius: 8px; } a.rg-i { display: flex; align-items: flex-start; gap: 9px; min-width: 0; color: var(--ink); font-size: 13.5px; line-height: 20px; font-weight: 600; text-decoration: none; } .rg-i > span { min-width: 0; overflow-wrap: anywhere; } .rg-i small { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 400; }
.rm-item .gl-m { width: 20px; height: 20px; border-radius: 6px; } .rm-item .gl-m--no, .rm-item .gl-m--line { background: var(--surface); }
.rm-item > .rm-move { padding: 0; background: none; border: 0; box-shadow: none; } .rm-move > summary { display: flex; align-items: center; justify-content: center; width: 24px; height: 20px; padding: 0; border-radius: 6px; color: var(--ink-faint); } .rm-move > summary:hover { color: var(--ink); background: var(--surface); } .rm-move > summary .ic { margin: 0; }
.rm-move:not([open]) > .wf-fold__b { overflow: auto; } .rm-item:has(> .rm-move[open]) { padding: 8px; background: var(--surface); } .rm-item > .rm-move[open] { display: contents; } .rm-move[open] > summary { grid-column: 2; grid-row: 1; } .rm-move[open]::details-content { display: contents; } .rm-move > .wf-fold__b { grid-column: 1 / -1; display: grid; gap: 8px; justify-items: start; min-width: 0; padding: 8px 0 0; font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.rm-move .wf-tag { max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; } .rm-move .act { max-width: 100%; } .rm-move select { max-width: 100%; }
${EFFECT_CSS}
.calm .wf-next small { font-size: 13px; line-height: 18px; } .calm .wf-next b { font-weight: 600; overflow-wrap: anywhere; }
${STEPS_CSS}
.rg-t { display: grid; gap: 10px; } .rg-t + .rg-t { padding-top: 14px; border-top: 1px solid var(--line); }
.rg .rg-r, .rg-h1 { display: grid; grid-template-columns: 196px repeat(3, minmax(0, 1fr)) 178px; gap: 10px; } .rg-m { grid-column: 2 / 5; display: flex; flex-wrap: wrap; align-items: center; align-content: center; gap: 4px 14px; padding-left: 12px; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rg-m a { color: var(--ink-muted); }
.rg-n { display: grid; gap: 2px; align-content: center; } .rg-n > a, .rg .rg-g > a { display: flex; align-items: flex-start; gap: 9px; color: var(--ink); text-decoration: none; } .rg-n b { font-size: 16px; line-height: 21px; font-weight: 750; } .rg-n .gl-m, .rg-g .gl-m { width: 21px; height: 21px; border-radius: 7px; } .rg-n small, .rg .rg-g small { padding-left: 30px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.rg .rg-g { padding: 10px 0; } .rg-h1 ~ .rg-r .rg-g { padding-left: 16px; } .rg-g b { font-weight: 600; font-size: 14.5px; } .rg-c--all { grid-column: span 3; background: none; } .rg .rg-c--all a { display: inline; color: var(--ink-muted); font-weight: 500; text-decoration: underline; text-underline-offset: 3px; }
.rg .rg-r--all { grid-template-columns: repeat(3, minmax(0, 1fr)); } .rg .rg-g > b { padding-left: 30px; } .rg-g .wf-ptag { margin-left: 30px; } .rg-n .rg-h a, .rg-g .rg-h a { display: inline; } .rg .rg-g b, .rg-n b { min-width: 0; overflow-wrap: anywhere; } .rg-n { min-width: 0; }
${TASK_BARS_CSS}
${HOVER_CSS}
@media (max-width: 760px) { #p-wrc-road .cl--act li { flex-wrap: wrap; gap: 0; padding-bottom: 12px; } #p-wrc-road .cl--act a:first-child { flex: 1 0 100%; flex-wrap: wrap; gap: 2px 12px; padding-bottom: 8px; } #p-wrc-road .cl--act a:first-child > span:nth-child(2) { flex: 1 1 0; } #p-wrc-road .cl--act a:first-child > small { order: 1; flex: 1 0 100%; box-sizing: border-box; max-width: 100%; padding-left: 30px; } #p-wrc-road .cl--act li > :not(a:first-child) { margin-left: 30px; } }
.rm-lanes--dragging .rg-c { outline: 1px dashed var(--line-strong); }
@media (max-width: 1180px) { .wf-cols--even { grid-template-columns: minmax(0, 1fr); } .rg .rg-r, .rg-h1 { grid-template-columns: 180px repeat(3, minmax(0, 1fr)); } .rg-w { display: none; } .rg .ge { grid-column: 2 / -1; display: flex; flex-wrap: wrap; gap: 6px 22px; padding: 0 0 0 12px; } .rg .rg-r--all { grid-template-columns: repeat(3, minmax(0, 1fr)); } .ways { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ways li:nth-child(3) { border-top: 1px solid var(--line); } }
@media (max-width: 760px) {
  .calm > section > .wf-card, .calm .wf-stack > section > .wf-card { padding: 18px; }
  .rg-r--h { display: none; } .rg { gap: 18px; } .rg-r { grid-template-columns: minmax(0, 1fr); gap: 8px; } .rg-g { padding: 0; } .rg-c--0 { display: none; } .rg-l { display: block; margin-bottom: 6px; color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 650; }
  /* As the wide rules above, so after them. */
  .rg .rg-r, .rg-h1 { grid-template-columns: minmax(0, 1fr); gap: 8px; } .rg .ge { grid-column: 1; gap: 6px 14px; padding: 0; } .rg-m { grid-column: 1; padding-left: 0; } .rg-c--all { grid-column: 1; padding: 0 0 0 30px; } .rg .rg-r--h { display: none; } .rg .rg-g { padding: 6px 0 0; } .rg-h1 ~ .rg-r .rg-g { padding-left: 0; } .rg-h1 ~ .rg-r { margin-left: 14px; }
  .rm-move > summary { width: 44px; height: 44px; margin: -10px -10px -10px 0; } .ef li > span:first-child { font-weight: 600; }
}
`;
