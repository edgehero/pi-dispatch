/**
 * The question card and its answer form (`kit.mjs` `questionCard`, `answerForm`), which a parked run's page draws, unscoped
 * as written: `run-css.mjs` serves them under `body[data-page="run"]`. A string module for `style.mjs`'s reason. The page
 * that first drew the card, the Parked inbox, is Tasks' Needs you now (issue #1357), which needs no rule of its own.
 *
 * The card is a grid of its rows; its first row the parked tile, "<id> asks" (the one part that gives way, its id a box of
 * its own that breaks anywhere only when it is wider than its line: a run id can be 200 characters) and the wait in the
 * parked ink at its right; the meta line wrapping, a target or a chain note breaking anywhere rather than widening the card;
 * the body on the parked tint; the form a grid, its buttons one row that wraps, Preview the answer taking the room Open run
 * leaves.
 */
export const QCARD_CSS = `
.qcard{display:grid;gap:var(--space-3);min-width:0}
.qcard__top{display:flex;align-items:center;gap:10px;min-width:0;font-size:15px}
.qcard__top>b{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.qcard__top .code{display:inline-block;max-width:100%;font-size:14px;font-weight:700;white-space:normal;overflow-wrap:anywhere}
.qcard__wait{flex:none;font-size:12px;font-weight:700;color:var(--parked-ink)}
.qcard__meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;font-size:12px;color:var(--ink-muted)}
.qcard__meta>*{min-width:0;overflow-wrap:anywhere}
.qcard__body{padding:12px 14px;border-radius:var(--radius-md);background:var(--parked-tint);color:var(--ink);font-size:14px;line-height:20px;overflow-wrap:anywhere}
.qform{display:grid;gap:var(--space-3);min-width:0}
.qform__act{display:flex;flex-wrap:wrap;gap:6px}
.qform__act>.btn{max-width:100%}
.qform__act>.btn--answer{flex:1 1 auto}
`;
