"""What a run loaded: the stylesheet of its lines, which the console pastes (admin/src/console/loaded-css.mjs).

The cards this file wrote are gone: a run's own list, RunLoaded and LoadedStates, is WorkRun's What it loaded (#1360), and a
project's, ProjectLoads, is WorkProjectSettingsCalm's What its runs load (#1709), drawn with the bundle's own rules. What is left is
what a run's page still draws its lines with. Run on its own it writes nothing."""

# The console never reads this folder at runtime, so the rules stand alone: no class of a card's sample page is named here.
LOADED_CSS = """
.ld-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.ld-st .ic { margin-top: 2px; }
.ld-st > span { min-width: 0; overflow-wrap: anywhere; }
.ld-st .code, .ld-v .code, .ld-more .code, .ld-foot .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.ld-top { display: block; margin-bottom: var(--space-4); font-size: 14px; }
.ld-top small { display: block; margin-top: 2px; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
/* A way to where a problem is fixed can name a host or a commit, and a button's own rule keeps it on one line whatever its width.
   Here it wraps, in a corner a second line fits. */
.ld-top .btn { height: auto; min-height: 30px; max-width: 100%; padding-block: 4px; border-radius: var(--radius-md); white-space: normal; overflow-wrap: anywhere; }
.ld-top .btn { margin: 2px 6px 2px 0; }
/* The record's names stand in the headline too: its target and flow. */
#p-headline { overflow-wrap: anywhere; }
/* "Completed, without its flow and with 2 failed extensions" is wider than a phone, and a badge's own rule holds it on one line. */
#p-headline .badge { height: auto; min-height: 24px; padding-block: 2px; white-space: normal; }
.ld-list { display: grid; gap: 12px; }
.ld-row { display: grid; grid-template-columns: 128px minmax(0, 1fr); gap: 2px 14px; align-items: baseline; font-size: 14px; line-height: 20px; }
.ld-k { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 650; color: var(--ink-muted); }
.ld-k .ic { flex: none; }
.ld-v { min-width: 0; color: var(--ink); overflow-wrap: anywhere; }
.ld-v b { font-weight: 650; overflow-wrap: anywhere; }
.ld-v small { display: block; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.ld-more { margin-top: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--line); }
.ld-more summary { cursor: pointer; font-size: 13px; color: var(--ink-muted); }
.ld-more .tbl-wrap { margin-top: var(--space-3); }
.ld-foot { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-4); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.ld-foot .ic { flex: none; margin-top: 2px; }
.ld-top .link, .ld-fold td { overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .ld-row { grid-template-columns: minmax(0, 1fr); }
  /* The bundle's stacked row is a shrinking column beside an auto one. A long name in the auto column takes the whole
     width and leaves the kind laid over it, so the kind gets its own line and the name the shrinking column. These
     select on .tbl--stack and name no card rule, because the console pastes this block beside the bundle alone. */
  .tbl--stack.ld-fold td:first-child { grid-column: 1 / -1; font-size: 12px; font-weight: 650; color: var(--ink-muted); }
  .tbl--stack.ld-fold .ld-fold__n { grid-column: 1; min-width: 0; overflow-wrap: anywhere; }
  .tbl--stack.ld-fold td:empty { display: none; }
}
"""
