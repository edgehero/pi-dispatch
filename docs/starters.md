# Starters

A starter sets up one kind of work in a single Confirm: its triggers, the flows they run, a desk that keeps a page about
them, a project with a small day cap, and the model roles they run on. Nine ship with pi-dispatch. You can also bring
your own from a folder or from a GitHub repository pinned to a commit.

Each starter's README says what it does, what a typical day costs, what it needs from you, and which outside tools you
might connect. They are in `worker/starters/` in this repository, in the worker's package, and in the console's package
beside its bundles, where the console reads them.

## The nine

| Starter | For | Day cap | Typical day |
|---|---|---|---|
| `dev-light` | Fixes issues you label `pi:fix`, answers `@pi`, tidies the folder at night | $10 | about $4 |
| `dev-team` | Light, plus a first review of every pull request, answers to requested changes, weekly house rules, a triage board | $30 | about $15 |
| `maintenance` | Dependency upgrade notes and fixes, two health targets measured every hour, CI triage when main has been red for more than 24 hours, daily vulnerability triage, Friday release notes as a draft | $8 | about $3 |
| `docs` | A nightly sweep that keeps the docs true to yesterday's commits, a weekly audit, optional notes on each pull request | $6 | about $2.50 |
| `support` | Answers the questions you label `pi:answer`, citing a source for every claim or handing it back, weekly doc gaps | $10 | about $5.50 |
| `marketing` | Drafts in your voice from what you drop in `inbox/`, a weekly post and a monthly newsletter. Nothing is sent | $3 | about $0.50 |
| `sales` | Follow-up drafts from call notes in `calls/`, a file per lead, a Monday pipeline summary. Nothing is sent | $4 | about $2 |
| `research` | A morning digest from the sources you list, ranked against your interests, and optional deep dives | $2 | about $0.50 |
| `founder-weekly` | Every Monday one page: what moved, what is stuck, the three decisions only you can make | $1 | about $0.20 |

What they share, from what works for teams that use agents every day:

- **A person starts the paid work.** A label, a comment or a dropped file starts a run; only the schedules start on
  their own, and those stop at once when there is nothing to do. "Nothing to do" is a successful run.
- **Nothing is merged, closed, sent or published.** Fixes are draft pull requests, reviews are comments, and the
  business starters write files in `drafts/` and `out/`. A person does the last step.
- **Little noise.** A review comments on serious problems only, at most five times. Daily checks keep one tracking issue
  each instead of opening a new one. At most two pi pull requests are open at a time.
- **Every claim has a source.** A support answer, account notes or a deep dive cites a doc, a file, an issue or a page
  for each claim, and hands the question back when it cannot.
- **Two models.** `strong` writes code and final text; `cheap` reads, sorts and drafts. `explorer` sizes and searches,
  and uses `cheap` unless you map it.

## Applying one

On the console, **Starters** lists them, and each starter's page shows its README, its files and the form. Or tell the
Assistant what you want: it asks what the deployment is for, where the work lives and which of your models does what,
then proposes the starters as one card you confirm.

The form asks for:

- **Where the work lives**: a repository on a forge (`owner/name`), a folder on this computer, or both. A schedule that
  only reads and writes through GitHub (CI triage, release notes, the house rules, the weekly doc gaps) runs on the GitHub
  repository itself and needs no clone. One that changes files (the nightly tidy, the docs sweep, the business
  starters' drafts) runs on a folder: a clone of the repository will do. The folder must be a git repository with a
  commit. On Azure DevOps a work item belongs to a project and names no repository, so a label or comment there works in the
  repository you gave (`run.repository`).
- **The parts to leave out**, and the optional parts to add.
- **A lower day cap**, if you want one.

The preview shows every file each write changes: the triggers and desks added to `triggers.json`, the project in
`projects.json`, its cap in `scoped-limits.json`, and the starter's files. It refuses, and writes nothing, when:

- a role a part runs on is not mapped to a model you hold (map `strong` and `cheap` on Models, or in the Assistant);
- the deployment already answers comments on that forge, or already uses one of the starter's labels (leave that part
  out);
- the starter is applied already, a schedule or a resident of the same name exists, or the folder is not a git repository;
- the job image on this host has no registry digest yet, for a starter with a desk (run `pi-dispatch up`).

