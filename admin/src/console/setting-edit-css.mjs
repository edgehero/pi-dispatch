/**
 * Settings that open where they stand (`panels/setting-edit.mjs`): the edit cards' own rules, which bundle.css has none of, as they stand
 * in `design/tools/gen_work30.py`, and after them the console's own, for a line that opens in place, for a line's form of its own, and for the
 * page whose one form stands apart from its fields (an automation's Edit tab). A page adds this to its own rules.
 */
export const SETTING_EDIT_CSS = `
.ew-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; } .ew-top .wf-box { width: 240px; } .sets .vh + small { margin-left: auto; } .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.ew-f { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; } .ew-f > .field { align-content: start; } .ew-f--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: end; } .ew-u { display: flex; align-items: center; gap: 10px; color: var(--ink-muted); font-size: 13.5px; }
.ew-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 18px; border-radius: 18px; background: var(--surface-2); } .ew-bar > span { flex: 1 1 260px; font-size: 14.5px; line-height: 20px; } .ew-bar small { display: block; color: var(--ink-muted); font-size: 13px; }
@media (max-width: 760px) { .ew-f--3 { grid-template-columns: minmax(0, 1fr); gap: 16px; } .ew-top .wf-box { width: 100%; } .ew-top { gap: 8px; } .wae-calm .wh { gap: 8px; } }
.field__label { font-size: 12px; font-weight: 650; color: var(--ink-muted); }
.sets > li > details > summary { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 20px 9px 0; color: var(--ink); font-size: 14px; line-height: 20px; list-style: none; cursor: pointer; }
.sets > li > details > summary::-webkit-details-marker { display: none; }
.sets > li > details > summary::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.sets > li > details[open] > summary::after { margin-top: -6px; transform: rotate(135deg); }
.sets > li > details > summary > span { flex: none; max-width: 60%; }
.sets > li > details > summary:hover > span { text-decoration: underline; text-underline-offset: 3px; }
.sets > li > details > summary > b { font-weight: 650; text-align: right; }
.sets > li > details > summary > b, .sets > li > details > summary > small, .sets > li > div > b, .sets > li > div > small { min-width: 0; overflow-wrap: anywhere; }
.sets .set-b small { text-align: left; }
.sets [hidden] { display: none; }
.sets [data-setting-moved] > summary > span::before { content: ""; display: inline-block; width: 8px; height: 8px; margin-right: 8px; border-radius: 50%; background: var(--running); vertical-align: 1px; }
.sets .set-b { position: static; display: grid; gap: 14px; justify-content: stretch; justify-items: start; padding: 4px 0 18px; }
.set-b > * { width: 100%; }
.set-b > .btn { width: auto; }
.set-b .ew-u { width: 100%; }
.set-b .ew-u > .input, .set-b .ew-u > .select, .set-b .ew-u > .textarea { flex: 1 1 0; min-width: 0; }
.set-ro { min-width: 0; margin: 0; padding: 0; border: 0; }
.set-bar { position: sticky; bottom: 12px; z-index: 2; box-shadow: 0 0 0 1px var(--line), 0 8px 28px rgba(0, 0, 0, .14); }
.set-bar [data-setting-words], .set-bar [data-setting-then] { overflow-wrap: anywhere; }
@media (max-width: 760px) { .set-bar { bottom: 74px; } .set-bar .btn.btn--primary { flex: 1 1 auto; order: 0; } .sets > li > details > summary { padding-block: 6px; } .set-b .ew-f { grid-template-columns: minmax(0, 1fr); } }
.wae-own { display: grid; gap: 14px; justify-items: start; } .wae-own > * { width: 100%; } .wae-own > .btn { width: auto; } .set-b > div:empty { display: none; }
/* New automation: what saving it does stays in sight beside the form, until its preview opens under it. */
@media (min-width: 1100px) { .anw > .nt-l:last-child { position: sticky; top: 18px; } .anw > .nt-l:last-child:has(#wae-new-at + *) { position: static; } }
.anw .sp__s { align-content: start; } .calm > .anw section, .calm:has(> .anw) > section, .anw-own > section { margin-bottom: 0; } .anw [data-trigger-kind] > * + * { margin-top: 14px; }
.wae-calm > #p-waec-bar, #p-waec-bar > form { display: contents; } .wae-calm > section[hidden] { display: none; }
.ew-p > b { min-width: 0; overflow-wrap: anywhere; } .ew-p { display: grid; grid-template-columns: fit-content(60%) minmax(0, 1fr); gap: 14px; align-items: center; margin: 0; padding: 4px 0 12px; border-bottom: 1px solid var(--line); color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; } .set-b, .set-b form, .set-b .field, .set-b .select { min-width: 0; max-width: 100%; } .ew-p > .code { justify-self: end; overflow-wrap: anywhere; }
#p-waec-top { display: grid; gap: 10px; } .wae-calm .wf-stack > section { display: grid; min-width: 0; }
.ew-top .chip { border: 0; cursor: pointer; font-family: inherit; } .ew-top .chip:not(.chip--on) { color: var(--ink-muted); }
.ew-top > [data-lines-none] { flex: 1 0 100%; margin: 0; }
`;
