# Starters

A starter sets up one kind of work in a single Confirm: its triggers, the flows they run, a desk that keeps a page about
them, a project with a small day cap, and the model roles they run on. Nine ship with pi-dispatch. You can also bring
your own from a folder or from a GitHub repository pinned to a commit.

Each starter's README says what it does, what a typical day costs, what it needs from you, and which outside tools you
might connect. They are in `worker/starters/` in this repository and in the installed package.

## The nine

| Starter | For | Day cap | Typical day |
|---|---|---|---|
| `dev-light` | Fixes issues you label `pi:fix`, answers `@pi`, tidies the folder at night | $10 | about $4 |
| `dev-team` | Light, plus a first review of every pull request, answers to requested changes, weekly house rules, a triage board | $30 | about $15 |
| `maintenance` | Dependency upgrade notes and fixes, daily CI and vulnerability triage in one issue each, Friday release notes as a draft | $8 | about $3 |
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
fleet chat what you want: it asks what the deployment is for, where the work lives and which of your models does what,
then proposes the starters as one card you confirm.

The form asks for:

- **Where the work lives**: a repository on a forge (`owner/name`), a folder on this computer, or both. A schedule that
  only reads and writes through GitHub (CI triage, release notes, the house rules, the weekly doc gaps) runs on the GitHub
  repository itself and needs no clone. One that changes files (the nightly tidy, the docs sweep, the business
  starters' drafts) runs on a folder: a clone of the repository will do. The folder must be a git repository with a
  commit.
- **The parts to leave out**, and the optional parts to add.
- **A lower day cap**, if you want one.

The preview shows every file each write changes: the triggers and desks added to `triggers.json`, the project in
`projects.json`, its cap in `scoped-limits.json`, and the starter's files. It refuses, and writes nothing, when:

- a role a part runs on is not mapped to a model you hold (map `strong` and `cheap` on Models, or in the fleet chat);
- the deployment already answers comments on that forge, or already uses one of the starter's labels (leave that part
  out);
- the starter is applied already, a schedule or a resident of the same name exists, or the folder is not a git repository;
- the job image on this host has no registry digest yet, for a starter with a desk (run `pi-dispatch up`).

Applied together, two starters on the same repository or folder share one project, with the larger of their caps. A
repository or folder already in a project shares that project and its cap.

### What the Confirm writes

1. `starters/<name>/` beside `triggers.json`: its flows in `skills/`, its desks' instructions in `desk/`, its README and
   `starter.json`, and a ledger, `applied.json` (mode 0600), of what it added: each file with its sha256, one digest over
   them (`filesDigest`), the release or the commit it came from, and each trigger and desk as it was written. A ledger
   from 5.6.0 to 5.7.8 is version 1 and keeps only the entries' digests; it still undoes as before.
2. A project of its repository and folder, named after the starter, with its day cap.
3. Its triggers, each with `run.skillsDir` pointing at its `skills/` and a `"starter": "<name>"` tag, and its desks, each
   a resident with `"starter": "<name>"`. A schedule's id is `<starter>_<part>`, so two starters never collide.

Each write checks the file is as the preview read it. If a later write is refused, the earlier ones are taken back. If
taking one back is refused too, the ledger says `partial`, and Undo finishes the job.

The flows are written on this computer only. On a fleet, a worker on another host that runs one of the triggers needs the
same `starters/` folder.

### Each machine's copy

Every doctor run reads each `starters/<name>/` beside its triggers file and prints one line per starter: how many files
its copy holds and the start of their digest. It publishes the digest with what the host's jobs can load, so the Starters
page can compare it with the console's own copy and name a machine whose copy differs ("Differs on build3"). Copy the
folder from the console's computer to that machine, then run `pi-dispatch doctor` there to check again. A copy that does
not read as a starter's (a link, a file outside `starter.json`, `README.md`, `skills/` and `desk/`) is a warning line, and
a machine whose doctor has not run since its upgrade is not named: its copy is not known.

The digest is the one the ledger keeps (`filesDigest`), so you can check a copy by hand in its folder:

```
find . -type f ! -name applied.json ! -path './.previous/*' | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum | sha256sum
```

(`shasum -a 256` in place of `sha256sum` on macOS.) It prints the hex after `sha256:`.

## Its desk

A starter's desk is a resident whose command is `/desk <skill>`: it reads its instructions from the starter's `desk/`
folder, which its worker mounts read-only at `/starter`. `/desk <skill> every=<minutes>` sets how often it writes its
page, 10 to 1440 minutes (60 when left out); a starter or an entry that names any other is refused. Each cycle it reads the new lines of its feed (the runs of the
starter's triggers), writes a page of numbers, a table and a list, and asks at most three questions, which you answer in
the console. It runs on the `cheap` role and holds a small part of a day ([residents](residents.md)).

A desk sees each run's item number, outcome, reason and cost, not what an issue or a pull request says: a model-side
resident holds no forge credential. A person may give its entry `forgeRead`, and then it may ask its worker for an
item's text, which it is told to use for its decisions and never to copy into its page
([an item's text](residents.md#an-items-text)). A desk whose starter has no `desk/` folder on its worker's host is refused as
`starter-missing`.

## Undoing one

**Undo** on the Starters page removes what the ledger says the starter added and is still as it added it: its triggers,
its desks, its day cap, its project and its folder. An entry you changed since is kept and named, and so is its folder
while a kept trigger still names its flows (a worker refuses to start on a missing `skillsDir`). A desk's own folder and
its pages stay, as a deleted resident's do. The Undo of a built-in starter can be undone: it applies the starter again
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

The preview's first line says the starter is not part of this release, and shows every one of its files in full. Only a
person applies one: the fleet chat proposes built-in starters only.

## Reasons

| Reason | What it means | What to do |
|---|---|---|
| `starter-missing` | A desk's starter has no `desk/` folder on its worker's host | Apply the starter on that host, or delete the desk |
