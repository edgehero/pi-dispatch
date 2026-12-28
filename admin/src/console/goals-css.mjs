/**
 * The rules of the goals' two pages (issue #1674): the WorkGoals and WorkGoalPage cards' own, which bundle.css has none of. Each page's rules are confined to it
 * (`pageCss`), so the names the cards share with the roadmap's timeline (`.gt-`) are this page's alone here.
 */
/** What a change does to each goal's slack, a line a goal: under pi's proposal and under a move on the Roadmap. */
const EFFECT_CSS = `.ef { display: grid; gap: 9px; align-content: start; margin: 0; padding: 0; list-style: none; }
.ef li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 0 8px; align-items: center; font-size: 14px; line-height: 20px; } .ef li > span:first-child { overflow-wrap: anywhere; } .ef .ic { color: var(--ink-faint); } .ef li > span:nth-child(2), .ef small { color: var(--ink-muted); } .ef b { color: var(--tone-ink); } .ef small { grid-column: 1 / -1; font-size: 12.5px; line-height: 17px; }
.ef-l { display: inline-flex; flex-wrap: wrap; gap: 0 8px; align-items: center; vertical-align: top; } .ef-l > b { overflow-wrap: anywhere; } .ef-l > b:last-child { color: var(--tone-ink); }
@media (max-width: 760px) { .ef li { grid-template-columns: auto auto minmax(0, 1fr); } .ef li > span:first-child { grid-column: 1 / -1; } }`;
export const GOALS_CSS = `
.calm { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; min-width: 0; }
.calm .wf-card { padding: 24px; } .calm .wf-cols { align-items: stretch; } .calm .wf-cols > .wf-stack { align-content: stretch; }
.wf-cols--even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.calm-lead { margin: -8px 0 0; max-width: 70ch; font-size: 15.5px; line-height: 23px; }
.gl-pick { display: flex; flex-wrap: wrap; gap: 8px; } .gl-pick a.chip { color: var(--ink-muted); text-decoration: none; } .gl-pick a.chip--on { background: var(--ink); color: var(--surface); }
.ask1 { display: grid; gap: 12px; } .ask1 p { margin: 0; } .ask1__q { font-size: 21px; line-height: 28px; font-weight: 750; text-wrap: balance; } .ask1__w { display: flex; align-items: center; gap: 8px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.cl { display: grid; margin: 0; padding: 0; list-style: none; } .cl li { border-top: 1px solid var(--line); } .wf-card__h + .cl li:first-child, .pg-say + .cl li:first-child { border-top: 0; }
.cl a { display: flex; align-items: center; gap: 12px; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .cl a > span:nth-child(2) { flex: 1; min-width: 0; font-weight: 600; overflow-wrap: anywhere; } .cl small { display: inline-flex; align-items: center; gap: 10px; color: var(--ink-muted); font-size: 13px; }
.cl-more { color: var(--ink-muted); font-size: 13.5px; line-height: 20px; }
.cl a::after, .ways a::after, .way li > a::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.gl-row { position: relative; } .gl-row.gl-row { padding-right: 24px; } .gl-row::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.cl a:hover > span, .ways a:hover b, .gl-row:hover b, .ha a:hover b { text-decoration: underline; text-underline-offset: 3px; }
.ways { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 32px; margin: 0; padding: 0; list-style: none; } .ways li { border-top: 1px solid var(--line); } .ways li:nth-child(-n + 3) { border-top: 0; }
.ways a, .ways li > div { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .ways span { flex: 1; min-width: 0; overflow-wrap: anywhere; } .ways b { font-weight: 600; } .ways small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ways .ic { flex: none; margin-top: 2px; }
.way { display: grid; margin: 0; padding: 0; list-style: none; } .way li { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; align-items: center; } .way li + li:not(:last-child) { border-top: 1px solid var(--line); }
.way a { display: flex; align-items: center; gap: 12px; min-width: 0; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; } .way a span { display: grid; flex: 1; min-width: 0; overflow-wrap: anywhere; } .way small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.way li > svg { display: block; width: 100%; overflow: visible; } .way text { font-size: 12px; fill: var(--ink-muted); } .way .way-t { font-weight: 700; fill: var(--ink); } .way-l b { color: var(--ink-muted); font-size: 12.5px; line-height: 22px; } .way .way-l + li { border-top: 0; }
.way-g { stroke: var(--line); stroke-width: 1; } .way-n { stroke: var(--running); stroke-width: 2; } .way-day { stroke: var(--ok); stroke-width: 2; }
.way-b, .way-b--work { fill: var(--running); } .way-b--you { fill: var(--parked); } .way-b--line { fill: var(--line-strong); }
.gl-m--line { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
@media (max-width: 1180px) { .wf-cols--even { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .calm, .calm .wf-cols, .calm .wf-stack { gap: 12px; } .calm .wf-card { padding: 18px; }
  .ways { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 18px; } .ways li:nth-child(3) { border-top: 1px solid var(--line); } .ways a, .ways li > div { gap: 9px; padding: 7px 0; font-size: 14px; line-height: 19px; }
  .way li { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 8px 0; } .way li > svg { height: 26px; } .way .way-l { padding: 10px 0 0; } .way .way-l > svg { display: none; } .way .way-b, .way-b--work { transform: translateY(-9px); } .way .way-w { display: none; }
}
.gl-m--line { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.gl-m { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 8px; color: var(--tone-ink); background: var(--tone-tint); } .gl-m--work { background: var(--tone-tint); }
.gl-m--reached, .gl-m--you { background: var(--tone); color: var(--on-tone); }
.gl-m--no { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.gl-ms { display: inline-flex; gap: 4px; }
.gl-rows, .gm ul, .gm-list, .gm-list ul { margin: 0; padding: 0; list-style: none; }
.gl-rows > li + li { border-top: 1px solid var(--line); }
.gl-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; align-items: center; padding: 14px 0; color: var(--ink); text-decoration: none; }
.gl-rows > li:first-child .gl-row { padding-top: 4px; } .gl-rows > li:last-child .gl-row { padding-bottom: 4px; }
.gl-row__n { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: 15px; line-height: 21px; }
.gl-row__n small, .gl-row__s { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.gl-row__s { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; } .gl-ps { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.gm { display: grid; grid-template-columns: minmax(0, 5fr) minmax(60px, 2fr) minmax(0, 4fr); }
.gm__l, .gm__r { display: grid; gap: 10px; }
.gm__r { grid-auto-rows: 1fr; }
.gm__x { display: block; width: 100%; overflow: visible; }
.gm-l { fill: none; stroke: var(--ink-faint); stroke-width: 2; vector-effect: non-scaling-stroke; }
.gm-l--reached { stroke: var(--ok); } .gm-l--work { stroke: var(--running); } .gm-l--you { stroke: var(--parked); stroke-width: 3; } .gm-l--no { stroke-dasharray: 4 5; }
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
.gt-x { display: block; width: 100%; overflow: visible; } .gt-x text { fill: var(--ink-muted); font-size: 12.5px; } .gt-m { stroke: var(--line); stroke-width: 1; } .gt-n { stroke: var(--running); stroke-width: 2; } .gt-b--work { fill: var(--running); opacity: .55; } .gt-b--you { fill: var(--parked); } .gt-b--late { fill: var(--failed); } .gt-b--reached { fill: var(--ok); } .gt-d { fill: none; stroke: var(--line-strong); stroke-width: 1.2; stroke-dasharray: 4 4; } .gt-f { fill: var(--ink); } .gt-f--late { fill: var(--failed); }
.gt-e circle, .gt-e--made circle, .gt-e--moved circle { fill: var(--surface); stroke: var(--ink-muted); stroke-width: 1.6; } .gt-e path { fill: none; stroke: var(--ink); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; } .gt-e--reached circle { fill: var(--ok); stroke: var(--surface); } .gt-e--reached path { stroke: var(--on-ok, var(--surface)); } .gt-e--back circle { fill: var(--failed); stroke: var(--surface); } .gt-e--back path { stroke: var(--surface); } .gt-e--you circle { fill: var(--parked); stroke: var(--surface); } .gt-e--you path { stroke: var(--surface); }
.gt-s { display: grid; justify-items: end; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; text-align: right; } .gt-s b { color: var(--ink); font-size: 14px; line-height: 18px; } .gt-s.tone-attention { color: var(--failed-ink, var(--attention-ink)); font-weight: 650; }
.gt-key { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 14px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .gt-key > span { display: inline-flex; align-items: center; gap: 6px; } .gt-key svg { overflow: visible; } .gt-kd { width: 3px; height: 14px; border-radius: 2px; background: var(--ink); } .gt-kn { width: 2px; height: 14px; background: var(--running); }
.gl-pick + .ha { margin-top: 8px; } .gl-pick .chip { border: 0; } .flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; } .ha a { position: relative; display: grid; grid-template-columns: 84px 24px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 8px 20px 8px 0; color: var(--ink); text-decoration: none; font-size: 14px; line-height: 19px; } .ha li + li { border-top: 1px solid var(--line); } .ha time { color: var(--ink-muted); font-size: 12.5px; font-variant-numeric: tabular-nums; } .ha small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ha em { max-width: 200px; color: var(--ink-muted); font-size: 13px; line-height: 17px; font-style: normal; text-align: right; } .ha b { font-weight: 600; }
.ha a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); } .gl-m--ev { background: var(--tone-tint); color: var(--tone-ink); }
.sk-b { fill: var(--running); opacity: .5; } .sk-b--low { fill: var(--parked); opacity: 1; } .gt-x .sk-t { fill: var(--ink); font-size: 13px; font-weight: 700; } .gt-x .sk-a { font-size: 12px; }
@media (max-width: 760px) { .gt > li { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 10px 0; } .gt > .gt-h { display: none; } .gt-r > .gt-x { grid-column: 1 / -1; grid-row: 2; } .gt-r--1, .gt-r--2 { padding: 4px 0; } .gt-r--1 .gt-a { padding-left: 16px; } .gt-r--2 .gt-a { padding-left: 32px; } .gt-r--1 .gt-t small, .gt-r--2 .gt-t small { display: none; } .ha a { grid-template-columns: 24px minmax(0, 1fr); gap: 2px 12px; } .ha time { grid-column: 2; grid-row: 1; } .ha i { grid-row: 1 / span 3; align-self: start; margin-top: 2px; } .ha em { grid-column: 2; grid-row: 1; justify-self: end; max-width: none; font-size: 12.5px; } .ha a > span { grid-column: 2; } }
.gt-g { display: flex; align-items: center; min-width: 0; } .gt-g .gt-a { flex: 1; } .gt-r--1 .gt-g { padding-left: 30px; } .gt-r--2 .gt-g { padding-left: 60px; } .gt-r--1 .gt-a.gt-a, .gt-r--2 .gt-a.gt-a { padding-left: 0; } a.gt-k { justify-content: center; width: 24px; height: 24px; margin: 0 2px 0 -8px; border-radius: 8px; } a.gt-k:hover { background: var(--surface-2); }
.gt-b--no { fill: var(--line-strong); } .gt-t b { overflow-wrap: anywhere; } .gl-m--late { background: var(--tone); color: var(--on-tone); } .gm-n.gm-n { height: auto; min-height: 56px; } .gm-l--late { stroke: var(--failed); stroke-width: 3; } .gm__x { height: 0; min-height: 100%; } .gm__l { grid-auto-rows: 1fr; align-items: center; } .calm > .wf-cols--even { grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); } .calm .wf-cols > .wf-stack:has(> section:empty) { display: none; } .ha time { white-space: normal; } .flt .select { width: auto; max-width: 100%; }
.gl-side { display: grid; gap: 10px; margin: 0; } .ha b, .ha small { overflow-wrap: anywhere; } .ha li > a:not([href]) { padding-right: 0; } .ha li > a:not([href])::after { display: none; }
@media (max-width: 760px) { .gt-r--1 .gt-g { padding-left: 14px; } .gt-r--2 .gt-g { padding-left: 28px; } }
@media (max-width: 760px) { .ha em { grid-column: 2; grid-row: auto; justify-self: start; text-align: left; } }
.gpp { display: grid; margin: 0; padding: 0; list-style: none; } .gpp li { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; } .gpp li:first-child { border-top: 0; padding-top: 0; } .gpp li > :last-child { display: grid; min-width: 0; overflow-wrap: anywhere; } .gpp small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.bx { flex: none; appearance: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; margin: 0; border-radius: 6px; box-shadow: inset 0 0 0 1.5px var(--ink-faint); cursor: pointer; } .bx:checked { background: var(--primary); box-shadow: none; } .bx:checked::after { content: ""; width: 5px; height: 10px; margin-top: -3px; border: solid var(--on-primary); border-width: 0 2px 2px 0; transform: rotate(45deg); } .bx:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
#p-wgl-may td { white-space: normal; } #p-wgl-may td .act { display: inline-flex; margin-right: 6px; vertical-align: middle; } #p-wgl-tips .stt .wf-fold { margin-top: 4px; } #p-wgl-may .wf-h3 { margin: 8px 0 0; color: var(--ink); font-size: 15px; letter-spacing: 0; text-transform: none; } #p-wgl-proposal .ef { margin: 8px 0 16px; } #p-wgl-proposal .gpp { margin-bottom: 14px; }
${EFFECT_CSS}
`;

