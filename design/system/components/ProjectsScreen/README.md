The Projects section (#1257): every project at a glance, with the fleet's timeline as its second tab.

**Proposed by #1257.** Nothing here is built; the owner questions on #1257 decide the structure.

**How a person uses it.** **Projects** lists each project with its members, how many items are Now, what is parked and blocked, this week's spend against its allocation, its roadmap and council modes, and its next goal date. **Open** goes to the project. **Across projects** sums what is stuck; **Timeline** is FleetRoadmap's chart, moved here from Fleet.

**Panels.** `p-projects-list`, `p-projects-stuck`, `p-projects-path`.

**The server provides.** The projects file, each project's roadmap summary, parked and blocked counts, the week's spend and allocation, the council's mode.

**Why it works this way.** A project is the unit of budget, loads, secrets, the council and the roadmap, so it gets a section rather than a row under Configuration.

**Fixture note.** api, web, billing and ops come from the fixture; docs and every count are sample data.
