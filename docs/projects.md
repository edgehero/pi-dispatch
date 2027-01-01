# Projects

A project groups repos and folders under one id. Every run of a member records the project's id. The cost views
group spend by it, the panel shows each project with its members and its spend, and a `project:<id>` row in
`scoped-limits.json` caps the members as one.

## Enable it

```sh
# .env
PI_PROJECTS_FILE=/absolute/path/to/projects.json
```

`pi-dispatch init` scaffolds an empty `projects.json`, and `pi-dispatch up` sets the variable to it when `.env`
gives it no value. Unset means no projects: every run records `"project": null`, and the admin's project tools
refuse to write, because the worker would read nothing they wrote.

An EMPTY value is NOT unset. The worker keeps the empty value, tries to load it and refuses to start, so fill the
line in or delete it. Doctor fails on it.

A file that does not load also refuses worker startup. A live edit that does not load keeps the last good file,
and the worker logs `projects_reload_invalid`.

## The file

```json
{
  "version": 1,
  "projects": [
    { "id": "shop", "name": "Webshop", "members": ["github:acme/web", "forgejo:acme/platform", "/srv/shop-tools"] }
  ]
}
```

- `id`: lowercase letters, digits and `-`, 1 to 32 characters. This is what a run record carries.
- `name`: optional display text. It never appears in a run record or a log line.
- `members`: one or more scopes. Write a repo with its forge (`github:owner/name`), or a folder as an absolute path.
  A bare `owner/name` is refused, because it would name that repo on every forge.

- `followUps`: optional, `false` to turn follow-ups off for every repository of the project, whatever its triggers say. A
  follow-up is a paid job pi-dispatch starts by itself when a job's own pull request goes red, and they are on for every
  project that does not say so. The file then needs `"version": 3`, so that an older console refuses it rather than drop
  the line; the console writes the version itself, with the switch in the project's [Settings](console.md#one-project). A near miss of the
  name (`followups`) refuses the file.
