The preview-and-confirm bar every write goes through: what changes, what it holds, who may act, and every state from previewing to done with Undo.

**Built (#1356).** In the console on every page, light and dark, as this card draws it. Everything here is a person's, in the browser, with a preview and Confirm; a command is only ever a folded fallback.

**How a person uses it.**
- **The bar**: what happens, what it holds (a slot, the dollars per window), Undo, who may act (above the bar, as on every preview) and the audit name, Confirm with its expiry.
- **A bulk preview**: one line per job, what is left out, the total held.
- **What it holds**, in each case: a cap, zero-rated, a subscription, a pool not drawn yet, the model a run keeps, no cap, No limit (#1456), not known, a setting that does not parse. No limit lifts only the automation's own dollar cap and turn limit: where the deployment sets a cap for one run (`PI_MAX_COST_USD`) the run holds that, and the line says so; where it sets none, a run that any dollar window applies to (the deployment's, or a row for its repository, its project or a model) is refused before it starts, since a window needs a cap to hold, and only a run with no window goes on without one. Either way the line names what can still stop the run. An always-on automation, a review and a follow-up never have No limit: nobody presses for those, so they keep a number (30 turns where nothing else is set).
- **Every state**: previewing, no change, refused, this console cannot take it, the preview failed, the confirmation cannot be used (expired, another sign-in or action), changed since, Valkey not reached, the fleet did not answer, the audit log not written, could not be made, did not finish, partly done with Reload, no answer, signed out, done with Undo.
- **Who may act**: an agent alone, a person confirms for an agent, a person only or on the fleet chat's card, a person only.

**Panels.** `p-wcf-bar`, `p-wcf-bulk`, `p-wcf-holds`, `p-wcf-who`, `p-wcf-states`.

**The server provides.** Each action's preview, ticket and audit row (`actions.mjs`, `confirm-view.mjs`), the reserve, the action policy.

**Why it works this way.** It keeps ConfirmStates whole, in the shell. Every page's writes use it.

**Changed for #1456.** No limit read as no dollar cap at all. The owner decided on 15 Dec that the deployment's cap still applies where it is set, so the line names it and what it holds, and a second line says what happens where there is none. The line for No per-job cap said that no dollar window can hold anything for the run, which is the console's line today (`reserveText`); the worker refuses such a run where a window applies, so the card says that now.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
