Models shows scoped model roles, ordered fallbacks, configured cooldowns, prices, dollar windows, doctor proposals and retained canaries. A person reviews every role edit; the page starts no run.

**How a person uses it.**
- **Banners first.** Doctor's capped Radius warning and pickup conflicts name their fix before the role map.
- **Model roles.** Default roles, then project overrides, with the primary, ordered fallbacks, skipped unpriced fallbacks, linked trigger row numbers and flows. Role names are free, with at most sixteen per scope. Phone tables stack each field across the full card width with its label on a separate line. Repository-agent declarations are not readable here.
- **Edit a role.** An operator reviews modelRoles in the triggers file, the exact diff, affected trigger rows, a confirm and an inverse undo. Nothing runs now; recovery keeps its model. Removing an override reveals a default where one exists.
- **Cooling down.** Configured models show kind and UTC end only. Roles with no fallback still start on their primary. The first candidate is ordered by price and cooldown only; credentials, egress, dollar windows and endpoint availability still decide pickup; waiters and recent fallback runs are linked.
- **Random model pools** (`p-model-pools`, #1108). Each reviewed pool in its own table, each candidate with its check line: whether it can run, by the free read of its key's budget that doctor makes where the provider has one (ModelPoolChecks), or Not checked. The reviewed trigger pool and observed blockers are shown, with no predicted next candidate and no random draw on read. Recent records link the actual chosen model and subscription-limit reselection reason. Unknown subscription availability stays unknown. A waiting job shows its earliest observed reset, or Reset time unknown; the worker polling instant is separate.
- **Models in use.** Primary, fallback and trigger models show provider, failover price status, applicable dollar windows, spend, cap and state, including a trigger-policy refusal. Unknown amounts are not zero.
- **Subscription quota.** Safe account observations show freshness, chosen five-hour and seven-day monitoring focus, resets and extra usage separately from deployment dollar caps. Available and unknown account observations follow that focus; known exhausted windows always remain visible and still apply at pickup. Scoped and other provider window types remain visible because they have no selectable policy token. Unknown and stale quota never imply zero usage or a usable account. Only a writable operator gets host-terminal usage or explicit trial commands.
- **Proposals and canaries.** Doctor labels per host and comparisons rebuilt from retained candidate and source records show cost per run, completion, turns and tokens with coverage. Adopt fills the form with explicit scope selection. Run more is a host command for one flow and at most ten runs, warning that its deployment lease holds every other start.

**Panels.** `p-model-problems`, `p-roles`, `p-model-pools`, `p-cooldowns`, `p-models`, `p-subscription-quota`, `p-proposals`.

**The server provides.**
- The triggers-file role map and effective trigger associations, with source availability.
- Configured cooldowns, current waiters and retained fallback records, never provider text or a start time.
- Per-model failover price status and applicable dollar window counters.
- Doctor proposal labels per host and bounded retained canary/source metrics, including partial coverage and the exclusion of incomplete or unmetered costs from exact averages.

**Who sees what.** Viewers and agents read every factual panel. Only an operator on a writable console sees Edit, role forms, Adopt or a command. The page is drawn once; Reload refreshes it. JavaScript is required for preview and confirm, never for facts and navigation.

**Why it works this way.** Models change only after a person reviews the triggers-file diff. A read tool exposes the same facts and cannot mutate roles. Canary observations are not adoption or a new run, and missing history is not a zero-cost success.

**Fixture note.** Models, counts and money are sample data. This card preserves the Pulse components while using the contracts implemented by #773; it does not claim a Radius gateway or a subscription bypass.