Applied together, two starters on the same repository or folder share one project, with the larger of their caps. A
repository or folder already in a project shares that project and its cap.

### What a starter measures

`maintenance` sets up two [health targets](watch.md) of the repository, measured every hour without a model: `main-green`,
met while the default branch was red for at most 24 hours, and `security`, met while no issue with the label `security` is
open. pi-dispatch keeps one issue for a target that is off and closes it once the target was met for 6 hours.

- The CI triage runs only on a morning when `main-green` is off. A target that could not be read counts as not known, so
  the triage runs that morning too.
- The vulnerability check runs every day, since a new vulnerability can appear on a day when nothing changed here.
- Create the label `security` first. Without it that target reads "not known".
- It works on GitHub, GitLab and Forgejo. The two checks themselves run on GitHub alone.

The parts list has it as `health`. Leave it out and the CI triage runs every morning. The preview says the same when it
cannot be measured: on Azure DevOps, in a deployment without a projects file, or when the project the starter joins does not
hold the repository.

### What the Confirm writes

1. `starters/<name>/` beside `triggers.json`: its flows in `skills/`, its desks' instructions in `desk/`, its README and
   `starter.json`, and a ledger, `applied.json` (mode 0600), of what it added: each file with its sha256, one digest over
   them (`filesDigest`), the release or the commit it came from, and each trigger and desk as it was written. A ledger
   from before version 2 keeps only the entries' digests; it still undoes as before.
2. A project of its repository and folder, named after the starter, with its day cap.
3. Its triggers, each with `run.skillsDir` pointing at its `skills/` and a `"starter": "<name>"` tag, and its desks, each
   a resident with `"starter": "<name>"`. A schedule's id is `<starter>_<part>`, so two starters never collide.
   What it measures is one entry of `watchSources`, `<starter>-health`, with a watch rule that keeps its issues.

Each write checks the file is as the preview read it. If a later write is refused, the earlier ones are taken back. If
taking one back is refused too, the ledger says `partial`, and Undo finishes the job.

The flows are written on this computer only. On a fleet, a worker on another host that runs one of the triggers needs the
same `starters/` folder.

### Each machine's copy

Every doctor run reads each `starters/<name>/` beside its triggers file and prints one line per starter: how many files
its copy holds and the start of their digest. It publishes the digest with what the host's jobs can load, so the Starters
page can compare it with the console's own copy and name a machine whose copy differs ("build3 has another copy of its folder"). Copy the
folder from the console's computer to that machine, then run `pi-dispatch doctor` there to check again. A copy that does
not read as a starter's (a link, a file outside `starter.json`, `README.md`, `skills/` and `desk/`) is a warning line, and
a machine whose doctor has not run since its upgrade is not named: its copy is not known.

The digest is the one the ledger keeps (`filesDigest`), so you can check a copy by hand in its folder:

```
find . -type f ! -path './applied.json' ! -path '*/.*' | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum | sha256sum
```

(`shasum -a 256` in place of `sha256sum` on macOS.) It prints the hex after `sha256:`. A name that starts with a dot is never
one of a starter's files (`.previous/` is one), so it is left out, and a starter that holds one is refused; so is one with a
file named as a half-written file is (`<name>.<digits>.tmp`).

## Its desk

