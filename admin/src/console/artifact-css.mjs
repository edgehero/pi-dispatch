/**
 * Issue #1192: a file's pin beside it on a run's page and a resident's. The page that shows a kept file (`/runs/kept`) is
 * the WorkKeptPage card's since issue #1360, whose rules are bundle.css's.
 */

/** Pinned and Pin beside a file on a run's page and a resident's (the ArtifactStates card's "Where Pin sits"). */
export const PINNED_CSS = `
.ap-pinned { display: inline-flex; align-items: center; gap: 4px; color: var(--ok-ink); font-size: 12px; font-weight: 650; }
td .act, .rowpill .act { display: inline-flex; vertical-align: middle; }
`;
