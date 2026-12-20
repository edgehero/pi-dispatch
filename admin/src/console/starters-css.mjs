/**
 * Issue #1193's stylesheet of the Starters pages went with issue #1359: they draw the WorkAutomations card's parts, every rule in
 * bundle.css. What stays is setup's way in.
 */
/** Issue #1193: setup's way in (`setupWay`), beside the setup card's own rules, which are copied from its generator. */
export const SETUP_WAY_CSS = `
.sw-steps { display: flex; flex-wrap: wrap; gap: 6px 18px; list-style: none; margin: 0 0 10px; padding: 0; font-size: 13px; }
.sw-steps li { display: flex; align-items: center; gap: 6px; color: var(--ink-muted); }
.sw-steps .sw-done { color: var(--ok-ink); }
.sw-steps .sw-now { color: var(--ink); font-weight: 650; }
.sw-form { display: grid; gap: var(--space-3); max-width: 520px; }
.sw-list { margin: 0; padding-left: 18px; }
`;
