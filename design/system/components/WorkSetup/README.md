Setup as a live checklist with a button on every step, the services, model sign-in, a first automation and a viewer's link.

**Planned (#1352).** Not built. One of the eight largest carry-over items, drawn whole because the owner decided on 9 Dec that they get cards before the builds start. Everything here is a person's, in the browser, with a preview and Confirm; a command is only ever a folded fallback.

**How a person uses it.**
- **Getting ready**: eight steps judged live from heartbeat and doctor, each with its button.
- **Services**: worker, receiver, egress proxy: install, start, stop, restart, each previewed; Run doctor.
- **Sign in to a model**: a write-only key with a check under a cent, ChatGPT, a Claude subscription.
- **A first automation** from a recipe, with its diff.
- **Add a viewer**: a private link for 60 seconds.

**Panels.** `p-wsu-list`, `p-wsu-services`, `p-wsu-model`, `p-wsu-first`, `p-wsu-viewer`.

**The server provides.** Each host's heartbeat and doctor, service units (`setup-actions.mjs`), provider keys, recipes, viewer links.

**Why it works this way.** It keeps SetupScreen and SetupLogin whole; every step is a button, the terminal way folded.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
