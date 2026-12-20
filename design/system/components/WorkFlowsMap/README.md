Automations > Map: which automation starts which skill, what each skill calls or chains to, and what nothing reaches, as a map and as a list.

**Built (#1359)**, at `/automation/map`, which `/spend/flows` and `/insights/flows` open, keeping a selected rule, the List view, full paths and the project it was narrowed to. Not yet on the map: the machine a folder is on (`shop, on mini2`), which the graph model does not read, and a starter's own name over its skills, which is drawn by its folder's (`dev-light's own skills`).

**Where each part is.** The page comes first, as a person opens it. Below it, each behind a dashed label with its address, are its other addresses, what its buttons open, and its other states.

| Address | Its panels |
|---|---|
| `/automation/map`, which `/spend/flows` opens | `p-wfm-map`, `p-wfm-key`, `p-wfm-selected`, `p-wfm-find`, `p-wfm-not` |
| the same, with `view=list` | `p-wfm-list` |
| the same, as a viewer and in other states | `p-wfm-viewer`, `p-wfm-states` |

**How a person uses it.**
- **The groups**: one box for each forge and for each folder on another machine, whose skills this machine cannot read; one box a folder here, read at its newest commit; and one box for an applied starter's own skills, which only a rule can start. The shared skills and each staged package get a box like it.
- **The chips**: an automation is a pill with its rule number, its runs and what it paid; a spent one-shot, or one that is off, is dashed and faint. A skill is a box whose outline is its state: read, not read here, not found here, missing, or reached by nothing. Missing needs every place it could be to have been read; while the shared skills could not be, it is not found here. Its state stands in words under its name too. A skill that holds skills of its own has a second outline behind it: no rule can start those.
- **The lines**: what an automation starts; a step's declared `uses` (#1355), also where what it names is not found here; a chain the run records hold, thicker, with how often and when last; a possible call, dashed, read from the text of a skill that declares no steps; and under each schedule, that it starts itself again.
- **The marks**: a dot is a warning (a skill that could not be read, a starter's skill that says `ai-trigger: allow`, which does nothing there, a pull request rule that can loop), a ring says other runs may chain to it, and the word once marks a one-shot. Each says itself in its title, in the key, in What the map finds and in the list.
- **Selecting a chip** fills it, and outlines its skill and its lines in blue. **The side card** has its schedule, skill, folder, runs, last outcome, next start, what it paid, whether it may be chained to, what it chains to, what it may call and the loops in its text.
- **One window**: runs and money are both the last 30 days, the window of the run records the lines are read from.
- **Map or List**, zoom, drag, and the keyboard: Tab, Enter, Escape. The list is the same in words and needs no script.
- **What the map finds**, and **Not on the map**: runs with no rule, chains refused, and what runs no skill of a repository.
- **Show full paths** is an operator's, and holds while the address says so.

**Panels.** `p-wfm-map`, `p-wfm-key`, `p-wfm-selected`, `p-wfm-find`, `p-wfm-not`, `p-wfm-list`, `p-wfm-viewer`, `p-wfm-states`.

**The server provides.** The graph model (`buildGraphModel`): groups, chips and their state, lines by kind with their counts, warnings, and what it left out (16 folders, 64 skills a folder); each rule's runs and spend, and its next start. Runs and money are both counted over the 30 days of run records the lines are read from.

**Who sees what.** The same for both roles. Whole folder paths are for operators; a viewer reads a folder's last name.

**Why it works this way.** The map says what it knows and how: a line from the file, a line from a step, a line from history and a guess never look the same. It is an SVG whose positions are attributes, keeps its size on a phone and scrolls inside its card.

It lives under Automations since it answers what starts what. Spend keeps the money.

**Added for #1359.** From the carry-over list, Flows map detail: chained and possible lines with their counts, each schedule's own loop, the warnings and the ring, the side card, the spent and the armed one-shot, not read, not in the newest commit and not found here, a missing skill, skills inside a skill, a starter's own skills, Map and List, zoom, drag and keyboard, the key, Not on the map, the two banners, and full paths.

**Added for #1355.** Possible calls, and a step's declared ones.

**Words that changed.** A forge's skills, and the folder shop on mini2, read "not read here": the map reads folders on this machine, and a project's Skills page reads its repositories. So frontend-fix's five steps are on web's Skills, and the declared calls drawn here are a folder's. The skill that is not in its folder's newest commit is docs-fix of Docs nightly, a schedule on mini1, where it was a label's.

**Fixture note.** The thirteen rules, their numbers, skills, forges and folders are the fixture's triggers (`design/tools/fixture.py`), the same on the four Automations cards and on the sample deployment. Runs, money, findings, starters' changes and every id are sample data. Runs and money of 30 days and of this week are one table in `gen_work11.py` (`RULES`), so no two panels can disagree.
