An automation's Edit tab, calm: every setting it can have, a line each, with its value.

**Built (#1710), by the rules of #1675**, at `/automation/triggers/<row>/edit`. It took the place of the card of #1359. Where the console differs: Pause until, and quiet hours for one automation, wait for #1693; a setting that only a person sets keeps its own Preview on its line, since it is a change of its own; The memory its runs used is said, and not drawn as a bar. A plan's extra credit is still used only where an automation says so, after every plan in the list, until #1751 is built.

**How a person uses it.**
- **Every setting is in sight.** A line has its name and its value. A value set here is bold. One that comes from the project or the deployment is grey, and says the value it has, never only that it is not set.
- **When it may run** leads: its week, with the quiet hours, its runs and now (WorkQuietHours), and beside it what makes a job wait. **Pause until** and **Add quiet hours** stand on it.
- **What it does**: what starts it, its skill and your instructions, and what comes after: the review, the repairs, the merging.
- **What it may spend**: dollars, a plan's own limit and its extra credit, turns, and time.
- **When it needs you**: whether it may ask, who looks first, how long its sandbox waits paused, and what a raise takes.
- **Its models**, **What its jobs get** and **Where it runs** have the rest. Its pool opens as WorkPoolPick has it.
- **A line opens in place** and shows its fields. Drawn here are the ones no card had before: memory and CPUs, how long a run takes, a plan's extra credit, and a lock with giving it back.
- **The chips** show all, the ones set here, or the ones that come from elsewhere. **Find a setting** looks in the names, the values and the field's name in the file.
- **A change is not saved by itself.** The bar at the foot counts what changed, with the old and the new value, and Preview the change. Then it is as today: the change in words, Confirm, Undo.
- **Another kind** has its own lines too, under Other kinds: a schedule its hours, its folder and Only while a target is off; after a merge its paths, its proof and what fixes main; a pull request whose review counts.

**Which line has which field.**

| Line | In the triggers file |
|---|---|
| Quiet hours | not there: pause-windows.json |
| Waits for | `run.waitFor` |
| Shares a lock | `run.locks`, `run.repositoryLock` |
| At once | not there: scoped limits |
| At a plan's reserve | `run.quotaReserve` |
| Called | `name`, `off` |
| Starts when | `on` |
| Does | `run.flow`, `run.command`, `run.task` |
| Your instructions | `run.instructions` |
| Tries side by side | `run.replicas` |
| Review after it | `run.review`, `run.reviews` |
| Repairs | `run.followUp` |
| Merging | `run.mergeGrant`, `run.mayMerge` |
| A run, paid | `run.maxCostUsd` |
| A run, on a plan | `run.maxSubscriptionUsd` |
| A plan's extra credit | `run.planCredit` |
| Turns | `run.maxTurns` |
| A run takes | `run.maxMinutes` |
| No sign of life | `run.idleTimeoutMinutes` |
| No step by the model | `run.stallTimeoutMinutes` |
| Draws from | `run.models`, `run.model`, `run.provider`, `run.modelSelection`, `run.fallbackModels`, `run.agent` |
| Thinking | `run.thinkingLevel` |
| Signed in as | `run.logins` |
| Side work | `run.auxiliaryModels` |
| May ask you | `run.awaitInput`, `run.question` |
| Council first | `run.council` |
| Waits for an answer | `run.pauseHours`, `run.whilePaused` |
| A raise | `run.gates`, `run.gateTimeout`, `run.gateBudgetRaiseUsd` |
| Keeps its session | `run.resume` |
| Hears your comments | `run.steer` |
| Keys | `run.secrets`, `run.secretFiles`, `run.secretsProfile`, `run.secretBundle` |
| MCP servers | `run.mcp` |
| Extensions | `run.packages`, `run.excludeExtensions`, `run.excludeExtensionTools` |
| Tools | `run.excludeTools`, `run.noTools`, `run.tools` |
| May reach | `run.egress`, `run.network` |
| Private devices | `run.privateEndpoints` |
| What web knows | `run.knowledge`, `run.portfolio` |
| Machine | `run.worker`, `run.requires` |
| Runs in | `run.backend`, `run.image` |
| Skills folder | `run.skillsDir` |
| Memory and CPUs | `run.memory`, `run.cpus` |
| Shows its steps | `run.progress`, `run.statusComment` |
| After a crash | `run.recover` |
| May propose | `run.proposeNotes`, `run.proposeViews`, `run.healthRepair` |

Other kinds: `run.folder`, `run.github`, `run.main`, `run.onlyWhenOff`, `run.repository`, `run.retainSandbox`, `run.roadmap`, `run.roadmapDrive`. The generator fails when `docs/triggers.md` names a field that no line has.

**Panels.** `p-waec-when`, `p-waec-does`, `p-waec-spend`, `p-waec-asks`, `p-waec-gets`, `p-waec-model`, `p-waec-where`, `p-waec-bar`, `p-waec-room`, `p-waec-credit`, `p-waec-time`, `p-waec-lock`, `p-waec-kinds`, `p-waec-states`.

**The server provides.** The triggers file, each value with where it comes from (#1359); the pause windows that hold this automation (#1693); its runs of this week; the memory its runs used in 30 days.

**Why it works this way.** The owner on 28 Dec: some automation features are missing. They were there, behind seven lines that open and two folded tables of 45 fields, and some had no place in any drawing. A person can't look for a setting that he doesn't know. So each has a line, and grey says what holds without him.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
