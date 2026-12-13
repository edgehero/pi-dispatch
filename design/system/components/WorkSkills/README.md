A project's Skills view: every skill pi can run there, the steps each declares, what it calls, what starts it and where it lives, and one skill's SKILL.md.

A skill declares its steps in its SKILL.md frontmatter, beside `ai-trigger`. pi-dispatch reads them where a job loads the skill, at the commit it pins, and shows them before a run and as the run goes.

**How a person uses it.**
- **Skills pi can run in web**: each skill on the default branch, plus the ones a trigger's skills folder, the overlay or a staged package add, with its steps (declared, none, or unreadable with the line), the skills it calls and what starts it. A name opens that skill beside the list.
- **One skill** (the side panel): its file, the commit, whether AI may start it, and its frontmatter with `steps:` marked. The bounds under it.
- **Unreadable steps** name the line and the fault. Where pi still loads the skill nothing else changes: its runs show the phases pi names, as a skill with no steps does.
- **A file pi skips** says so in their place. pi drops a SKILL.md whose frontmatter is not valid YAML or has no description, whole, so a run that names it works without it, or with the next skill of that name.
- **Where declared steps show**: an automation's chain, a task's "step 3 of 5", a run's progress, the Flows map.

**States the card does not draw.** A repository being read ("Reading acme/api now."), one that did not answer and why, one no machine took, one whose jobs are refused for its size, one with no commit; a folder this console's machine does not hold; a machine that has not said what its overlay holds; a project with no skill; a deployment whose Valkey gave no answer. Each is one line under the list, and the skills that were read stand. A file that did not open reads "not opened", one a busy machine had no time for "too busy to read", and one whose name another file has first, "name taken".

**A viewer** reads every name and step, the file and the commit, with the steps as a list in place of the file's text, which only operators read, and no name of who wrote the commit. An agent reads the skills and how many steps each declares, and no step's name.

**Panels.** `p-wsk-list`, `p-wsk-bad`, `p-wsk-where`, `p-wsk-skill`.

**The server provides.** A shallow fetch of each repository's default branch by a worker that holds its read credential, of `.pi/skills` alone, asked for by the page and kept some minutes; a folder's committed skills at HEAD, on the console's own machine; the overlay, the staged packages and the triggers' skills folders, as each machine says them; which triggers name each flow. Every file is read by the rules a run's own is: the loader's order, the name pi gives it, and a strict parser for `steps:`.

**Why it works this way.** The steps differ per repository and folder because each has its own skills. Declaring them in the skill keeps them where the skill goes, in every tier, and changes them in the same commit as the instructions. A separate file would miss the overlay and packages, and could drift.

**Corrected for #1355.** The card said of unreadable steps that nothing else changes and the skill still runs. That holds only where pi still loads the file, so the card now says which of the two it is. house-review was started by an automation's review, which loads no package's skills.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
