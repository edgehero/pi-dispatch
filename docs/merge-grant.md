# Merge grants: letting the worker merge some work

A merge grant (issue #834) is a person's permission, written in the reviewed triggers file, for the worker to merge the
pull requests one trigger's runs open, under conditions it checks itself. **Only shadow mode is built:** the worker
checks every condition and records whether it would merge, and a person still merges. The trigger page shows how often
a person agreed, so you can judge the gate before anything merges for real.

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
| `mode` | `shadow` (the default, and the only mode built). `merge` refuses the file until merging is built. |
| `from` | Which runs it covers: `cron` when absent. A label or issue trigger must say `["label"]` or `["issue"]`. |
| `paths` | Required. 1 to 32 paths relative to the repository root. `*` stays inside one folder, `**` crosses folders and stands alone, and `?` is one character. |
| `maxFiles`, `maxLines` | Required. At most this many changed files (1 to 200) and changed lines (1 to 5,000). |
| `allowManifests` | `true` takes manifests and lockfiles off the floor (below). False when absent. |
| `method` | `merge`, `squash` or `rebase`, for when merging is built. The repository's default when absent. |
| `checksWaitMinutes` | How long the gate waits for the head commit's checks, 5 to 720. 120 when absent. |

- **Where it is allowed.** GitHub only. A grant works on a [cron trigger on a repository](triggers.md#a-cron-trigger-on-a-repository),
  a label trigger or an issue trigger. It is refused on a comment or pull request trigger, beside `mayMerge`, beside
  `command` or `replicas`, and on any other forge.
- **Who can write it.** Only a person, in the reviewed file. No console tool and no `dispatch_*` tool can set it, and
  nothing in a repository can.

## The floor: never merged, whatever the paths say

- **What every later job loads:** `.pi/` and `.agents/` anywhere, and the root `AGENTS.md` and `CLAUDE.md` files.
- **CI and review rules:** `.github/`, `CODEOWNERS` at the root and in `docs/`, `.gitlab/`, `.forgejo/`, the other CI
  folders and files, `.gitmodules`, and `.gitattributes` at any depth.
- **Renames, copies, symlinks, submodules and binary files.** Git counts no lines for a binary file, so one is always left
  for a person.
- **Manifests and lockfiles:** `package.json`, `package-lock.json`, `go.sum`, `Cargo.lock` and their kind, unless the
  grant says `allowManifests: true`. A lockfile can point at harmful code, and CI runs it before any merge.

## What the gate checks

After each completed run of the trigger, the worker checks, in this order:

1. **The trigger still grants this run.** If the trigger changed, the run is left as `grant-changed`.
2. **The issue's author can write.** This applies to a label or issue run only. A cron run's task is the file's.
3. **The run finished clean.** It completed with its flow and no failed extension, by the runner's own report.
4. **The pull request is the run's own.** It is open and not a draft, has the run's branch as its head, was opened by
   this worker's GitHub identity, and targets the default branch. Its head is pinned at the gate's first look, right after
   the run: if anything pushes to the branch after that, the run is left as `head-moved`.
5. **Every change is inside the paths,** off the floor, and within the file and line limits, and there is at least one.
   The worker reads the changes with its own git, from GitHub, never from the job.
6. **The head commit's checks passed.** Each check counts by its worst result, so a failed run of a name is never hidden
   by a later pass. The gate looks again every 5 minutes while they run, up to `checksWaitMinutes`. When no ruleset names
   the required checks, a pass counts only when two looks, 5 minutes apart, see the same checks passed, since a check
   that waits on another may not have shown up yet.
7. **The switch is off.** `PI_MERGE_GATE=off` in the worker's env stops the gate everywhere.

It also records what the default branch requires: an approving review, stale approvals dismissed, and required
checks. Shadow mode does not wait on it. Merging for real will need all three.

If a step keeps failing (GitHub answering errors, a fetch timing out), its last attempt records `unknown`. No tool can
edit a trigger that holds a grant, whatever field it sends: change it by hand in the file.

The outcome is **would merge**, or **left** with a reason word: `job-not-clean`, `floor`, `file-off-paths`,
`checks-failed`, `unknown` and the others the run page names. Anything the gate could not read is `unknown`, never a
pass.

## Reading it

- **The trigger page's Merge grant card:** the grant, the floor, and the gate's counts: would merge, left for a person,
  and whether a person agreed. A day and a week after each decision, the gate reads the pull request again. Merging a
  would-merge, or closing one that was left, is agreement.
- **The run page's Merge gate card:** the decision on that run's pull request, its head commit, and each condition.

## Setup

- **The App needs Checks and Commit statuses read** to read the head commit's checks. `pi-dispatch setup github` asks
  for both since issue #834. An App made before needs them added in its settings and accepted on its installation
  ([github.md](github.md)). Until then the gate records the checks as unreadable and leaves every pull request.
- **Rulesets, for now.** The branch's requirements are read from its active rulesets. A classic protection rule reads
  as unknown.

## What it does not defend

- A job reads more than its task: repository files, and the addresses you allow. The paths limit where an injected
  change can land, not whether a job meets injected text.
- What the gate would merge can still be wrong inside its paths, such as a bad link in the docs.
- A merge cannot be taken back, only reverted.
