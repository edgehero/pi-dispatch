/**
 * Issue #1192: a kept file opened inside the console (`/runs/kept`). Its rules are the ArtifactPage card's own, copied
 * intact from design/tools/gen_artifact_pages.py (console-artifact-page.test.mjs holds each one to the published card),
 * then the few the console's own frame needs beside them: the card draws the kept page as markup of its own, where the
 * console draws a real `<iframe>`, which has no height until it is given one.
 */

/** The card's rules, as gen_artifact_pages.py writes them. */
export const ARTIFACT_DESIGN_CSS = `
.ap-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.ap-st .ic { margin-top: 2px; flex: none; }
.ap-st > span { min-width: 0; overflow-wrap: anywhere; }
.ap-frame { border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line-strong); overflow: hidden; background: var(--surface); }
.ap-frame__l { display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-bottom: 1px solid var(--line); background: var(--surface-2); font-size: 12px; color: var(--ink-muted); }
.ap-frame__l .code { white-space: normal; overflow-wrap: anywhere; }
.ap-frame__in { overflow: hidden; }
.ap-strip { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px 14px; margin-bottom: var(--space-4); padding: 12px 16px; border-radius: var(--radius-md); background: var(--surface); font-size: 13px; line-height: 19px; }
.ap-img { display: block; width: 100%; max-width: 240px; height: auto; }
.ap-gone { padding: 10px 0; font-size: 13px; }
.ap-ask { display: inline-flex; gap: 6px; align-items: flex-start; color: var(--attention-ink); }
.ap-ask .ic { margin-top: 2px; flex: none; }
.ap-ro { box-shadow: inset 0 0 0 1px var(--line-strong); }
.ap-pinned { display: inline-flex; align-items: center; gap: 4px; color: var(--ok-ink); font-size: 12px; font-weight: 650; }
`;

/** Issue #1192: Overview's Pinned row, the OverviewPins card's own rules (the same generator's), then the frame's. */
export const PINS_DESIGN_CSS = `
.ap-pins { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.ap-pin { display: grid; grid-template-rows: auto 1fr auto; gap: 10px; min-width: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); }
.ap-pin__h { display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; min-width: 0; font-size: 13px; }
.ap-pin__h .ic { color: var(--ink-muted); }
.ap-pin__w { font-size: 12px; color: var(--ink-muted); }
.ap-pin__b { min-width: 0; }
.ap-pin__f { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--ink-muted); }
.ap-pin__f > span:first-child { flex: 1; min-width: 160px; }
.ap-pin__a { display: inline-flex; gap: 6px; }
.ap-img { display: block; width: 100%; max-width: 240px; height: auto; }
.ap-gone { padding: 10px 0; font-size: 13px; }
.ap-frame { border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line-strong); overflow: hidden; background: var(--surface); }
.ap-frame__in { overflow: hidden; }
.ap-frame__in[data-h="pin"] { height: 150px; }
.ap-pin .ap-frame { box-shadow: inset 0 0 0 1px var(--line); }
`;

/** The console's own for a pin: its frame fills the card's 150 pixels; on a phone the pins stack. */
const PINS_OWN_CSS = `
.ap-frame__if--pin { display: block; width: 100%; height: 150px; border: 0; background: #fff; }
.ap-pin__a .act { display: inline-flex; }
@media (max-width: 760px) { .ap-pins { grid-template-columns: minmax(0, 1fr); } }
`;

export const PINS_CSS = `${PINS_DESIGN_CSS}${PINS_OWN_CSS}`;

/** Pinned and Pin beside a file on a run's page and a resident's (the ArtifactStates card's "Where Pin sits"). */
export const PINNED_CSS = `
.ap-pinned { display: inline-flex; align-items: center; gap: 4px; color: var(--ok-ink); font-size: 12px; font-weight: 650; }
td .act, .rowpill .act { display: inline-flex; vertical-align: middle; }
`;

/**
 * The console's own: the frame fills its box at a height a page of a report reads in, white as a browser draws a page
 * that sets no colour of its own (a kept page keeps its own look; the console draws nothing inside it), and an image is
 * drawn at its own width up to the card's.
 */
const ARTIFACT_OWN_CSS = `
.ap-frame__if { display: block; width: 100%; height: 72vh; min-height: 360px; border: 0; background: #fff; }
.ap-img--page { max-width: 100%; }
.ap-dl { display: inline-flex; align-items: center; gap: 6px; }
[data-artifact-ask], [data-artifact-ask] + #confirm-slot { margin-bottom: var(--space-4); }
`;

export const ARTIFACT_CSS = `${ARTIFACT_DESIGN_CSS}${ARTIFACT_OWN_CSS}`;
