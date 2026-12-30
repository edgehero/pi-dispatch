# What a job gets

A job starts with four things: your setup on the machine it runs on, what the repository holds, what its trigger says, and
the box it runs in. Each changes on its own: one machine misses an update, or someone removes a skill from the repository. So
two jobs of one trigger can start differently.

**A job that starts keeps a list of what it had:** the version of pi, the model, its extra instructions, its skills, its extensions, the outside systems
(MCP servers) it connected to, and its tools. The run's page shows that list and says plainly when something is missing, so you
can check a job you did not watch before you accept its work.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-run-loaded-dark.png?v=2026-12-28">
  <img src="images/console/console-run-loaded.png?v=2026-12-28" alt="What it loaded, on the page of a finished run that had no flow: it says so at the top, with buttons to where it is fixed, then pi, the model, extensions, skills, outside systems and tools, one line each" width="480">
</picture>

**A clean finish can still be missing something:** a job that finishes without its instructions reads **Completed, without
its flow**, and one with an extension that failed to load reads **Completed, with a failed extension**. The Runs list says the
same, so it does not read as fine. A project's page says when its runs differ from machine to machine.

**What the list holds:** the names of what you set up, the tools those brought, and how many of everything else. It keeps no text from an issue, which a
stranger may have written, and a repository's own skills and extensions are only counted: to see them, open the repository. A run that
ended before it could report, or one from an older release, says its list was not recorded ([what the card can say, and what to do](console.md#what-a-run-loaded)).

**You can change what a trigger's jobs get from its page.** The further out of the loop you go, the more this matters, because it is how you
decide what a job may use without watching it. Its **What its jobs get** card has a line for each thing: the model and the most
one job may spend (its job cap), the flow, your packages, the outside systems, the tools. Each machine gets a label saying whether its jobs would
start with the same things as on your other machines, and one that has not told the console what it has is marked unknown, so silence never passes for a
match. Under each line is what a recent run really had, so a setting and what it did sit together. Nothing is saved while you click: your changes collect
at the foot of the card, and you can discard them.

**You can turn off one thing and keep the rest.** On a trigger's page you can turn off one of your packages or extensions for that trigger's jobs alone, and those
jobs no longer load it. You can also turn off a tool one of them adds: the tool is gone, and the rest of that extension still runs. A tool has a switch while the newest run that says what it
loaded lists it, or while your triggers file names it.

This limits what a job starts with, not what its agent can do next. An agent that can run commands, write files or edit files can bring back what you turned off. If code must not run
in a trigger's jobs, also turn off the tools that do those things: `bash` and `powershell` run commands, `write` writes files and `edit` edits them
([what this does not stop](exclude-tools.md#what-exclusion-does-not-stop)).

Every running machine must run a release that can read these settings. The [upgrade notes](upgrading.md#what-a-fleet-needs-before-a-trigger-leaves-something-out)
say which release, and what to do until then.

**You see it in words first, and press once more.** **Preview the change** says in at most four lines when the change counts, whether it gives
jobs more than they had, and how to undo it. **Every detail** opens the rest: each change in a sentence, which jobs already in line would be
refused, and what would stop these jobs on the machine the console runs on. **Change** saves it, the console records who did, and **Undo** puts it
back, or says what to edit by hand where it cannot.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/console/console-trigger-change-dark.png?v=2026-12-28">
  <img src="images/console/console-trigger-change.png?v=2026-12-28" alt="The preview of that change: when it counts, that a machine with its own copy needs it too, that its jobs may do more than now, that Undo puts the old values back, one Change button, and Every detail for the rest">
</picture>

**Some changes that would only fail later are refused before they cost you anything.** A job cap can only lower the limit you set for all jobs. If a trigger's model is too
expensive for even one request under its cap, the page refuses the change and names the amount a short task needs, rather than letting a job start and fail.
If the page is out of date, it asks you to reload rather than write over someone else's change.

**Some of this only a person sets.** The commands pi-dispatch gives an AI cannot set a trigger's job cap, its subscription allowance, the list of models its jobs may use, its fallback models, random model pools,
its outside systems, which tools its jobs lose (pi's own or those your extensions add), whether they load your packages, or which of your packages and extensions
they leave out. A command that tries is refused, and you are never asked to confirm it. You set those on the page,
or your technical person sets them in the triggers file ([what the card can say, and what it refuses](console.md#what-a-triggers-jobs-get)).
Those commands can still move a trigger's flow, provider and model, and only after you confirm.
