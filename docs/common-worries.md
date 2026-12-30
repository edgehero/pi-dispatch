# Is this for you, and common worries

Questions people ask before they start. The short answers are in the [README](../README.md#common-worries).

## Is this for you?

It works on code: a project on GitHub, GitLab, Forgejo or Azure DevOps, or a folder under git on your own machine. It fits
when the same kind of software work keeps coming back and you would rather not sit through it:

- a nightly job that tidies a code base, updates a report or sorts new issues;
- "label an issue and a proposed fix appears", for small everyday fixes;
- answering review comments on the changes the agent proposed;
- several projects sharing one queue, one budget and one page.

For a one off task on your own machine, plain pi is enough.

## Common worries

**Do I need to be a developer?** To use it day to day, mostly not: the web page is where you read what happened, answer
questions, approve, add a schedule, change limits and choose what each kind of job may use, and you describe a recurring job in plain sentences. To set it up
you need a terminal, and a coding agent or someone comfortable with one can do most of that for you. Now and then a setting the page does not offer needs one too. And what it hands you
is code, so someone should be able to judge it before it ships.

**Can it run up a bill?** You set limits in dollars and in jobs, per day, week and month, for everything or per project. A
job over a limit is refused before it starts, and a job with its own cap is stopped before any model call that could
take it past that cap. Also set a spending limit at your AI provider, as a last line
([costs](costs.md), [limits](scoped-limits.md)).

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="images/explain/limits-inside-limits-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="images/explain/limits-inside-limits-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="images/explain/limits-inside-limits-dark.png?v=2026-11-04">
  <img src="images/explain/limits-inside-limits.png?v=2026-11-04" alt="An animation of limits drawn inside one another, under the headline: a job has to fit inside every limit. Innermost, one job with its own limit, which stops before an AI call that could pass that limit. Around it one project with its own limits, around that all your jobs per day, week and month, and outermost, dashed because you set it with them, your AI provider's limit, your last line of defence. Two jobs go in and the meters rise. A job that does not fit is refused before it starts, at no AI cost.">
</picture>

**Can it break my project?** On GitHub, GitLab, Forgejo or Azure DevOps a job works on a fresh copy and comes back with a
pull request for you to review, and on GitHub pi-dispatch refuses a repository whose default branch is not protected. A job
on a folder on your own machine edits that folder directly, with no undo, so it refuses a folder with uncommitted
changes unless you force it.

**Can it reach my passwords or my other files?** A job sees only its own project, inside its box, and can reach only the
internet addresses you allow. Your GitHub or GitLab token does go in, and the agent can read it, so a narrow token beats your whole
login. For Anthropic, OpenAI and OpenRouter it gets a token that ends with the job instead of your key, once
[the model relay](model-relay.md) runs. Without it, or with another provider, the key goes in too
([`SECURITY.md`](../SECURITY.md) says plainly what is and is not defended).

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="images/explain/in-and-out-of-the-box-dark-still.png?v=2026-11-04">
  <source media="(prefers-reduced-motion: reduce)" srcset="images/explain/in-and-out-of-the-box-still.png?v=2026-11-04">
  <source media="(prefers-color-scheme: dark)" srcset="images/explain/in-and-out-of-the-box-dark.png?v=2026-11-04">
  <img src="images/explain/in-and-out-of-the-box.png?v=2026-11-04" alt="An animation of a sealed box with the agent inside, thrown away afterwards, a fresh one for every job. Going in: your project, and instructions that are read only. Two keys go in too, and it can read them: your AI provider key and a GitHub or GitLab key. Coming out: a proposed change, and what it did and cost. It can reach only addresses you allow, and nothing else. Your other files and your other passwords stay out. The agent can read both keys, so limit what each key can do, so a leak does less harm.">
</picture>

**What if the machine restarts or a job dies?** The queue is kept on disk, so waiting jobs are still there. A job that
was running is lost or started over, unless its trigger opts into continuing from its last checkpoint
([durable runs](durable-runs.md)).

**What does it cost?** pi-dispatch is free, under the MIT license. You pay your AI provider and for the machine it runs on.
There is no typical figure, because a job's cost depends on your model and on the work, so start with a low daily limit and
read what it spent. The console shows what each project, job type, model and day cost, and whether a subscription would
pay off ([insights](insights.md)).

**Can I use a subscription I already pay for?** Yes, if you set it up on purpose: ChatGPT sign in, Claude through a
community bridge (an extension that connects your subscription to pi), or a Google AI Ultra plan. It never falls back to spending an API key behind your
back, and the console shows how much of your subscription's limit is left. Read your provider's terms first: whether they
allow this is theirs to say, not ours ([subscriptions](subscription-auth.md)).

**What if my AI provider is down, or I hit its limit?** You can list fallback models in the order you prefer. A job that
is rate limited, out of quota or hitting an overloaded provider tries the next model on its next attempt, and that model
rests for a while before it is tried again ([fallback models](model-failover.md)). With no fallback, the job waits or
fails with a reason you can read, and nothing is spent on it in the meantime.
