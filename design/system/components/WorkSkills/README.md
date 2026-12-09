A project's Skills view: every skill pi can run there, the steps each declares, what it calls, what starts it and where it lives, and one skill's SKILL.md.

**Proposed (#1355).** Not built. A skill declares its steps in its SKILL.md frontmatter, beside `ai-trigger`. pi-dispatch reads them where a job loads the skill, at the commit it pins, and shows them before a run and as the run goes.

**How a person uses it.**
- **Skills pi can run in web**: each skill on the default branch, plus the ones a trigger's skills folder, the overlay or a staged package add, with its steps (declared, none, or unreadable with the line), the skills it calls and what starts it.
- **One skill** (the side panel): its file, the commit, whether AI may start it, and its frontmatter with `steps:` marked. The bounds under it.
- **Unreadable steps** name the line and the fault. The skill still runs; its runs show the phases pi names, as a skill with no steps does.
- **Where declared steps show**: an automation's chain, a task's "step 3 of 5", a run's progress, the Flows map.

**Panels.** `p-wsk-list`, `p-wsk-bad`, `p-wsk-where`, `p-wsk-skill`.

**The server provides.** The flow gate's read of `.pi/skills/*/SKILL.md` at the pinned commit (`worker/src/flow-gate.mjs`), with a strict parser for `steps:` (no YAML library); a folder's committed skills at HEAD; the skills a trigger's `run.skillsDir`, the overlay and staged packages add (doctor already reports them); which triggers name each flow.

**Why it works this way.** The steps differ per repository and folder because each has its own skills. Declaring them in the skill keeps them where the skill goes, in every tier, and changes them in the same commit as the instructions. A separate file would miss the overlay and packages, and could drift.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
