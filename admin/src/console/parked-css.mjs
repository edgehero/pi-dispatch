/**
 * The run page's Question card's own parts (`kit.mjs` `questionWithdrawForm`, `panels/run.mjs` `runQuestion`), unscoped as
 * written: `run-css.mjs` serves them under `body[data-page="run"]`. A string module for `style.mjs`'s reason. The question
 * card they came from drew a waiting run on its own page; a request stands there whole now, as on its task (issue #1357).
 *
 * The question as the skill handed it over stands on the parked tint and breaks anywhere; a form is a grid, its buttons one
 * row that wraps.
 */
export const QCARD_CSS = `
.qcard__body{padding:12px 14px;border-radius:var(--radius-md);background:var(--parked-tint);color:var(--ink);font-size:14px;line-height:20px;overflow-wrap:anywhere}
.qform{display:grid;gap:var(--space-3);min-width:0}
.qform__act{display:flex;flex-wrap:wrap;gap:6px}
.qform__act>.btn{max-width:100%}
`;
