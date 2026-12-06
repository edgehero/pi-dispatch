/**
 * Issue #1193: the Starters pages (`/automation/starters`, `/automation/starters/<name>`), the StarterGallery and StarterApply cards. A grid of
 * starters that folds to one column, a README's text in the card's own rhythm, and the apply form's parts as a list of
 * checks that wraps at any width.
 */
export const STARTERS_CSS = `
.st-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--space-4); }
.st-card { display: grid; gap: 6px; align-content: start; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); min-width: 0; }
.st-card h3 { margin: 0; font-size: 15px; line-height: 20px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.st-card p { margin: 0; font-size: 13px; line-height: 19px; }
.st-money { font-weight: 650; }
.st-readme { display: grid; gap: 10px; font-size: 14px; line-height: 21px; min-width: 0; overflow-wrap: anywhere; }
.st-readme p, .st-readme ul { margin: 0; }
.st-readme ul { padding-left: 20px; display: grid; gap: 4px; }
.st-h { margin: 6px 0 0; }
.st-pre { margin: 0; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12.5px; line-height: 18px; overflow-x: auto; white-space: pre; }
.st-form { display: grid; gap: var(--space-3); }
.st-parts { display: flex; flex-wrap: wrap; gap: 6px 14px; border: 0; padding: 0; margin: 0; }
.st-parts legend { font-weight: 650; padding: 0; margin-bottom: 4px; }
.st-files { margin: 0; padding-left: 18px; display: grid; gap: 2px; font-size: 12.5px; overflow-wrap: anywhere; }
`;

/** Issue #1193: setup's way in (`setupWay`), beside the setup card's own rules, which are copied from its generator. */
export const SETUP_WAY_CSS = `
.sw-steps { display: flex; flex-wrap: wrap; gap: 6px 18px; list-style: none; margin: 0 0 10px; padding: 0; font-size: 13px; }
.sw-steps li { display: flex; align-items: center; gap: 6px; color: var(--ink-muted); }
.sw-steps .sw-done { color: var(--ok-ink); }
.sw-steps .sw-now { color: var(--ink); font-weight: 650; }
.sw-form { display: grid; gap: var(--space-3); max-width: 520px; }
.sw-list { margin: 0; padding-left: 18px; }
`;