- `council`: optional, a panel of AI models that looks at what the project's runs ask before a person does
  ([councils](council.md)). A project without one has none. The file then needs `"version": 4`, and `5` once
  its `mode` is `decide`. Change it on the project's
  Settings in the console ([how](council.md#change-it-in-the-console)); an edit of the project's name or members keeps its settings as they are.
  Other `members` make it [another council](council.md#let-it-decide), though: its record starts again, and one that decided is back in `shadow`.
- `goal`: optional, what the project works towards and by when: `{ "name": "Billing launch", "date": "2027-01-15" }`. Both are
  required. `name` is one line of 1 to 120 characters, `date` a real day from 2000 to 2099 as `YYYY-MM-DD`. Projects whose goals have the same name
  share it. The file then needs `"version": 5`. It is one of the [goals](goals.md), and pi-dispatch only reads it: a goal you make or change
  in the console is kept in Valkey, and from its first change there the file's words no longer count. The tools below keep the field and cannot change it. The name never
  appears in a run record or a log line, and a viewer of the console does not see it.
- `roadmap`: optional, how a flow keeps the project's roadmap ([roadmaps](roadmaps.md#turn-it-on)). The file then needs
  `"version": 2`, or 5 where its `alone` holds `into-now`, `out-of-now` or `drop`.
- `optOut`: optional, a list of what this project turns off. Each word is a switch in the project's Settings:
  - `merge-shadow`: the Assistant and other agents may not put a [merge grant](merge-grant.md) of this project back in shadow. Without it they may,
    since that only makes the worker merge less. The file then needs version 6.
  - `custom-views`: no [page of your own](project-views.md#a-page-of-your-own) is drawn as a view of this project, and none gets its numbers. The
    file then needs version 7.
  - `fix-drafts`: pi drafts no [fixes](zero-touch.md#let-pi-draft-the-fix) from this project's questions. Without it nothing is drafted either
    until a person asks for it. The file then needs version 7.
  - `model-relay`: its jobs hold the model key itself, and not a token for the [model relay](model-relay.md). The file then needs version 7.
- `taskKinds`: optional, what this project's tasks are for, at most 50 rules, each `{ "kind": "product", "label": "customer" }` or
  `{ "kind": "upkeep", "automation": "Update dependencies" }`. `kind` is `product`, `upkeep` or `self` (the pipeline itself). The first that fits
  decides, and [the week](outcomes.md#what-a-week-came-to) counts by it. An automation is named by its name, or by its id. The file then needs
  version 7. It is **Kinds of work** in the project's Settings, a person's to change.
- `progress`: optional, [what the project does, in parts](progress.md), and which labels say that a task is repair:

  ```json
  "progress": {
    "parts": [
      { "id": "sign-in", "name": "Sign in", "test": "sign in with an existing account", "label": "area:login" },
      { "id": "checkout", "name": "Checkout", "label": "area:shop", "files": ["src/checkout/**"], "repo": "github:acme/web" }
    ],
    "repair": ["bug"]
  }
  ```

  At most 10 parts and 5 repair labels. Each part needs its own `id` (lowercase letters, digits and `-`, 1 to 32 characters) and `name`, and a `label`, `files` or both. `test`,
  `repo` (one of the project's `members`) and `check` are optional. **Never change an `id`**: the part's history is kept under it, and a new name keeps the history. The file then needs
  version 8. Change it on the project's Progress tab, a person's to change.
- `egress`: optional, `{ "allow": [...], "block": [...] }`, the hosts this project's jobs may reach beside everyone's and the ones they
  may not, at most 32 of each ([allow and block a host](egress.md#allow-and-block-a-host)). A block wins over every allow. The
  file then needs `"version": 5`. Only a person changes it. An edit of the project's name keeps it. A change of its members
  moves what those repositories' jobs reach, so its preview says so and a tool may not make it.
- `logins`: optional, `{ "openai": "chatgpt-two" }`, the login this project's jobs run on for a provider, by its id
  ([which work uses which login](subscription-auth.md#which-work-uses-which-login)). The file then needs `"version": 5`. Only a person
  changes it, an edit of the project's name keeps it, and a change of its members changes who pays, so a tool may not make it.
- `onlyLogins`: optional, `{ "openai": true }` for only the login that `logins` names, or `{ "openai": "<group>" }` for a group of `loginGroups` in triggers.json
  ([only this login](subscription-auth.md#only-this-login)). Every job of the project is held to it. An automation can use fewer and no other. The file then needs `"version": 9`. Only a person changes it.

- `anySite`: optional, `{}` or `{ "since": "2027-01-01T09:30:00.000Z", "by": "sam" }`: this project's jobs reach every public site that nobody
  blocks ([any site](egress.md#any-site-for-one-project)). `since` and `by` are what the console writes. Leave the field out to turn it off: `false` refuses the file. The file then needs
  `"version": 10`. Only a person changes it, an edit of the project's name keeps it, and a tool may not move a repository into such a project.

The file is refused when two projects share an id, when one scope is in two projects (both ids are named), when
`members` is empty, and when `version` is newer than this build reads.

## Edit it from pi

Ask the model in your pi session, or call the tools yourself. Every write shows you a confirm dialog first, and
is refused when no one is there to answer it.

| Tool | What it does |
|---|---|
| `dispatch_projects` | Lists safe project identity/membership, scoped limits, spend/share, size suggestion and exact call, and why an edit or delete would be refused. Local paths are abbreviated. |
| `dispatch_project_add` | Adds a project (`id`, `members`, optional `name`). |
| `dispatch_project_edit` | Changes a project's `name` or replaces its `members`. An empty `name` removes it. |
| `dispatch_project_delete` | Removes a project. Refused while a `project:<id>` row names it. |

- The tools write the file `PI_PROJECTS_FILE` names. They check the result with the worker's own loader, and
  replace the file in one rename, so the worker never reads half a file.
- If `projects.json` is a symlink, the tools refuse to write it. Edit the file it points to, or set
  `PI_PROJECTS_FILE` to the real path. (A write through the link would never reach the worker's file watcher, so
  the worker would keep the old projects while the tool said the change was live.)
- The file keeps its mode, owner and group. If the tool runs as another user and cannot give the new file the old
  owner, it refuses and writes nothing, so the worker never loses read access to its own file.
- A file that is there but cannot be read (a permission error, say) refuses the write. Only a missing file starts
  from no projects. The same holds for `scoped-limits.json`.
- Right before the rename, a write reads `projects.json` and `scoped-limits.json` again and compares them with what
  the change was built from, before you confirmed it. If either changed (another session wrote it, even while your
  confirm dialog was open), nothing is written and the tool says so; look again and retry. Two writes that land
  in the same instant after that check can still race, because the two files have no lock.
- An edit cannot change an id. To rename `shop` to `store`: add `store`, point the row at `project:store`, then
  delete `shop`. The row's count starts over under the new id.
- Removing a member from a capped project widens what that member may spend, because the project row no longer
  counts it. The confirm says so.
- The tools refuse to remove a member from a project that [turned follow-ups off](follow-ups.md), and to delete such a
  project: follow-ups, which are paid runs, would be on again there. Do it on the project's page in the console, which
  says what they may cost before you confirm.
- If a scoped-limits row already names a project that is not in the file, a write that does not touch that id
  still goes through. It says `pending`: the worker applies it once its live limits no longer name that id.
  Run `pi-dispatch doctor` to see the row.

## What a run records

The worker decides a job's project when it picks the job up, and writes that id into the run record as `project`.
An edit of the file while the job runs does not change it. A retry, or a job deferred and picked up again, is
decided again: after an edit it may record the new project, and its record replaces the earlier attempt's. A run
outside every project records `null`, and so does every run recorded before projects existed. Old records are
never moved into a project.

Only a run is grouped. A webhook trigger fires for whichever repo delivers, so the trigger itself belongs to no
project.

## See how a project is going

The console's [Projects](console.md#the-projects-list) lists every project with its [goal](goals.md), its open tasks, what it merged, its
health and this week's money. A project's own page, its [Overview](console.md#a-projects-overview), has its goal and board,
what starts work in it, what it delivered, its [views](project-views.md), what waits for a person, its health, what it knows,
its council and its recent runs. Its [Progress](progress.md) says which parts of it work, week by week. **New project** on the list writes the entry into the projects file for you, after a preview.

## See the spend

The console's `/projects/<id>` page has the project's spend against its share, the amount held and its newest runs.
Its Settings (`/projects/<id>/settings`) bring its council, health targets, measured job size, what its runs load, the runs and triggers of the
last 24 hours, members, network, allocation, limits and bundle together. A missing envelope has no invented share. The size chart distinguishes measured peaks, confirmed OOMs, configured sizes and suggestions;
**Preview this size** uses the existing add/edit scoped-limit action with its actual row and a person's confirm.
Suggestions remain advisory, and are no longer under Capacity.

**Edit**, beside Members, changes the members and the name. The preview says when joining starts counting and how leaving widens spend.
While a bundle names the project only the name can be changed, with the planner's refusal shown before any press. Unreadable or invalid triggers make bundle
state unknown, never absent; its fixed source-load explanation keeps parser text and secret references private.
Delete likewise names its actual blockers
(scoped limits, bundle, envelope floor), otherwise requires a red confirmed action. Existing records retain their
project id. Viewer and read-only pages retain the facts with no writes. See [the console](console.md#one-project).


- **Spend** (the console's `/spend`, [Spend](insights.md)): By project says what each paid, its share of the budget split and what it
  merged, Breakdown has a row for each, and a chip narrows both to one project.
- **`dispatch_costs`**: `fold.byProject` has one row per id, plus `(no project)`. The `project` filter
  (`project: "shop"`) scopes the whole fold to the runs recorded under that id.
- **The panel** (`/dispatch`): press `j` for the projects view. It lists each project with its members and this
  month's spend, then the runs under no project. Press Enter on a project to show only its runs in the runs list;
  the runs divider names the filter, and Enter on the same project clears it. A run row and the run drill-in show
  the project a run recorded.
- **Dollar windows**: a `project:<id>` row's DOLLAR WINDOWS lines count the records whose `project` is that id.

All of these read the id in the record. A run recorded before projects existed is `(no project)`, even if its repo
is a member now.

## How a name is shown

A name is your own text, without a character nobody sees, such as a right-to-left override: models read it too. One is refused
when a name is saved. A file that already holds one still loads: the name is read without it, and the project's Settings say so.
Where any text is still shown as it came (the panel, a console page, a confirm, a tool result), such a
character is written out as `\u{202E}` instead, so you can see it is there and it moves nothing. The panel puts the
name last on its line, and the console draws it in its own isolated span, so a right-to-left name cannot
reorder the id beside it. A name never goes into a run record, a log line or the host registry.

## A change in several repositories

Issues in two or more of a project's repositories that share a parent issue, or that came from one confirmed goal, belong together. A merge grant can
[merge them as one](merge-grant.md#merging-a-change-in-several-repositories-together): nothing merges until every part is ready, and then they merge in order.

## Capping a project

Caps live in [`scoped-limits.json`](scoped-limits.md#project-rows), never in this file. A row with the scope
`project:shop` caps every member of `shop` together:

```json
{ "version": 2, "limits": [ { "scope": "project:shop", "day": 20, "concurrent": 2 } ] }
```

- Over its `day`, `week` or `month`, a member's job is refused with reason `project-cap`.
- Over its `concurrent`, a member's job waits until a slot frees, on any host.
- Dollar windows (`dayUsd`, `weekUsd`, `monthUsd`) refuse with `dollar-cap`. Under an allocation envelope the
  project's share of the split narrows the envelope's window, and a refusal by the share is `allocation-cap`
  ([allocation](allocation.md)). Under an envelope the project tools refuse a change that would leave it invalid
  (a project the envelope floors removed), naming the conflict: edit the envelope first.
- A project a secret bundle names (`secretBundles` in `triggers.json`, [secrets](secrets.md#recipe-d-one-environment-for-a-whole-project))
  keeps its members: the project tools refuse to add or remove a member, delete it, or create a project under a
  bundled id, because the members decide which jobs hold the bundle. Change the bundle in `triggers.json` first, or
  edit `projects.json` by hand.
- A project row needs `"version": 2` in `scoped-limits.json`, even with counts only. The panel and the tools write it.
- The same row can set the size of every member's job container: `"memory": "8g"` and `"cpus": 4` (file version
  3). Without it a job gets `PI_JOB_MEMORY` and `PI_JOB_CPUS` (default `4g` and `2`). See
  [job sizes](scoped-limits.md#job-sizes-version-3), and [sizing jobs](sizing.md) for how to choose one.

The row's id must be a project here. A row naming a missing project stops the worker from starting, and a live
edit that would leave one is kept out (the worker logs `scoped_limits_reload_invalid` or `projects_reload_invalid`,
naming the row and both files). The worker judges the two files together, so a project added with its row, or
renamed in both files, applies in either save order. Doctor names such a row, and the panel's limits view marks it
`not in projects.json`.

## Several hosts

Every host of one fleet must carry the same `projects.json`. Each host resolves its own jobs from its own copy,
while the project rows' counters are shared, so two different files put the same repo in two projects, depending on
which host ran it. A `followUps: false` that one host's file lacks would let that host start the paid jobs the other
host's file stops.

A folder mounted at different paths on different hosts (`/srv/shop` here, `/mnt/data/shop` there) belongs in the
one shared file under both paths: `"members": ["/srv/shop", "/mnt/data/shop"]`. Each host then matches its own
path, and the fingerprints agree.

Each host publishes a fingerprint of its projects in the host registry (`fpProjects`): the ids, a hash of each
member and whether the project opts out of follow-ups, never a name or a member in clear. `pi-dispatch doctor` warns and names a host whose fingerprint differs
from this host's, and a host that publishes none (an older worker) while projects are in use. A live edit shows in
the fingerprint within one heartbeat. When this host's own `projects.json` does not load, doctor fails on that and
skips the comparison.

Which projects keep each host busy shows in the capacity report: its projects by run time, per host, in
`pi-dispatch capacity`, the panel's HOSTS view (`u`) and the console's
[Spend > Capacity](insights.md).

## When projects.json is gone

- **`PI_PROJECTS_FILE` still set:** doctor fails with `PI_PROJECTS_FILE is set ... to a file the worker cannot load,
  so it REFUSES TO START: ... does not exist`. It names the file. A running worker keeps its last good projects and
  logs `projects_reload_invalid`.
- **`PI_PROJECTS_FILE` unset as well:** there are no projects, so doctor names each `project:<id>` row instead:
  `scoped limit(s) #0 (project:shop) in ... name a project that is not in the projects file -- the worker refuses to
  start`.

## Matching rules

- A folder matches by its path as written, resolved but not followed: a symlinked folder and its target are two
  separate members. List the path your triggers use.
- A local job's folder is mounted by the path it resolves to. When that resolved folder is a member of another
  project than the one its written path belongs to, or of any project when its written path is in none, the job is
  refused as `local-folder-project-changed` before anything is spent, with or without an envelope, so a link cannot
  bill one project's work to another. A resolved folder in no project is fine.
- Paths and repo names match case-sensitively. On macOS, `/SRV/x` does not match a member `/srv/x`, even though the
  file system treats them as one folder.
- What a person keeps [for the whole project](questions.md#an-answer-for-the-whole-project) goes by the project's id: a new display name
  changes nothing, and a project with a new id starts without it.
- A forge member names a forge kind, not an instance. Two hosts that point one forge kind at two different servers
  still put `github:acme/web` in one project.

## Limits

- Old records are never re-attributed. They fold into `(no project)`.
- A scope belongs to one project at most.
- Webhook triggers are not grouped by project, only their runs are.
- The project is decided per attempt, so a retry after an edit may record a different project.
- Hosts must carry the same file; doctor warns when they do not.
- Two admin writes approved in the same instant can still race past the re-check (no lock across the two files).

## Reference

| Piece | Value |
|---|---|
| Env var | `PI_PROJECTS_FILE` (absolute path; unset = no projects. An EMPTY value is NOT unset: the worker keeps it and refuses to start, so fill the line in or delete it, and doctor fails on it. Doctor's checks read it from your shell, else from the deployment's `.env`) |
| File | `{ "version": 1, "projects": [ { id, name?, members } ] }` |
| Record field | `project`: the id, or `null` |
| Caps | a `project:<id>` row in `scoped-limits.json`; refusal reason `project-cap` |
| Tools | `dispatch_projects`, `dispatch_project_add`, `dispatch_project_edit`, `dispatch_project_delete` |
| Cost views | `byProject` in `dispatch_costs` and insights; the `project` filter of `dispatch_costs` |
| Panel | `j`: the projects view; Enter filters the runs list |
| Host registry | `fpProjects`: ids and member hashes; doctor warns on a difference |
| Spec | `INT-PROJECTS-FILE-CONTRACT`, `REQ-COST-ANALYTICS`, `REQ-ADMIN-VIA-PI-EXTENSION`, `INT-HOST-REGISTRY-CONTRACT` |
