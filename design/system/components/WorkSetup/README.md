Setup as a live checklist with a button on every step, the services, model sign-in, a first automation and a viewer's link.

**Built by #1365, part of #1352**, at `/setup`. As built: a provider key is saved without a paid check, and doctor and the first run say whether it works; the services table names every part of the deployment, with Uninstall for the two services this page installs; the GitHub App (#1265) and the Assistant stand on the page as cards of their own; What happens next leads the first automation once one is on; and a step another machine's doctor judged is asked of that machine, or said to be done there.

**How a person uses it.**
- **Getting ready**: eight steps judged live from heartbeat and doctor, each with its button.
- **Services**: worker, receiver, egress proxy: install, start, stop, restart and uninstall, each previewed with the service file; Run doctor.
- **Sign in to a model**: a write-only key with a check under a cent, ChatGPT, a Claude subscription.
- **A first automation** from a recipe, with its diff.
- **Add a viewer**: a private link for 60 seconds.

**Panels.** `p-wsu-list`, `p-wsu-services`, `p-wsu-model`, `p-wsu-first`, `p-wsu-viewer`.

**The server provides.** Each host's heartbeat and doctor, service units (`setup-actions.mjs`), provider keys, recipes, viewer links.

**Why it works this way.** It keeps the old setup pages whole; every step is a button, the terminal way folded.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
