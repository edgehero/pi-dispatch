/**
 * A machine and its disk, drawn calm (issue #1715): the WorkHostCalm and WorkDiskCalm cards' own rules, which bundle.css has none of. A
 * machine's page has Fleet's as well (`fleet-css.mjs`), for its slots are the same tiles. The disk's scale is drawn as one picture here,
 * for its marks and its free space are a machine's own and no page has a style in its markup.
 */
export const HOST_CSS = `
.wha-none { background: none; }
.dk .wdk-n { margin-bottom: 10px; }
.dk .wdk-keep { fill: var(--ink); }
.dk .wdk-may { fill: var(--ink-muted); opacity: .55; }
.dk .wdk-other { fill: var(--surface-3); }
.dk .wdk-dot--keep { background: var(--ink); }
.dk .wdk-dot--may { background: var(--ink-muted); opacity: .55; box-shadow: none; }
.dk .wdk-dot--other { background: var(--surface-3); }
.dk .wdk-key { margin-bottom: 0; }
.dk + .dk { margin-top: 18px; }
.hs { display: flex; flex-wrap: wrap; gap: 4px 26px; margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 24px; }
.hs b { color: var(--ink); font-size: 19px; }
.hx { display: flex; justify-content: space-between; margin: 6px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.calm .hw { margin-top: 18px; }
.hp { display: grid; gap: 9px; margin: 18px 0 0; padding: 16px 0 0; border-top: 1px solid var(--line); list-style: none; }
.hp li { display: grid; grid-template-columns: fit-content(40%) minmax(0, 1fr) 62px; gap: 14px; align-items: center; font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.hp b { text-align: right; }
.hp .wf-ptag { justify-self: start; min-width: 0; white-space: normal; }
.hp .mb { display: block; width: 100%; }
.hp .mb__t { fill: var(--surface-3); }
.hp .mb__f--run { fill: var(--running); }
.sl-k { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin: 14px 0 0; color: var(--ink-muted); font-size: 12.5px; }
.sl-k span { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.sl-k i { width: 16px; height: 10px; border-radius: 3px; }
.dkr, .dkl { margin: 0; padding: 0; list-style: none; }
.dkr { margin-top: 18px; }
.dkr li { display: grid; grid-template-columns: 240px minmax(0, 1fr) 96px; gap: 20px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); font-size: 14.5px; line-height: 20px; }
.dkr b { font-weight: 600; }
.dkr small { display: block; color: var(--ink-muted); font-weight: 450; font-size: 13px; line-height: 18px; }
.dkr svg { display: block; }
.dkr span { text-align: right; }
.dkr-k, .dkr-k2 { fill: var(--ink); background: var(--ink); }
.dkr-m { fill: var(--ink-muted); opacity: .55; }
.dkr-k3 { background: var(--ink-muted); opacity: .55; }
.dkr-k1 { background: var(--surface-3); }
.dkg { display: block; margin: 10px 0 14px; overflow: visible; }
.dkg-a { fill: var(--failed); }
.dkg-b { fill: var(--attention); }
.dkg-c { fill: var(--ok); }
.dkg-n { fill: var(--ink); font-size: 14px; font-weight: 700; }
.dkg-l { stroke: var(--ink); stroke-width: 2; }
.dkg-x { fill: var(--ink-muted); font-size: 12.5px; }
.dkl--a i { background: var(--failed); }
.dkl--b i { background: var(--attention); }
.dkl--c i { background: var(--ok); }
.dkl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px; }
.dkl li { display: flex; gap: 11px; font-size: 14.5px; line-height: 20px; }
.dkl i { flex: none; width: 12px; height: 12px; margin-top: 4px; border-radius: 4px; }
.dkl b { font-weight: 600; }
.dkl small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.sets b, .sets small { min-width: 0; overflow-wrap: anywhere; }
.fl { margin: 0; padding: 0; list-style: none; max-width: 720px; }
.fl li { position: relative; display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 18px; padding-bottom: 26px; }
.fl li:last-child { padding-bottom: 0; }
.fl li:not(:last-child)::before { content: ""; position: absolute; left: 16px; top: 36px; bottom: 2px; width: 2px; background: var(--line); }
.fl > li > i { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 50%; font-style: normal; font-weight: 700; font-size: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); color: var(--ink-muted); }
.fl h3 { margin: 5px 0 4px; font-size: 17px; line-height: 23px; color: var(--ink-muted); }
.fl p { margin: 0 0 10px; color: var(--ink-muted); font-size: 14.5px; line-height: 21px; overflow-wrap: anywhere; }
#p-whrc-retire .fl li { padding-bottom: 14px; }
#p-whrc-retire .fl { margin-bottom: 16px; }
#p-whrc-rename .field { max-width: 300px; }
.up { margin: 0; padding: 0; list-style: none; }
.up li { display: grid; grid-template-columns: minmax(90px, auto) 130px minmax(0, 1fr) 210px; gap: 20px; align-items: center; padding: 14px 0; font-size: 15px; }
.up li + li { border-top: 1px solid var(--line); }
.up a { color: var(--ink); text-decoration: none; overflow-wrap: anywhere; }
.up a:hover { text-decoration: underline; text-underline-offset: 3px; }
.up small, .up-v { color: var(--ink-muted); font-size: 13.5px; }
.up svg { display: block; }
.up--done .up-f { fill: var(--ok); }
.up--now .up-f { fill: var(--running); }
.up--bad .up-f { fill: var(--failed); }
.up--bad small { color: var(--failed-ink); }
@media (max-width: 760px) {
  .up li { grid-template-columns: 70px minmax(0, 1fr); gap: 6px 12px; }
  .up svg, .up small { grid-column: 1 / -1; }
  .dkr li { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; }
  .dkr svg { grid-column: 1 / -1; grid-row: 2; }
  .dkl { grid-template-columns: minmax(0, 1fr); gap: 12px; }
}
`;