/**
 * The rules of a project's Roadmap by goal (issue #1674): the WorkRoadmapCalm card's own, and of the calm page's what it uses. Confined to the page (`pageCss`), and apart from the
 * goals pages' for their `.gt-` rules, which would draw over its timeline.
 */
export const ROADMAP_CSS = `
.calm { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; min-width: 0; }
.calm > section > .wf-card, .calm .wf-stack > section > .wf-card { padding: 24px; } .calm .wf-cols { align-items: stretch; } .calm .wf-cols > .wf-stack { align-content: stretch; }
.wf-cols--even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.rg-two > .wf-stack > section, .rg-two > .wf-stack > section > .wf-card { height: 100%; box-sizing: border-box; align-content: start; }
.rg-two:has(> .wf-stack > section:empty) { grid-template-columns: minmax(0, 1fr); } .rg-two > .wf-stack:has(> section:empty) { display: none; }
.rg-part { display: contents; } .rg-part > section:not(:target):not(:has(:target)) { display: none; } .rg-part > section { scroll-margin-top: 12px; }
.ask1 { display: grid; gap: 6px; } .ask1 p { margin: 0; } .ask1__s { font-size: 16.5px; line-height: 23px; font-weight: 700; overflow-wrap: anywhere; } .ask1__w { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ways { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 32px; margin: 0; padding: 0; list-style: none; } .ways li { border-top: 1px solid var(--line); } .ways li:nth-child(-n + 3) { border-top: 0; }
.ways a { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .ways span { flex: 1; min-width: 0; overflow-wrap: anywhere; } .ways b { font-weight: 600; } .ways small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ways .ic { flex: none; margin-top: 1px; color: var(--ink-muted); }
.ways a::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.ways a:hover b, .rg-g > a:hover b, .rg-h a:hover, a.rg-i:hover > span { text-decoration: underline; text-underline-offset: 3px; }
.gl-m { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 8px; color: var(--tone-ink); background: var(--tone-tint); }
.gl-m--you { background: var(--tone); color: var(--on-tone); } .gl-m--no { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); } .gl-m--line { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--tone-ink); }
.rg { display: grid; gap: 10px; } .rg-r { display: grid; grid-template-columns: 220px repeat(3, minmax(0, 1fr)); gap: 10px; } .rg-r--all { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.rg-r--h { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rg-r--h b { margin-right: 4px; color: var(--ink); font-size: 14.5px; } .rg-r--h > span { padding-left: 12px; }
.rg-g { display: grid; gap: 3px; align-content: start; justify-items: start; min-width: 0; padding: 12px 8px 12px 0; } .rg-g > a { color: var(--ink); text-decoration: none; } .rg-g b { font-size: 15px; line-height: 20px; overflow-wrap: anywhere; } .rg-g small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.rg-g .wf-ptag { max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; } .rg-h a { display: block; color: var(--ink-muted); overflow-wrap: anywhere; } .rg-say { margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; }
.rg-c { display: grid; align-content: start; min-width: 0; padding: 10px 12px; border-radius: 14px; background: var(--surface-2); } .rg-c--0 { box-sizing: border-box; background: none; border: 1px dashed var(--line); }
.rm-items { display: grid; gap: 9px; align-content: start; margin: 0; padding: 0; list-style: none; } .rg-c .rm-items { min-height: 20px; height: 100%; } .rg-l { display: none; } .rg-m { margin-top: 9px; font-size: 13px; }
.rm-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 4px; align-items: start; border-radius: 8px; } a.rg-i { display: flex; align-items: flex-start; gap: 9px; min-width: 0; color: var(--ink); font-size: 13.5px; line-height: 20px; font-weight: 600; text-decoration: none; } .rg-i > span { min-width: 0; overflow-wrap: anywhere; } .rg-i small { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 400; }
.rm-item .gl-m { width: 20px; height: 20px; border-radius: 6px; } .rm-item .gl-m--no, .rm-item .gl-m--line { background: var(--surface); }
.rm-item > .rm-move { padding: 0; background: none; border: 0; box-shadow: none; } .rm-move > summary { display: flex; align-items: center; justify-content: center; width: 24px; height: 20px; padding: 0; border-radius: 6px; color: var(--ink-faint); } .rm-move > summary:hover { color: var(--ink); background: var(--surface); } .rm-move > summary .ic { margin: 0; }
.rm-move:not([open]) > .wf-fold__b { overflow: auto; } .rm-item:has(> .rm-move[open]) { padding: 8px; background: var(--surface); } .rm-item > .rm-move[open] { display: contents; } .rm-move[open] > summary { grid-column: 2; grid-row: 1; } .rm-move[open]::details-content { display: contents; } .rm-move > .wf-fold__b { grid-column: 1 / -1; display: grid; gap: 8px; justify-items: start; min-width: 0; padding: 8px 0 0; font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.rm-move .wf-tag { max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; } .rm-move .act { max-width: 100%; } .rm-move select { max-width: 100%; }
${EFFECT_CSS}
.calm .wf-next small { font-size: 13px; line-height: 18px; } .calm .wf-next b { font-weight: 600; overflow-wrap: anywhere; }
.rm-lanes--dragging .rg-c { outline: 1px dashed var(--line-strong); }
@media (max-width: 1180px) { .wf-cols--even { grid-template-columns: minmax(0, 1fr); } .rg-r { grid-template-columns: 160px repeat(3, minmax(0, 1fr)); } .rg-r--all { grid-template-columns: repeat(3, minmax(0, 1fr)); } .ways { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ways li:nth-child(3) { border-top: 1px solid var(--line); } }
@media (max-width: 760px) {
  .calm, .calm .wf-cols, .calm .wf-stack { gap: 12px; } .calm > section > .wf-card, .calm .wf-stack > section > .wf-card { padding: 18px; }
  .ways { gap: 0 18px; } .ways small { display: none; } .ways a { gap: 9px; padding: 7px 0; font-size: 14px; line-height: 19px; }
  .rg-r--h { display: none; } .rg { gap: 18px; } .rg-r { grid-template-columns: minmax(0, 1fr); gap: 8px; } .rg-g { padding: 0; } .rg-c--0 { display: none; } .rg-l { display: block; margin-bottom: 6px; color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 650; }
  .rm-move > summary { width: 44px; height: 44px; margin: -10px -10px -10px 0; } .ef li > span:first-child { font-weight: 600; }
}
`;
