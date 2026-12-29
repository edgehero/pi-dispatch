Settings > Defaults for every job, calm: what does a job get, and when does nothing start?

**Built (#1722, part of #1675).** It took the place of WorkSettingsEdit, on an address of its own, `/settings/defaults`. A window has no name of its own yet, so its line says what it holds: Quiet hours and Release freeze are not there. The form of a change opens right under the choice of a machine, and its Undo stands where the change was made.

**How a person uses it.**
- **A job**, and **All jobs together**: each setting is a line with its name in words. Bold is set here. Grey comes from pi-dispatch.
- **One machine at a time**, since each has its own. Apply to every machine is in the preview of a change.
- **When nothing starts**: quiet hours, the weekend, a freeze.
- **Limits of their own**: a project, a repository or a folder that has less or more.
- Search finds a setting by its name in the file too, such as maxTurns.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wdfc-job`, `p-wdfc-day`, `p-wdfc-quiet`, `p-wdfc-own`, `p-wdfc-rest`, `p-wdfc-xchange`, `p-wdfc-xall`, `p-wdfc-xwin`, `p-wdfc-xlim`, `p-wdfc-xdone`, `p-wdfc-xunset`.

**The server provides.** As before (#1362, #1604): each setting with its source, the pause windows and the scoped limits, of this machine or another.

**Why it works this way.** It listed names of fields, such as softHoldPct, with the file each value came from.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
