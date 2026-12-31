# Merge grants: letting the worker merge some work

A merge grant (issue #834) is a person's permission, written in the reviewed triggers file, for the worker to merge the
pull requests one trigger's runs open, under conditions it checks itself. It starts in **shadow mode**: the worker
checks every condition and records whether it would merge, and a person still merges. The trigger page shows how often
a person agreed, so you can judge the gate before anything merges. In **merge mode** the worker merges, with a merge
identity only it holds, once every condition holds ([below](#merging-for-real)).

The job never merges under a grant. It is told never to merge, exactly as without one. Every condition is checked by
the worker's own code at the pull request's exact head commit. No model decides anything.

## Writing one

```json
{ "on": { "type": "cron", "id": "docs", "pattern": "0 3 * * *" },
  "run": { "kind": "github", "repository": "acme/web", "flow": "tidy-docs", "task": "Fix broken links in docs/.",
           "mergeGrant": { "paths": ["docs/**"], "maxFiles": 10, "maxLines": 300 } } }
```

| Field | Meaning |
|---|---|
| `mode` | `shadow` (the default): record what the gate would do. `merge`: the worker merges ([below](#merging-for-real)), once the record is good enough ([the bar](#the-bar)). With `classes` you may give one for each: `{ "low": "merge", "normal": "shadow" }`. |
| `from` | Which runs it covers: `cron` when absent. A label or issue trigger must say `["label"]` or `["issue"]`. |
| `paths` | Required. 1 to 32 paths relative to the repository root. `*` stays inside one folder, `**` crosses folders and stands alone, and `?` is one character. |
| `maxFiles`, `maxLines` | Required. At most this many changed files (1 to 200) and changed lines (1 to 5,000). |
| `allowManifests` | `true` takes manifests and lockfiles off the floor (below). False when absent. |
| `method` | `merge`, `squash` or `rebase`, in merge mode. The repository's default when absent. `rebase` is refused in merge mode on GitLab. |
| `checksWaitMinutes` | How long the gate waits for the head commit's checks, 5 to 720. 120 when absent. |
| `classes` | Optional: `{ "low": [...], "person": [...] }`, 1 to 32 paths each, sorts a change by how risky it is ([below](#low-normal-and-person)). None when absent. |
| `together` | Optional, for a label or issue trigger: `true` merges a change that spans repositories as one ([below](#merging-a-change-in-several-repositories-together)). `false` when absent. |
| `review` | Optional: `{ "flow": "review", "maxCostUsd": "0.30" }` has a second agent review the change ([below](#a-second-agents-review)). None when absent. |

- **Where it is allowed.** GitHub, Forgejo ([below](#on-forgejo)) and GitLab ([below](#on-gitlab)), and Azure DevOps in
  shadow mode on cron runs only ([below](#on-azure-devops)). A grant works on
  a [cron trigger on a repository](triggers.md#a-cron-trigger-on-a-repository), a label trigger or an issue trigger. It
  is refused on a comment or pull request trigger, beside `mayMerge`, and beside `command` or `replicas`.
- **Who can write it.** Only a person, in the reviewed file. No `dispatch_*` tool and nothing in a repository can set
  it. The console offers a person its mode, for all of it or for one class ([below](#merging-for-real)), whether the parts of
  a change [merge together](#merging-a-change-in-several-repositories-together), and a path to add to the deployment's
  floor; every other field is the file's.

## The floor: never merged, whatever the paths say

- **What every later job loads:** `.pi/` and `.agents/` anywhere, and the root `AGENTS.md` and `CLAUDE.md` files.
- **CI and review rules:** `.github/`, `CODEOWNERS` at the root and in `docs/`, `.gitlab/`, `.forgejo/`, the other CI
  folders and files, `.gitmodules`, and `.gitattributes` at any depth.
- **Renames, copies, symlinks, submodules and binary files.** Git counts no lines for a binary file, so one is always left
  for a person.
- **Manifests and lockfiles:** `package.json`, `package-lock.json`, `go.sum`, `Cargo.lock` and their kind, unless the
  grant says `allowManifests: true`. A lockfile can point at harmful code, and CI runs it before any merge.

A protected file a person [approved line by line](#changes-to-protected-files) passes the floor, in exactly that state.

### Your own floor

`mergeFloor`, at the top of the triggers file, adds files that no grant may merge, for the whole deployment:

```json
{ "version": 25, "mergeFloor": ["db/migrations/**", "deploy/**"], "triggers": [] }
```

It takes 1 to 64 paths, written like a grant's `paths`. A change to one of them is left to you as `class-person`, whatever a grant says. It only adds: nothing takes a path off the list above.
An automation with the gate [`protected-change`](#changes-to-protected-files) may propose a change to these files too, and you approve it line by line. The file has to say `"version": 25`.

## Low, normal and person

A grant can say which of its files are harmless and which are always yours:

```json
"mergeGrant": { "paths": ["docs/**", "src/**"], "maxFiles": 10, "maxLines": 300, "review": { "flow": "review" },
                "classes": { "low": ["docs/**"], "person": ["src/billing/**"] },
                "mode": { "low": "merge", "normal": "shadow" } }
```

| Class | Which change | What happens |
|---|---|---|
| `low` | Every file is in `low` | No review is bought. Every other check counts as before |
| `normal` | Everything else | Every check, and the review where the grant names one |
| `person` | One file is in `person`, or on [your own floor](#your-own-floor) | Left to you as `class-person`, before a review is paid for |

One file decides: nine files of documentation and one of billing is `person`. The classes only sort what the floor and `paths` already let through.

## The bar

Writing `"merge"` does not merge at once. Each class first has to show that it is right: of the last 10 pull requests that count, you agreed with 9. Until then it stays in shadow, and says how far it is.

- **What counts.** A pull request the gate would have merged: you merged it (agreed) or closed it (did not). And one the gate merged itself: it still stood after a week (agreed), or was taken back or turned its checks red (did not).
- **Once for each pull request**, however many runs worked on it.
- **What does not.** Whatever the gate left to you. So sending more to a person never opens the bar.
- **When it starts again.** When you change the grant, whatever you change except its mode.
- **A grant that merged already** when this rule came goes on merging, until you change it or put it back in shadow.

A class that falls below the bar goes back to shadow by itself.

## Changes to protected files

> Works on GitHub. It is off until an automation names the gate `protected-change` and the merge App has the permission **Workflows**
> ([what it needs](#what-the-merge-identity-needs)). On GitLab, Forgejo and Azure DevOps a triggers file that names the gate is refused, and a job there says
> in words what a person should change, as before.

Some work needs a line in a workflow file or in `AGENTS.md`. A job should not push one: it would change the checks
its own work is judged by. On GitHub its token cannot push a workflow file at all, and for every other protected file it is told not to. With this gate it proposes the change instead, a person reads the lines in the console and
approves them, and pi-dispatch puts exactly those lines on the branch.

Turn it on for one automation, and give its comment trigger the same gates ([approval gates](approval-gates.md)). In the console: open the
automation's **Edit** tab, the part "Image, skills folder, waiting, locks", the row **Another field**, choose `run.gates` and give `["protected-change"]`. An operator does this, with a preview and a Confirm.
`run.resume` has to be on, and is set there the same way. Or write it in the triggers file, which then says `"version": 24`:

```json
{
  "version": 24,
  "triggers": [
    { "on": { "type": "label", "any": ["pi:ship"] }, "run": { "kind": "github", "flow": "ship", "resume": true, "gates": ["protected-change"] } },
    { "on": { "type": "comment", "phrase": "@pi" }, "run": { "kind": "github", "flow": "ship", "resume": true, "gates": ["protected-change"] } }
  ]
}
```

What it needs, and what happens without it:

- **`"version": 24`** at the top. The console writes it by itself. A file that names the gate with a lower version, or none, does not load.
- **`run.resume`** on each automation that names the gate: the run that proposes ends, and a later one goes on in the same conversation.
- **The same gate on the comment automation** of that repository, if you have one. Without it a reply about the change is refused (`approval-policy-changed`).
- **The permission Workflows on the merge App, accepted on its installation** ([below](#what-the-merge-identity-needs)). Without it the page gives you the patch to push by hand.

What happens then:

1. **pi proposes.** It pushes its other work, opens the pull request and hands over a patch: protected files only, at most 5
   files and 400 lines, text only, no rename, link or binary file.
2. **The worker reads what the patch does** on the branch as it stands, before anybody is asked. A patch that does not apply,
   touches another file, holds a secret or holds a character nobody can see goes back to pi with the reason.
3. **You see one screen** on the task's page: pi's question, what changes, what it can newly reach (rights, secrets, actions,
   images), and every line. The worker works these out itself; none of it is pi's word. "Not checked" means: read the lines.
4. **You answer.** Approve and apply, ask for something else in your own words, or decline. Approve is offered once
   every line was drawn. A comment on the forge cannot approve one, and neither can a viewer, an agent, a tool or a council.
5. **The worker makes one commit** on the head you looked at, with your console name in its message, and the audit log names you, the files
   and the commit. If the branch moved first, nothing is applied and you see the change as it would be now.
6. **pi goes on** when the checks of that commit are over. **Take it back** on the task's page undoes the lines with
   a second commit, until the pull request is merged. Nothing is ever force pushed.

A file that can be run as a program says so beside its name and in the preview, since no line shows it. Changing that of a file that is there already cannot be
proposed.

**When the forge stops answering in the middle.** pi-dispatch tries for a quarter of an hour. If it then read the branch and your change is not there, the page says that nothing
was applied. If it could not read the branch, the page says that nobody can say yet, and pi-dispatch looks again every minute; once the commit is found it gets
its line in the audit log and its **Take it back**. You may approve again meanwhile: it looks first, so the change is never there twice. A **Take it back** that did not come through
says why, and the button stands there again.

**With a question open on the same task.** A run that asks for a change ends, and a new one goes on after your answer; only a question keeps
a [sandbox waiting](questions.md#a-sandbox-that-waits). Both can be open at once, and both stand on the task's page. A reply on the
forge that fits the question answers the question. `/decline` declines the change, unless the question itself is one to approve or decline.

An answer that needs a new run has to wait, since a task has one run at a time, and the change comes first **until the run that goes on after it has ended**: while you decide it,
while it is put on the branch, while its checks run (two hours at most), and while pi goes on in line and at work. Taken back or sent back to pi, it is the same: pi goes on first. All
that time the question has no answer box, and a To do no way to report it. Its page, its row in **Needs you** and its card say what comes first instead, and it stays in the count, since it is still yours. If you reply on the
forge all the same, one comment says why nothing started. Your words still stand in your own comment, so send them again later. Words the question cannot take now, such as "use another image", go to
the change that waits. A question whose sandbox still waits takes its answer at once: that needs no new run.

**When somebody pushes over it.** pi-dispatch never force pushes, but you or a job can. When the commit is not on the branch any more, the page says **Pushed over** and no longer **Applied**, and pi is
told. That is read when the checks are looked at and after each run on the task.

At the merge, a protected file that is exactly what you approved counts as seen by you, so it does not send the pull
request to you again. One more line in it does, whoever wrote it. It merges nothing by itself.

**Take it back holds the merge at once**, from the moment you confirm it: while it waits for a worker, while it is done, and also where the forge refused it or it did not
come through. A grant then leaves the pull request to you as `take-back`. Merge it yourself, or press Take it back again.
Where a later push had already taken the change off the branch, there is nothing to take back and the merge is not held.

### What the merge identity needs

The worker makes the commit with the [merge identity](#setting-up-the-merge-identity), not with the
jobs' App. For a file under `.github/workflows` GitHub also asks for the permission **Workflows: Read and write**. pi-dispatch never asks for it:
open the App's settings on GitHub, Permissions & events, set Workflows, save, and accept the new permission on the
App's installation. Without it, or where the App is not on the repository, the page says so above the lines before you approve, and gives you the patch to push
by hand. `pi-dispatch doctor` says it as soon as an automation names the gate. A rule of the branch that stops the push is known only once it is tried: then nothing is applied and the page says that. Taking the
permission away again turns this off for workflow files. Every other protected file needs Contents alone.

**What it costs you.** An App that may write workflow files can change what your CI runs. Its key stays on the worker's host and no job ever
gets it, but whoever holds that host holds the key. Leave the permission off if you do not use this.

**Two rules of a branch to know.** Where the default branch wants its last push approved by somebody other than who pushed it, the merge
identity cannot approve a pull request it just pushed to: that merge is yours (`last-push`). What GitHub does with such an approval has not been measured, so pi-dispatch does not try. And a rule that lets nobody push to `pi/` branches but the
jobs' App stops the commit too.

## What the gate checks

After each completed run of the trigger, the worker checks, in this order:

1. **The trigger still grants this run.** If the trigger changed, the run is left as `grant-changed`.
2. **The issue's author can write.** This applies to a label or issue run only. A cron run's task is the file's.
3. **The run finished clean.** It completed with its flow and no failed extension, by the runner's own report, and it waits for
   nobody. A run that ended on a question, a To do or an approval has not finished: it is left as `run-waits`, in shadow too, and the
   run that goes on after the answer is judged by itself. Where a reply on the forge starts that run, it is the comment
   automation's, which no grant covers: that merge is yours.
   A task created in the console [with an option of its own](work.md) is never merged: its run is not the one the trigger
   was reviewed for, so the gate does not judge it, and a later run on the same issue is left as `task-options`. No
   review is bought for either.
4. **The pull request is the run's own.** It is open and not a draft, has the run's branch as its head, was opened by
   this worker's forge identity, and targets the default branch. Its head is pinned at what the run pushed, read from
   the forge the moment the run's record is written: if anything pushes to the branch after that, the run is left as
   `head-moved`. A pull request that does not name that push yet, as GitHub's may not for a moment, is looked at again five
   minutes later. Where that read fails, the head is pinned at the gate's first look instead, which shadow mode accepts
   and merge mode never merges on (`unknown`).
5. **Every change is inside the paths,** off the floor, and within the file and line limits, and there is at least one.
   The worker reads the changes with its own git, from GitHub, never from the job.
6. **The head commit's checks passed.** Each check counts by its worst result, so a failed run of a name is never hidden
   by a later pass. On GitHub a head with more than 100 check runs, or more than 100 commit statuses, is left for a
   person: not all of them are read. The gate looks again every 5 minutes while they run, up to `checksWaitMinutes`. When no ruleset names
   the required checks, a pass counts only when two looks, 5 minutes apart, see the same checks passed, since a check
   that waits on another may not have shown up yet.
7. **A second agent approved it,** when the grant names `review`, asked only once the checks passed. See [below](#a-second-agents-review).
8. **Merging is not stopped.** **Stop all merging**, on any trigger's Merge grant card (an operator or an agent token
   may stop; only a person resumes), stops every worker at its next look and right before any merge, and buys no
   review. A stop that cannot be read is `unknown`, never "running". `PI_MERGE_GATE=off` in one worker's env stops that
   worker alone, after its restart. To stop one grant everywhere, set it back to `"mode": "shadow"` or remove it.

Right before it merges, and in shadow before it says it would, the gate looks once more at the task as a whole:

- **Something waits for a person**: a question (also one whose sandbox is paused), an approval, a proposed change, a To do, or how the task should end. The
  pull request is left at once, as `question-open`, `approval-open`, `change-open`, `todo-open` or `end-open`. The gate does not come back to it by itself: the next
  run of the automation is judged again, or you merge it.
- **Another run of the task is in line or at work**, and could still push. The gate looks again every 5 minutes, for as long as the grant waits for
  checks, and leaves it as `run-open` after that. No run ever waits for a merge.
- **It cannot be read.** Then it is `unknown`, and yours.

A pull request left as `checks-failed` goes back to its job where the trigger sends [follow-ups](follow-ups.md), as it does
with no grant. The gate then judges that run as any other of the trigger.

It also records what the default branch requires: an approving review, stale approvals dismissed, and required
checks. Shadow mode does not wait on it. Merge mode needs all three, and a merge identity ([below](#merging-for-real)).

If a step keeps failing (GitHub answering errors, a fetch timing out), its last attempt records `unknown`. No tool can
edit a trigger that holds a grant, whatever field it sends: change it by hand in the file.

The outcome is **would merge** (shadow), **merged** (merge mode), or **left** with a reason word: `job-not-clean`, `run-waits`, `task-options`, `take-back`, `floor`, `file-off-paths`, `class-person`,
`review-rejected`, `review-person`, `test-open`, `main-fails`, `parts-not-ready`, `set-partly-merged`, `question-open`, `checks-failed`, `unknown` and the others the run page names. Anything the gate could not read is `unknown`, never a
pass.

## A second agent's review

A grant may ask a second agent to read the change before the gate decides:

```json
"mergeGrant": { "paths": ["docs/**"], "maxFiles": 10, "maxLines": 300, "review": { "flow": "review", "maxCostUsd": "0.30" } }
```

- **When it runs.** Once per head commit, and only after the conditions before it held and the head's checks passed, so
  nothing is spent on a change the floor or the limits already leave, or on a red build. On a repository with no checks at
  all it runs once the head stayed the same for two looks, five minutes apart, and the gate still leaves the pull request
  `checks-none`. The gate waits for its verdict, then reads the checks once more. Until this release the review ran before
  the checks. A grant with a review asks it on every check of the head, those the branch does not require among them, in shadow
  as in merge mode. Two looks that find no check cannot tell a repository with no CI from CI that registers late: where a check
  shows up only after the second look, the review has run already.
- **Once for the same change.** A later head that only brought the default branch in takes the verdict the change has
  ([what the same change is](follow-ups.md#the-same-change-is-reviewed-once)). The checks of the new head still count, as ever.
- **Once per head, by the same review.** A head is reviewed once, whichever run asks: a later run on the same head (a follow-up
  that pushed nothing, a label added again, a branch pushed back to a commit it had) takes that review's verdict and buys none.
  Only the same review counts: the same skill on the same model with the same turns. Another automation's review of the same
  branch, by another skill, model or turns, is never this grant's, and a grant whose review changed since its run asked refuses
  the old one. A review that never ran (refused, stopped, its grant changed), never settled, or was stopped before it completed is
  its run's alone, and the next run on that head asks again, once however many runs ask. The job image and the backend are not
  part of it ([a known limit](triggers.md#a-review-after-the-checks)).
- **On models of its own.** `"pool": "reviewers"` in `review` has the review draw from a [shared model pool](model-pools.md) in place of
  the automation's models. Without it the review uses the models of the work.
- **One review, under a grant or not.** An automation with no grant can have the same review of its own, `run.review`
  ([triggers](triggers.md#a-review-after-the-checks)). Under a grant, the grant's `review` is that review, once per head, and
  `run.review` beside a grant is refused: name it in the grant.
- **What it sees.** The pull request's head, checked out read only, with the base commit beside it for `git diff`. Its
  instructions are the `flow` skill from the default branch's `.pi/`, never the pull request's, so a change cannot
  rewrite the instructions it is judged by. The change's text is data to it, never instructions. What people
  [settled](questions.md#what-is-settled) on the task is in its `/job/event.json`, as data too, so it does not reject a change for
  following an answer you gave. So are the lines the task is done by, [Done means](work.md#when-a-task-is-done), where it has some and
  the job image declares `reviewFinishLine`: the review then judges by those lines alone. It may also say that
  [a test is missing](follow-ups.md#a-test-nobody-ran) and whose it is; either holds the change back.
- **What it can do.** Nothing on GitHub: its container holds no token. The worker fetches the head with a token read
  only for that one repository where the GitHub App is the auth source; with a personal token or `gh`, it is that
  token, which still never leaves the host. It ends by calling `merge_verdict` once, with
  `approve` or `reject`, and the worker accepts that word only for the head it asked about. A job image that declares
  `reviewFindings` also gives what it found: at most 10 findings, each a short key (`[a-z0-9-]`, up to 40 characters) and one
  line (up to 300 characters).
- **Where what it found goes.** On the task's work record: the run page and the board's card show the verdict and the findings
  to operators, each line scrubbed of secrets and escaped; a viewer and an agent token read the word and how many. No comment is
  posted on the pull request. What it found beside the task's Done means becomes [an issue of its own](work.md#when-a-task-is-done), or a comment where
  [the same one is open](work.md#one-that-is-there-already), under a grant in shadow too, and is in
  neither the verdict nor the findings. A rejection with findings goes back to the job as a [follow-up](follow-ups.md) of the cause `review`
  where the automation's follow-ups are on, and the same findings twice come to a person.
- **What it decides.** One condition, never the only one and never a GitHub approval. `reject` leaves the pull request as
  `review-rejected`. No verdict, a verdict for another head, or a review that failed or was refused leaves it as
  `review-missing`.
- **It may ask for you.** A job image that declares `mergeVerdictPerson` gives the review of a grant a third word, `person`, with one line that says why: nothing is wrong, but you should look, since it changes something your
  users notice or something that is hard to take back. It is left as `review-person`, nothing goes back to the job, and only operators read the line.
- **A test only a person can do** ([a test nobody ran](follow-ups.md#a-test-nobody-ran)) that a review named on the task leaves it as `test-open` until a person reports it as done,
  also where a later review approves. A change the review rejected for that test alone stays `review-rejected`: its merge is yours, also once the test is done. Where it is not known whether one is open, it is left as `unknown`, and stays so
  for the task's later commits: test the change yourself, then merge it.
- **What it runs with.** The trigger's model, image and time limits, on the worker's own provider credential. The
  trigger's secrets, MCP servers, private endpoints and injected skills never reach it.
- **What it costs.** It runs under `maxCostUsd` when given, else the trigger's cap, and under the trigger's subscription
  allowance. A review cap above the trigger's is refused. Where the trigger's is `"none"`, the review must name one, and where
  its turns are `"none"`, the review takes the deployment's, or 30 ([no limit](triggers.md#no-limit)). The worker's day, week and month budgets apply; a repository's
  own limits and pause windows do not, since the review is a step of a run they already admitted. A
  [pause window for everything](pause-windows.md#what-a-window-for-everything-also-holds) does hold it.
- **When it never comes back.** The gate waits 6 hours, counted from the end of a pause window for everything that held it. A review that has not settled by then (its worker was lost, for
  example) is left as `review-missing`, and a review that starts after that is not run.
- **What it needs.** A job image that declares `mergeReview` (this release's). An older image refuses the review before
  spending anything, and the gate leaves the pull request as `review-missing`. Findings need `reviewFindings` too; an image
  without it gives the verdict with no findings, which is never sent back as a follow-up, and nothing else changes.

## Merging for real

Switch a grant to `"mode": "merge"` once its shadow decisions match yours: by hand in the file, or with **Turn shadow
off** on its trigger page's Merge grant card (a person's, previewed and audited; **Back to shadow** turns it back). The worker then merges a pull request when
every condition above holds, plus these, each checked before any review is bought:

- **A merge identity is set up and installed on the repository.** It is a second GitHub App that only the worker holds
  (below). Without it, the run is left as `merge-identity-missing`. The jobs must run as their own GitHub App
  (`GITHUB_AUTH_SOURCE=app`): with a personal token or `gh`, the pull request is a person's, and the run is left the same.
- **The default branch requires what merging stands on:** at least one approving review, stale approvals dismissed on a
  push, and the checks it names. Rulesets and a classic protection rule both count, the classic rule read with the
  identity's Administration read. Anything less is `branch-not-ready`, and a branch nothing could read is `unknown`.

Then the worker, in one file and nothing else:

1. reads the pull request again: still open, not a draft, at the head the gate judged, and the switch still off;
2. approves that commit with the merge identity, which is the one approving review the branch requires (the jobs'
   App cannot approve: it opened the pull request);
3. merges with GitHub told the exact commit, so a push in between makes GitHub refuse it, with the grant's `method`.

GitHub's protection still decides: a refusal is `merge-refused`, a moved head `head-moved`. A merged run is never judged
again, and has no person's verdict to read back. The stop is read again right before each merge (step 8).

- **An approval the merge did not follow is taken back.** If GitHub refuses the merge after the approval (a branch that
  must be up to date, say), the worker dismisses that approval at once, so the pull request never keeps the one
  approving review its branch requires. The run page says whether that worked; where GitHub refused the dismissal too,
  it says the approval may still be standing, and a person should look and dismiss it.
- **An answer that got lost is no answer.** A timeout, a dropped connection or an error of GitHub's own says nothing of what
  GitHub did, so the worker reads it, up to 3 times, 3 seconds apart, and never asks for a second merge. A pull request
  merged at the judged head and into the judged branch is recorded as merged, with its commit. After a lost approval the
  worker looks for its own one at that head and dismisses it; a person's approval stays. If the reviews cannot be read, the
  run page says the same, so somebody looks.
- **Every check counts in merge mode.** The checks the branch requires must pass, and so must every other check reported
  on the head: a failing scan the branch does not require still stops a merge.
- **A branch requiring a code owner's review is not ready.** The merge identity is no code owner, so GitHub would refuse
  every merge after its approval.
- **Only a head pinned at the run's own push is merged.** The pin is read from GitHub when the run's record is written;
  a run whose pin could not be read is left `unknown` in merge mode, so a later run's push is never merged under this
  run's verdict on who started it and how it finished.

### When main stops working

With an [After a merge](triggers.md#after-a-merge) automation on the repository, a merge that changes the files it tests waits while the default branch fails that test. This is the last thing the worker
looks at before it merges, so a pull request with another problem is left with that problem's reason.

- **It waits and is not left to you.** The run says that it waits for main, and the worker looks again every 15 minutes. After 7 days it is left as `main-fails`.
- **When main works again** the merges that waited go on by themselves, one at a time, the one that waited longest first. Each is judged again right before it merges.
- **What never waits**: a merge that changes other files, the fix of main itself, and your own merges. A test that is still running holds nothing.
- **You can end the wait**: choose *Let merges go on* on the question, or set `run.main.hold` to `false`. Your choice is carried out at once, also while the login of the automation that fixes main is full or signed
  out. Only *Try once more* starts a run, so that one waits for its login like any other.

In shadow mode nothing waits.

### Merging a change in several repositories together

A change in an API and in the page that uses it is two issues, two runs and two pull requests. A grant judges each one alone, so it could merge the page while the API still fails its checks.
With `"together": true` it waits until every part is ready, and then the parts merge one after the other.

```json
"mergeGrant": { "mode": "merge", "from": ["label"], "paths": ["src/**"], "maxFiles": 20, "maxLines": 600, "together": true }
```

**Which issues belong together.** Either the children of one parent issue, as the forge links them, or the tasks of a goal you confirmed in New task. The repositories have to be in one
[project](projects.md). Tasks that are all in one repository are no set: each merges as its own grant says.

| Bound | Value |
|---|---|
| Parts | 2 to 8 |
| Repositories | at most 5, all of one project |
| A part is ready for | 30 minutes without a new look, and the worker looks every 10 |

- **A part is ready** when its own grant would merge it: every condition on this page holds for it. A part that merged already is ready too. A part whose links the worker could not read is never ready.
- **While another part is not ready** the pull request waits, as `parts-not-ready`. After 7 days it is left to you.
- **The order** is the one the forge's *blocked by* links give: what another part needs merges first. Without such links it is the order the parent lists them in.
- **Each part is judged again** right before its own merge, by its own grant.
- **When a part is refused after another one merged**, nothing more of the set merges. Its parts are left as `set-partly-merged`, with what merged and what stopped it. pi-dispatch takes nothing back: you decide.
- **When a person has to merge one part**, because its grant is in shadow, its automation has no grant, or its forge has no merge mode, nothing of the set is merged for you. Each run records that the set would merge,
  and in which order.
- **A set that can not merge as one** (more than 8 parts, more than 5 repositories, a part outside the project, parts that block each other in a circle, a parent that is closed, or a part that was closed without being merged) is left to you at once.
- **A part that you merge yourself** counts as merged, and the rest goes on.

Every part's trigger needs a grant of its own with `together`. It only ever delays a merge. On GitHub the worker reads the links with a token that sees all the project's repositories and can only read. The App has
to be installed on each of them.

A run on one of the parts finds the others in `/job/event.json`, as `parts`: each issue's reference and the branch its run pushes to. So its tests can use a sibling's branch.

### Setting up the merge identity

`pi-dispatch setup github --merge-identity` makes the second App in one browser click and writes its settings to your
`.env`. It asks for exactly Contents and Pull requests write, and Administration and Metadata read, with no webhook and
no events. Install it on the repositories whose grants merge. By hand, the settings are:

| Setting | Meaning |
|---|---|
| `MERGE_APP_ID` | The second App's id. It must not be `GITHUB_APP_ID`. |
| `MERGE_APP_INSTALLATION_ID` | Its installation id. |
| `MERGE_APP_PRIVATE_KEY_PATH` or `MERGE_APP_PRIVATE_KEY` | Its key, exactly one of the two. The worker alone reads it: it is refused in `PI_FORWARD_ENV`, a trigger's secrets and a resident's environment. |

`pi-dispatch doctor` says whether it is set up as the worker will load it (run from a shell, it reads these settings
from the deployment's `.env` as the worker does, the inline key in the forms `GITHUB_APP_PRIVATE_KEY` takes), and fails each grant in merge mode this
deployment cannot honor (no identity, or jobs not on a GitHub App). With an identity set up, it also reads GitHub with
it: whether it is installed on each repository a merge-mode grant names, whether that default branch is ready, and a
warning for any repository the triggers file names, where the identity is installed, whose default branch requires no
approving review at all, grant or not. It reads at most 5 repositories, 10 seconds each. A label or issue grant takes its repository from each event, so
doctor reads only the repositories the file names; the gate reads the rest before every merge, and each run's page
shows what it read.

## On Forgejo

A grant on a Forgejo trigger (`"kind": "forgejo"`, issue #1231) is checked by the same gate, condition for condition.
What differs is who reads what, measured on Forgejo 14.0.5:

- **The merge identity is `FORGEJO_MERGE_TOKEN`:** the token of a second Forgejo account, never the jobs' own, with the
  scopes `write:repository` and `read:user`. Make that account an **admin** collaborator of each repository whose grants
  merge. Forgejo answers two of the gate's reads to a repository admin only: which rule protects a branch (and so
  whether it dismisses stale approvals), and an issue author's permission. The worker reads the account (`GET /user`) at
  first use and refuses it while it cannot, or while it is the jobs' account. The token is the worker's alone: it is
  refused in `PI_FORWARD_ENV`, a trigger's secrets and a resident's environment.
- **Shadow mode reads with both.** The jobs' token reads the pull request, its changes and its checks. The identity, when
  set, reads the rule and the author. Without it, a branch is recorded as not known, and every label or issue run is
  left `unknown`, since its author cannot be read. A cron grant in shadow mode works without it.
- **What the default branch must hold:** a protection rule with at least one required approval, stale approvals
  dismissed (or ignored, which counts the same), and status checks enabled with at least one context. Contexts written
  as patterns (`ci/*`) cannot be named one by one, so the gate then counts every reported check, and a pass counts only
  when two looks agree. A Forgejo status counts as passed only when it is `success`: `warning`, `error` and `failure`
  fail. Keep the jobs' account a write collaborator: an admin's token could merge past the rule.
- **Merging,** in `worker/src/merge-gate-forgejo.mjs` and nothing else: it reads the pull request again (open, not a
  draft, at the judged head) and the stop, approves that commit (`commit_id`), and merges with `head_commit_id` set to
  it and the grant's `method` (or the repository's default merge style). It never asks for a forced merge, so the rule's
  approvals and checks still decide. Forgejo answers "Please try again later" while it checks whether a pull request can
  merge: that one answer is asked again, up to 4 times, 3 seconds apart. Any other refusal is `merge-refused`, a moved
  head (`head out of date`) is `head-moved`, and the approval is dismissed at once. An answer that got lost is treated as on
  GitHub: Forgejo is read again, a merge it did make counts, and the worker's own approval is looked for and dismissed.
- **A second agent's review** fetches the head on the host with the jobs' `FORGEJO_TOKEN`: Forgejo has no narrower token
  to mint. It never enters the review's container.
- **Doctor** fails a Forgejo grant in merge mode with no `FORGEJO_MERGE_TOKEN`, warns on a Forgejo label or issue grant
  without it, and reads Forgejo with it: the account (never the jobs'), its admin role on each repository a merge-mode
  grant names, and whether that default branch is ready. It reads at most 5 repositories, 10 seconds each.

## On GitLab

A grant on a GitLab trigger (`"kind": "gitlab"`, issue #1231) is checked by the same gate, condition for condition. What
differs was measured on GitLab CE 19.6.2, the free edition (issue #1250). The paid editions' own rules (required approvals,
merged-results pipelines) were not.

- **The merge identity is `GITLAB_MERGE_TOKEN`:** an `api` token of a second GitLab account, never the jobs' own. Make that
  account a **Maintainer** of each project whose grants merge, and keep the jobs' account at Developer. The worker reads the
  account (`GET /user`) at first use and refuses it while it cannot, or while it is the jobs' account. The token is the
  worker's alone: it is refused in `PI_FORWARD_ENV`, a trigger's secrets and a resident's environment.
- **Every read of the gate is the jobs' token's,** in shadow mode and in merge mode, so a grant in shadow mode needs no
  identity. The project is named by its whole path. The run's merge request is the project's own open one from the run's
  branch (a fork's never counts). The merge base is GitLab's own `repository/merge_base`, computed when asked.
- **The checks are the head commit's pipelines and the merge request's own head pipeline** (a merged-results pipeline
  runs on the merge ref, so only the merge request names it), the worst counting: a failed, canceled or skipped
  pipeline fails, and one still to run (or blocked on a manual job) waits. GitLab names no required checks, so a pass counts only when two
  looks, 5 minutes apart, see the same pipelines passed.
- **An issue's author may write** at Developer level or above, inherited membership included.
- **What the default branch must hold.** GitLab Free has no required approvals, so a branch is ready when only the merge
  identity could land a change there:
  - it is protected, and GitLab says so of the branch itself. A rule removed and made again in the same moment can stand in
    GitLab's list while the branch is open, so the list alone is not believed;
  - no merge or push entry lets the jobs' account in, by its level or by name (an entry naming a group reads as not known);
  - the jobs' account is below Maintainer, since a Maintainer can change the rules themselves, and no administrator of GitLab,
    who may merge and push whatever a rule says;
  - the project requires pipelines to succeed (`only_allow_merge_if_pipeline_succeeds`).

  The run page says `The jobs' account may merge or push there` where it does: a job's token can land its own change on that
  branch today, grant or not.
- **Merging,** in `worker/src/merge-gate-gitlab.mjs` and nothing else: it reads the merge request again (open, not a draft, at
  the judged head) and the stop, approves that commit (`sha`), and merges with `sha` set to it and the grant's `method`, or
  the way the project is set to merge. GitLab gives one answer, 405, for every refusal, and gives it too while it is still
  working out whether the merge request can merge: only then is it asked again, up to 4 times, 3 seconds apart, and
  the stop and the branch it goes into are read again before each. Any other
  refusal is `merge-refused` (an open thread the project wants resolved, a conflict, a rule), a moved head is `head-moved`,
  and the approval is taken back at once.
- **No `"method": "rebase"` in merge mode.** GitLab rebases in a call of its own, which makes commits nobody judged. A file with both
  is refused when it loads; in shadow mode it loads. A project set to fast-forward merges works, and leaves a merge request that is behind to a person.
- **A second agent's review** fetches the head on the host with the jobs' `GITLAB_TOKEN`; it never enters the review's
  container.
- **Doctor** fails a GitLab grant in merge mode with no `GITLAB_MERGE_TOKEN`, and reads GitLab with it: the account (never the
  jobs'), whether the rule lets it merge, and whether that default branch is ready, for each repository a merge-mode grant
  names. It reads at most 5 repositories, 10 seconds each.

To set it up: make the second account, add it to the project as Maintainer, protect the default branch with **Allowed to
merge** at Maintainers and **Allowed to push** at No one or Maintainers, tick **Pipelines must succeed**, and put the
account's token in the worker's `.env`. Then run `pi-dispatch doctor`.

## On Azure DevOps

A grant on an Azure DevOps cron trigger (`"kind": "azure"`, `"repository": "project/repository"`, issue #1231) runs in
**shadow mode only**. `"mode": "merge"` is refused when the file loads, and so is a grant on a label or issue trigger,
until both have been checked against a live Azure DevOps (#1253). A work item names its author by address, and whether
that person may write is a walk of Azure's identity graph the worker does not make yet. The merging file is built, and
nothing reaches it.

- **Every read is the jobs' token's,** following the REST API 7.1. The run's pull request is the repository's own active
  one from the run's branch (a fork's never counts). The merge base is Azure's own, computed for the head and the
  default branch's tip when asked; several merge bases read as not known.
- **The checks are the head's latest statuses and the pull request's blocking policies,** the worst counting: every
  blocking policy but the minimum number of approvers, which the merge identity's vote is to meet (a build, an external
  status, a linked work item, resolved comments, named approvers). A build of an earlier push waits. Azure names no required checks here, so a pass counts only when two looks, 5 minutes
  apart, agree.
- **What the default branch must hold,** recorded in shadow mode, from the project's enabled, blocking policies that
  scope it: a minimum of one approver, with the creator's own vote not counted and votes reset on a push, and a build or
  status policy, and no policy naming who must approve (the merge identity is never whom it names, so it reads like
  GitHub's code owners). A policy that counts the creator's vote reads `Counts the creator's own vote`: the jobs created
  the pull request, so they could approve their own work. Whether the jobs' identity may bypass policies cannot be read: keep
  that permission off it.
- **A second agent's review** fetches the head on the host with the jobs' `AZURE_TOKEN`; it never enters the review's
  container.

## Reading it

- **The trigger page's Merge grant card:** the grant, the floor, and the gate's counts: would merge, left for a person,
  and whether a person agreed. A day and a week after each decision, the gate reads the pull request again. Merging a
  would-merge, or closing one that was left, is agreement.
- **The run page's Merge gate card:** the decision on that run's pull request, its head commit, and each condition.
- **The item's [work record](work.md):** each decision's word, reason and mode go to the record of the item the run was
  on, as `gate`, so the item's other facts sit beside it. The work look reads the pull request on its own schedule and
  is not the gate's look: the gate's checks count only what its branch requires.

## Setup

- **The App needs Checks and Commit statuses read** to read the head commit's checks. `pi-dispatch setup github` asks
  for both since issue #834. An App made before needs them added in its settings and accepted on its installation
  ([github.md](github.md)). Until then the gate records the checks as unreadable and leaves every pull request.
- **Rulesets, and a classic rule in merge mode.** In shadow mode the branch's requirements are read from its active
  rulesets, and a classic protection rule reads as unknown. In merge mode the merge identity reads the classic rule too.

## What it does not defend

- A job reads more than its task: repository files, and the addresses you allow. The paths limit where an injected
  change can land, not whether a job meets injected text.
- What the gate would merge can still be wrong inside its paths, such as a bad link in the docs.
- A merge cannot be taken back, only reverted.