A starter's desk is a resident whose command is `/desk <skill>`: it reads its instructions from the starter's `desk/`
folder, which its worker mounts read-only at `/starter`. `/desk <skill> every=<minutes>` sets how often it writes its
page, 10 to 1440 minutes (60 when left out); a starter or an entry that names any other is refused. Each cycle it reads the new lines of its feed (the runs of the
starter's triggers), writes a page of numbers, a table and a list, and asks at most three questions, which you answer in
the console. It runs on the `cheap` role and holds a small part of a day ([residents](residents.md)).

A desk sees each run's item number, outcome, reason and cost, not what an issue or a pull request says: a model-side
resident holds no forge credential. A person may give its entry `forgeRead`, and then it may ask its worker for an
item's text, which it is told to use for its decisions and never to copy into its page
([an item's text](residents.md#an-items-text)). A person may also give it `proposeNotes`, and then it may propose up to
three notes a day about its project, for a person to adopt ([notes](knowledge.md#notes-a-resident-proposes)); no starter
switches either on by itself. A desk whose starter has no `desk/` folder on its worker's host is refused as
`starter-missing`.

## Upgrading one

When a release changes a built-in starter, its line under Yours says that the new version is out, for example **5.8.0 is out**,
and Settings, Updates lists it beside pi and its extensions. Nothing applies it by itself.

**See the upgrade**, on the starter's own page, says what changes, and **Upgrade** opens the preview with its Confirm, with the answers you gave when you applied it
(the forge, the repository, the folder, the parts you left out or added, your lower cap):

- each file that changes, as a diff; a file you edited is kept and named, unless you tick **Take** the new version's for it;
- each trigger and desk the starter added: replaced where it is still as it was written; kept and named where you changed
  it, with the new version beside it to copy from;
- a part the new version adds: added if it is required, offered if it is optional (tick it to add it), never added unasked;
  a part you removed stays removed;
- a part the new version drops: removed where it is still as written;
- what it measures: added, replaced or removed the same way. Your own limit on a target stays, and so does a target one of
  your own schedules waits for;
- each thing it may do more of, on a line of its own: a higher cap per run or per day, a new schedule (also a part that
  becomes one), a schedule that starts more often, a new page it keeps or a higher day hold, a new egress host, a new role, an issue it keeps by itself.

The upgrade can carry nothing an apply could not: the new copy passes the same closed lists. Its writes check every file the
preview read, and a refused one puts back the earlier ones.

A starter from a folder or a repository is upgraded by typing its newer commit (never a branch or a tag; nothing here looks for
one), on From a folder or GitHub or on its page. Its files are read only at the preview, so you tick **Take its version of what I
changed** and **Add the parts it offers** for all of them at once. The first replaces the files its ledger lists; a file you added
yourself stays. Both are yours to tick: the Assistant's card proposes an upgrade without them.

A starter whose ledger is from before version 2 kept no digest of its files. Of a built-in starter they are known all the same:
the built-in starters had not changed, and this release keeps a record of their files as they shipped. So its page names a
newer version and what you changed as for any other, its upgrade replaces what you did not edit, and where nothing else differs it
offers **Record it**, which writes version 2 and changes nothing else. Of a starter from a folder or a repository the page says
that what it wrote was not kept: its upgrade writes that down first, and a file that differs from the new copy is kept unless you tick it, since
nothing can tell your edit from what was written. Doctor names each such ledger as older state until then ([upgrading a
deployment](upgrading.md#a-starters-ledger-version-2-its-upgrade-and-each-machines-copy-1324)).

### Rolling back, one step

Before an upgrade writes, what is there moves to `starters/<name>/.previous/`, with the ledger as it was. **Back to** the version before, on the
starter's page, puts it back through the same preview, in one Confirm: the files and entries the upgrade replaced, the parts it
removed, and it removes what it added. What you changed since, and what the upgrade kept of yours, stays. One step only: a
second upgrade replaces what is kept, and after a roll back there is nothing older to go back to. The Undo of an upgrade is its
roll back, and the Undo of a roll back is the upgrade again. A part you removed stays removed through each of them.

While an upgrade writes, what was there is in `starters/<name>/.previous.next/`, and a second change of the same starter
waits for it. If the console stops in the middle, that copy stays and the ledger still says what was there: the page says the
change stopped half way, and the way back puts back what was there before it. Leave the folder in place; it is the only copy.

### Its state

| State | When it says so |
|---|---|
| build3 has another copy of its folder | build3's doctor read other files in its copy of the folder ([each machine's copy](#each-machines-copy)) |
| 5.8.0 is out | this release's copy differs from the one applied |
| what it wrote was not kept | from a folder or a repository, with a ledger from before version 2: its upgrade writes that down first |
| Up to date | its files and entries are this release's, or its commit's. A file or an entry you changed is named on its page, and an upgrade keeps it |

The first that is true stands in its line, and its page says them all.

## Undoing one

**Undo** on the starter's own page removes what the ledger says the starter added and is still as it added it: its triggers,
its desks, its day cap, its project and its folder. An entry you changed since is kept and named, and so is its folder
while a kept trigger still names its flows (a worker refuses to start on a missing `skillsDir`). A desk's own folder and
its pages stay, as a deleted resident's do.

What waits in line for those triggers is cancelled with them. The preview names each task it cancels and each it keeps, with why:
one that started finishes, and one that may be another automation's stays. If the line changed since the preview, the Confirm
refuses and nothing is changed; look at a new preview. The banner says how many of how many were cancelled.
If the line cannot be read whole (Valkey does not answer, or more than 200 jobs wait), Undo is refused and nothing is changed.
If a file or the starter's folder cannot be changed once the triggers are gone, the tasks are still cancelled, the ledger says
`partial`, and Undo again finishes it.

The Undo of a built-in starter can be undone: it applies the starter again
with the same answers.

## Your own starter

A starter is a folder:

```
starter.json
README.md
skills/<flow>/SKILL.md     one per flow its parts run, and any skill a flow uses
desk/<skill>/SKILL.md      one per desk
```

`starter.json` (version 1) names the starter, says what it does and costs, and lists its parts and desks:

```json
{
  "version": 1,
  "name": "tiny",
  "label": "Tiny",
  "summary": "A nightly pass over the folder.",
  "typicalDayUsd": "0.10",
  "cap": { "dayUsd": "1" },
  "roles": ["cheap"],
  "where": ["folder"],
  "parts": [
    {
      "key": "night",
      "where": "folder",
      "trigger": {
        "on": { "type": "cron", "pattern": "0 3 * * *" },
        "run": { "kind": "local", "folder": "{{folder}}", "flow": "night", "task": "A nightly pass.", "skillsDir": "{{skillsDir}}", "model": "role:cheap", "maxCostUsd": "0.10" }
      }
    }
  ]
}
```

A starter carries instructions, roles and caps, never authority. Everything it may set is on a closed list, and anything
else refuses the starter:

- **A part's trigger**: its `on`, and `run.kind`, `flow`, `task`, `skillsDir` (always `{{skillsDir}}`), `model` (always a
  role: `role:strong`, `role:cheap` or `role:explorer`), `maxTurns` (a whole number), `maxCostUsd` (an amount; a starter
  never lifts a limit, so `"none"` is refused in either), `folder` (always `{{folder}}`),
  `repository` (always `{{repo}}`, a schedule on a GitHub repository), `github`, `progress`, `statusComment` and
  `awaitInput`. Never a command, secrets, MCP servers, an image, private endpoints or permission to merge. A schedule
  leaves out its id, and runs on the folder (`kind: "local"`, where `folder`) or on the GitHub repository (`kind:
  "{{forge}}"`, `repository`, where `repo`, `forges: ["github"]`); a part that names a forge's action words lists that
  forge in `forges`.
- **A desk's entry**: `purpose`, `command` (`/desk <skill>`, or `/desk <skill> every=<10 to 1440 minutes>`), `models` (roles), `dayHoldUsd` (within the cap),
  `reads` (only `{{starter}}.<part>`, `{{forge}}:{{repo}}` and `{{folder}}`), `pages`, `heartbeat`, `restart`, `memory`
  and `cpus`. The console sets the image, folder, worker, venue and egress.
- **Placeholders**: `{{forge}}`, `{{repo}}`, `{{folder}}`, `{{skillsDir}}`, `{{starter}}` and `{{project}}`, inside
  strings only.

The files must be regular text files (no links), at most 200 of them, 256 KiB each and 1 MiB in all.

To apply one, use the **From a folder** or **From GitHub** tab on Starters:

- `folder:/absolute/path` reads a folder on this computer.
- `github:owner/repo@<40 character commit>`, with `:<folder>` when the starter is in one, fetches that commit's archive
  from `codeload.github.com` once, at the preview (15 seconds, 5 MiB at most), and reads it without following a single
  link. The Confirm writes exactly the files you read; nothing is fetched again. A branch or a tag is refused, so what you
  read is what runs.

The preview says the starter is not part of this release, shows every one of its files in full, and names the digest of what it
read (`sha256:...`, the [digest a ledger keeps](#each-machines-copy)): the same digest means the same files, so a second
reader can check they read what you read. Add it to the source, `github:owner/repo@<commit>#sha256:<hex>` (or after a
folder's path), and a read of any other files is refused, with nothing written. Only a person applies or upgrades one: the
Assistant proposes built-in starters only.

## Reasons

| Reason | What it means | What to do |
|---|---|---|
| `starter-missing` | A desk's starter has no `desk/` folder on its worker's host | Apply the starter on that host, or delete the desk |
