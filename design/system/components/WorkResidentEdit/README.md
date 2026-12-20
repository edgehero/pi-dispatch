An always-on automation's Edit tab: its entry in eight groups, only the changed ones open, beside the change in words. Then adding one from nothing, and the list of all of them with what needs a look.

**Built (#1359)**, at `/automation/residents/<name>/edit`, `/automation/residents/new` and `/automation/residents`, light and dark. A change's Confirm and an add's are paid, as drawn: its worker starts it in a new segment that may spend from its day hold, and one whose entry names no model says it spends nothing. The section's tab keeps the word Residents until the part of #1359 that renames the old ones.

**How a person uses it.**
The card draws the page first. Under a dashed line come its other tabs, each with its address, and then the card's own explanation: a part opened, a state, another automation, the page as another role reads it. Those are marked *For whoever builds it, not on the page*, and no page draws them together.

The addresses are `/automation/residents/<name>/edit`, `/automation/residents/new` (with `?from=starter` for a desk) and `/automation/residents`, the list, as today. The page reserves `new`: no always-on automation can have that name.

- **Change triage**: every field of the entry (`RESIDENT_ENTRY_FIELDS` in `admin/src/resident-plans.mjs`), in eight groups, each a line with what it holds until it is opened: what it is (`name`, `purpose`, `command`, `project`), models and money (`models`, `dayHoldUsd`), where it runs (`image`, `folder`, `worker`, `venue`), size and restarts (`memory`, `cpus`, `heartbeat`, `restart`), what it may reach (`egress`, `secrets`, `secretsProfile`, `privateEndpoints`), what it reads and hears (`reads`, `forgeRead`, `messages`), its exchange (`exchange`) and its page (`pages`, with how many files and how large). A group only a person sets (`RESIDENT_PERSON_ONLY_FIELDS`) carries a shield. Only a group a person is changing is open. Changed fields are counted in a bar until Preview.
- **On an entry with a forge and no models**: `forge` and `secretFiles` in place of models and money, since a token and a model key never stand in one entry. `starter` and `console` are set elsewhere.
- **The change**: each change in words, each widening on its own line, then its lines in the file, folded. It is yellow: its worker restarts it in a new segment, which may spend. Undo puts the entry back.
- **A model its sign-in does not offer**: said in the preview with what the sign-in does offer, and the refusal its start would give names the model.
- **Resume** and **Restart**, each with what its preview says. Delete is at the foot of History (WorkResident).
- **Add one from nothing**: six things a person says, the model with its provider, and six that are filled in (the image by its digest, the machine, the venue, a folder, the hosts its models need, 1 GiB and 0.5 cores), each of which can be changed. A desk from a starter is the other way in.
- **What it refuses**: in the words of the one planner every surface shares.
- **All always-on automations**: the numbers; each one with what it does now, its machine, its day and its one action, the two that share an exchange together; Needs a look; and, as the card's own table, every state with its one action.

**Panels.** `p-wre-form`, `p-wre-change`, `p-wre-add`, `p-wre-summary`, `p-wre-list`, `p-wre-look`, `p-wre-groups`, `p-wre-writer`, `p-wre-refuse`, `p-wre-add-confirm`, `p-wre-resume`, `p-wre-restart`, `p-wre-model`, `p-wre-who`, `p-wre-states`.

**The server provides.** The entry and its digest as the page drew it, the one planner of an add, an edit and a delete (`resident-plans.mjs`), the widenings, each sign-in's catalog, the digests each machine's worker published, the states, leases, stored pauses and day holds, the audit. **New**: the refusal of the name `new`.

**Why it works this way.** A form shows what a person may change; the file shows what they did. Both are here, so nobody edits JSON to add a host. Closed groups keep the first screen to the change at hand.

**Who sees what.** A person sets every field. The Assistant may propose an add, a change or a delete of a desk, as a card a person confirms, never a field with a shield and never its own entry. An agent token changes no entry, and of the list's acts may pause alone: Resume and Restart are a person's. A viewer has no Edit tab and reads the list without buttons.

**Added on 15 Dec**: every entry field, adding one from nothing, the model a sign-in does not offer, who may, what is refused.

**Where a newer decision changed the old words.** The old card said the entry was read-only and changed in the triggers file; since #1293 a person changes it here. This card drew triage with two questions and claude-haiku-5-5; it now reads `RESIDENTS` in `design/tools/fixture.py`, as WorkResident does: drex-max and gpt-5, $3.00 a day with $0.84 settled, one question.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
