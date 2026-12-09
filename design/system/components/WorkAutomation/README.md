One automation: its sentence and switch, its chain, what applies to its jobs, merging by risk, delivered work, follow-ups and what its jobs hold.

**Proposed (#1352).** Not built. It draws this page in the Work first shell, with what the open issues named below add to it.

**How a person uses it.**
- **Its chain** (#1310): the boxes this automation sets (here plan, build, checks, review, repair, land), each with how it is set and, over 30 days, how many passed it and how many went to a person. A step in shadow or unset is dashed. Another automation has another chain.
- **Inside Build** (#1355): the steps frontend-fix declares under `steps:` in its SKILL.md on acme/web's main, each with its id and the skill it calls. They are the repository's, read at the commit each job pins; Skills in web opens the project's Skills view.
- **What applies to its jobs** (#1325): every bound in the order pi-dispatch checks it, each linked to where it is changed. The first that would hold a job now is marked; here none.
- **Merging, by what a change touches** (#1315): risk classes from the changed paths, each with its shadow record.
- **Delivered** (#1308), **Follow-ups** in shadow (#1309), **What its jobs hold** (#1311) and the agent with its guarantees (#1320).

**Panels.** `p-wa1-chain`, `p-wa1-applies`, `p-wa1-merge`, `p-wa1-delivered`, `p-wa1-follow`, `p-wa1-hold`.

**The server provides.** The trigger, its work records and outcomes, the bounds the worker checks (triggers, scoped limits, windows, models, pause windows), the merge grant's classes and shadow record, and which live hosts can run it (#1321).

**Why it works this way.** A person reads an automation as a sentence first, then what it delivers, then what limits it.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
