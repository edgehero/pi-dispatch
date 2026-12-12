A new automation: the sentence, the fields pi fills from it, its chain, what its jobs get, and the change to the host's file before it is saved.

**Planned (#1352).** Not built. Decided by the owner on 9 Dec: one layout, so this page replaces the old one where it stands.

**How a person uses it.**
- **In a sentence**: write it; pi fills the fields; either stays in step with the other.
- **Starts when**: on the forge, on a schedule, always on, or watching something; each forge's own words (merge request on GitLab).
- **Runs**: the skill and its declared steps, models, machine labels, limit.
- **Its chain** (#1310): plan, build, checks, review, repair, land, each on or off; repair in shadow first.
- **What its jobs get**: secret bundles by name, hosts it may reach (its own list on top of its project's and everyone's, as Fleet > Network draws them, #1416), tools. What the host's files decide is refused here with who can change it.
- **The change**: the lines added to triggers.json, what was refused, then Save.

**Panels.** `p-wae-sentence`, `p-wae-start`, `p-wae-runs`, `p-wae-chain`, `p-wae-get`, `p-wae-preview`.

**The server provides.** The trigger kinds and each forge's words, the skills a repository declares (#1355), the trigger file writer with its refusals, the audit log.

**Why it works this way.** It replaces TriggerEditor, TriggerEnvironmentChange and TriggerMergeGrant with one page that starts from a sentence and ends with the exact change.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
