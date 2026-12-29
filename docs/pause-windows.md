# Quiet hours — scoped pause windows

Pause a **specific folder or repo's** runs *between certain times* — recurring daily, restricted to certain
weekdays or a date range, in a timezone of your choice — and resume automatically after. A paused job is
**deferred, never dropped**: it waits in the queue and runs once the window ends.

This is distinct from the global pause (`pi-dispatch pause` / `/dispatch` `p`), which stops the **whole**
queue with no schedule. Scoped pause windows are per-scope and timed, and the two compose — a scope can be
inside a pause window while the rest of the queue keeps draining.

## Enable it

Point `PI_PAUSE_WINDOWS_FILE` at a JSON file. **For the worker, unset means the feature is off**: nothing is
defaulted, and no windows are read.

```bash
# .env
PI_PAUSE_WINDOWS_FILE=/absolute/path/to/pause-windows.json
```

```json
{
  "windows": [
    { "scope": "acme/web", "from": "22:00", "to": "06:00", "tz": "Europe/Amsterdam" }
  ]
}
```

The worker validates the file at boot (a malformed file **refuses startup**, fail-loud) and **live-reloads**
it on change — an edit takes effect on the next job without a restart, and a bad edit keeps the last-good
windows. Two files in this repo to know apart: `pi-dispatch init` scaffolds an **empty**
`./pause-windows.json` (`{ "windows": [] }`) in the deployment folder, and `pause-windows.example.json` at
the repo root is the **populated** example to copy windows out of.

### Set the variable, even though the console and the panel work without it

Five parts of the system decide on this path independently, and only the worker treats unset as off:

| Who | What it uses when `PI_PAUSE_WINDOWS_FILE` is unset |
|---|---|
| **The worker**, the only thing that actually defers a job | nothing: **the feature is off**, no windows are loaded |
| `pi-dispatch init` | **scaffolds** `./pause-windows.json` and leaves the variable **commented out** in `.env` |
| **The `/dispatch` panel** (and the `dispatch_pause_*` tools) | defaults to `./pause-windows.json` in **the panel's own cwd**, so it works from a deployment folder with no env wiring |
| **The console** (Settings, its pause windows) | uses `pause-windows.json` in the **deployment folder** it serves, so a window added there shows and is saved |
| `pi-dispatch up` | **sets the variable** in `.env` to the `pause-windows.json` in the folder it runs in, if `.env` does not already give it a value |

Each is defensible alone. Together they compose into one silent trap: run `init`, then manage quiet hours
through the console or the panel, and you are editing a file **the worker never reads**. The panel answers
`pause window added (live)`, the console lists the window, the JSON on disk is correct, and nothing ever pauses.

So set the variable, to an **absolute** path, in the worker's own environment, and make sure the panel
resolves the same file (export it there too, or let `/dispatch setup` write a **deployment pointer**:
`PI_PAUSE_WINDOWS_FILE` is on the pointer's env allowlist precisely so a panel started anywhere can find the
worker's files). `pi-dispatch up` does the same thing for a deployment folder, and the
row above says so; the warning below is what an `init`-without-`up` deployment still sees.

`pi-dispatch doctor` **warns on this exact mismatch**, a `pause-windows.json` in its cwd
while the variable is unset, and says the worker ignores it so scoped pauses are off. It warns rather than
fails, and offers no `--fix`, because only you know which path was meant.

**An EMPTY value is not an unset one**, and doctor **fails** on it, from your shell or from your `.env`,
because the worker treats them differently: the config reads this key with `??`, so
`PI_PAUSE_WINDOWS_FILE=""` survives, and the worker then tries to load a pause-windows file at that empty
path and **refuses to start**. Doctor judges the two separately, since a valid path in your shell says
nothing about the service, which reads only the file. `pi-dispatch up` leaves such a line alone (it never
clobbers a value you wrote) and names it in its summary. Fill it in, or delete the line.

Doctor reads the `.env` **in its own working directory** for this key (and the other four boot-file keys), and judges
two things separately:
the SERVICE, which reads that file and never your shell, and this shell, which is what a foreground
`pi-dispatch worker` would get. A file that points the key at a pause-windows file which loads is a ✓ saying
the service reads it and this command does not. A file that assigns the key nothing, or points it at
something the worker cannot load, is a failure whatever your shell says, because the unit will not start.
The checks that read the windows themselves, such as the warning about a bare repo scope, read that same file
when your shell sets no value (issue #859), so they judge the windows the service applies.

Two limits on that read, both deliberate. It covers only the five boot-file keys. And it repeats a value
back to you only when the line is written in the form every loader of a `.env` reads the same way; otherwise
it names the **line number** and tells you what to write, because systemd, a sourcing shell and the Windows
wrapper do not agree about quoting, inline comments or spacing, and printing one of their readings as
"the value the service sees" would be a guess.

## The window schema

| Field | Required | Meaning |
|---|---|---|
| `scope` | **yes** | What the window applies to: the job's **repo path** on **any** forge (GitHub, GitLab, Forgejo, Azure DevOps), the **folder** host path for a local/cron job, or `"*"` for **all** scopes, and for the paid work that belongs to no repository or folder ([what that is](#what-a-window-for-everything-also-holds)), which only `"*"` holds. Prefix the repo with its forge (`"github:acme/web"`, `"forgejo:acme/web"`) to pause it on that forge only; a bare repo pauses it on every forge, and an unknown prefix or a repo that is not a forge repo (a trailing `/`, `#12`, a space at the start or end of a part) refuses the file. A worker older than the release that added prefixes reads a prefixed window as a name no job has and pauses nothing, and the file's `version` cannot warn it (a worker that old ignores `version`, and a prefix, which every release since reads, raises none): upgrade every worker before you write one. Matched exactly, so mind the segment count: GitHub and Forgejo are `owner/name`, but a GitLab project is `group/subgroup/project` and Azure DevOps is `project/repo` (the organisation is the deployment's `AZURE_ORG_URL`). The rule is just local → folder, anything else → repo, so a forge added later is scoped automatically. |
| `from` | **yes** | Pause **start**, `"HH:MM"` 24-hour. |
| `to` | **yes** | Resume time, `"HH:MM"` 24-hour. If `from > to` the window is **overnight** (spans midnight). `from == to` is rejected — a 24h pause isn't expressible; remove the trigger instead. |
| `tz` | no (default `UTC`) | IANA timezone, e.g. `"Europe/Amsterdam"`, `"America/New_York"`. `from`/`to` are that zone's wall clock, DST-correct. |
| `days` | no (default: every day) | Weekday allow-list, e.g. `["mon","tue","wed","thu","fri"]`. Gates the day the window **starts** — an overnight window that starts on an allowed day still runs into the next morning. |
| `dateFrom` | no | Inclusive `"YYYY-MM-DD"`: the window applies only on/after this **start** date. |
| `dateTo` | no | Inclusive `"YYYY-MM-DD"`: only on/before this start date. |

## Examples

**Daytime freeze (same-day window)** — pause a repo 09:00–17:00 UTC:
```json
{ "scope": "acme/web", "from": "09:00", "to": "17:00" }
```

**Overnight quiet hours** — pause a folder every night 22:00 → 06:00 in Amsterdam time (`from > to` = overnight):
```json
{ "scope": "/srv/site", "from": "22:00", "to": "06:00", "tz": "Europe/Amsterdam" }
```

**Weeknights only** — the overnight window, but only when it *starts* on a weekday:
```json
{ "scope": "acme/web", "from": "22:00", "to": "06:00", "tz": "Europe/Amsterdam",
  "days": ["mon","tue","wed","thu","fri"] }
```

**A change-freeze between dates**: `acme/api` frozen across a release window. Note the shape, `00:00` to
`23:59` is a same-day window matched as `[from, to)`, so it leaves the final minute (`23:59`) **open**, and
`from == to` is rejected by design, which means a true 24-hour window is not expressible in one entry. Either
accept that minute or lay down two adjacent windows:
```json
{ "windows": [
  { "scope": "acme/api", "from": "00:00", "to": "12:00", "dateFrom": "2026-08-10", "dateTo": "2026-08-14" },
  { "scope": "acme/api", "from": "12:00", "to": "00:00", "dateFrom": "2026-08-10", "dateTo": "2026-08-14" }
] }
```

**Everything, on weekends** — pause all scopes on Saturday/Sunday nights:
```json
{ "scope": "*", "from": "20:00", "to": "08:00", "days": ["sat","sun"] }
```

**Multiple windows** — they're independent; a job is paused if it falls inside *any* matching window, and held until the latest one ends:
```json
{ "windows": [
  { "scope": "acme/web", "from": "22:00", "to": "06:00", "tz": "Europe/Amsterdam" },
  { "scope": "/srv/site", "from": "09:00", "to": "17:00" }
] }
```

## How it works

- **Deferred, not dropped.** When a job is picked up and its scope is inside an active window, the worker moves
  it to the queue's **delayed** set until the window ends (via BullMQ's `moveToDelayed`), then it runs
  automatically. It keeps its identity (so GitHub delivery-GUID dedup still holds) and survives a worker restart.
- **Zero cost while paused.** The check runs **before** the budget reservation, so a deferred job reserves no
  spend slot and counts nothing against your daily/weekly/monthly caps — a deferral is not a job start.
- **Timezone-correct.** Wall-clock times are resolved in the window's `tz` using the runtime's built-in
  timezone data, with no extra dependency.
- **It follows the clock on the night the clock changes.** A window is on while the clock in its `tz` shows a time from
  `from` up to `to`. Where the clock skips a time, a window that would start or end at it does so with the change. Where an
  hour comes twice, the window follows both: one that ends at 02:30 ends at the first 02:30, and is on again for the half
  hour the clock shows after it went back.

## What a window for everything also holds

A window with `"scope": "*"` also holds the paid work that runs on no repository and no folder. Each waits until the window ends, with no
slot and no money held:

- what a [dispatcher](dispatchers.md#pause) decides and does next;
- a [council](council.md)'s votes. You can still answer the request yourself in the meantime;
- the [review](merge-grant.md) a merge waits for, and an automation's own review;
- the grouping of similar questions;
- a paid check of a model pool that was already in line.

A council and a review are normally given up when they could not start within 6 hours. Those hours start when the window ends, so a long
night ends neither. A model check that you start yourself during the window is refused with the time it ends. What already runs goes on.

## The file's version

The file may carry a `version` beside `windows` (issue #761). Absent means `1`, and a release writes it only when a
window uses a field, or a value of a field (a new form of `days` or `scope`, say), that an older release would misread.
Nothing needs one yet, so today's files have none and are written exactly as before. Two things follow when one does
appear:

- **A file written by a newer pi-dispatch** refuses the worker's start, like any file that does not load. Written
  while the worker runs, it keeps the last good windows, logs `pause_windows_reload_newer`, and defers every job that
  reaches its pause check, every watch job included, until it is upgraded or the file loads again ("Queued or
  configured by a newer pi-dispatch: waits for this host's upgrade", re-checked every ten minutes): the newer file may
  pause a job the last good windows would run. A job that an earlier check ends (a refused console draft, say) never
  reaches the pause check, and nothing is spent on it. The panel, the tools and the console refuse to write over it
  ("nothing was written and nothing in it was lost; change it with that release"). Upgrade; do not edit the file by
  hand to get past it. The one exception is a `version` you wrote yourself (below): no release wrote that file, so
  remove the key. `pi-dispatch doctor` says which: for a file a newer release wrote, its fix is to upgrade, "unless you
  added `version` to it yourself: then remove that key".
- **Other keys in the file are kept.** Every writer of this release writes back each top-level key beside `windows`
  as it found it, in its place, so a block a later release adds survives an edit from this one. A panel or console
  from before 5.0.0 writes `windows` alone, so upgrade them first.

A file that is broken (bad JSON, a bad window) is refused by the worker at boot, which keeps the last good windows on a
live edit. Editing or deleting one window through the console, the panel or the tools refuses while the file does not load,
and an add refuses unless what it leaves loads. Every write refuses a file that is not valid JSON, is not a JSON object, has
a `windows` that is not a list, or has a key written twice, with every byte left as it was: fix the file by hand, or move it
aside to start from an empty one. The console's whole-list action (`POST /api/pause-windows/preview`, then `/confirm`) can
replace a list with a bad window in it. Its Undo then says to put the old list back by hand, since the console would refuse
that list. A key written twice anywhere in the file (such as two `windows` keys, or one
field twice in a window) is refused by the worker too, at boot and on a live edit: `JSON.parse` would keep the last one, so the windows that applied
would not be the ones a person reads ([upgrading.md](upgrading.md#before-you-start) says from which release). A window that uses a field or a value above the `version` the file
declares is broken too ("pause window at index 1: days holds a value that needs pause-windows file version 2, and the
file declares 1").

**Upgrading.** Earlier releases ignored a top-level `version` in this file; since issue #761 it is read. If you put one
there yourself, remove it before you upgrade: one that is not a whole number of 1 or more makes the file broken, so
the worker refuses to start on it (a live edit keeps the last good windows, and an edit through the panel or the tools
drops it), and one above 1 reads as a file a newer release wrote, so jobs wait as described above. The order to upgrade
in is in [upgrading.md](upgrading.md#the-order).

## Managing windows

Four equivalent ways, all writing the same validated file and taking effect live, **provided the panel, the
console and the worker resolve `PI_PAUSE_WINDOWS_FILE` to the same path** (see [Enable it](#enable-it) above):

1. **Edit the file.** Change `pause-windows.json`; the worker hot-reloads it (keeps the last-good set on a bad edit).
2. **In the panel.** Open `/dispatch`, press `w` → **add, edit, or delete** a window through operator
   dialogs. Editing re-prompts each field with its current value, so a blank answer keeps it and you only
   re-type what changes. The **PAUSE WINDOWS** section shows each window as `●` paused (with a resume
   countdown) or `○` open.
3. **In the console.** Under **Settings**, **Defaults for every job** has the windows under **When nothing starts**. **Pause windows** below it adds, edits and deletes one, each with a
   preview and a Confirm ([console](console.md#actions)). **System** says which windows are on now, until when,
   and when the next one starts ([System](console.md#system)).
4. **From an agent, human-gated.** The model tools `dispatch_pause_add` / `dispatch_pause_edit` /
   `dispatch_pause_delete` (and the read-only `dispatch_pauses`) let an agent manage windows — edit is a
   **partial** change (pass only the fields to alter; the rest keep their value) — but each write **pops an
   operator confirmation the model can't answer**, and is refused when no operator is present.

## Caveats

- A window edited or removed **while a job is already delayed** takes effect at once: when the worker reloads the
  file and its windows changed, it asks every job a pause window held on its queues to come back, and the pause gate
  judges each again (`pause_windows_released` in the log says how many). A job a window still holds waits again to that
  window's end. A worker of a release before this one leaves such a job asleep to the old end.
- `from == to` is rejected on purpose. To pause a scope indefinitely, remove its trigger rather than express a
  24-hour window.

## Reference

The internal specs: `REQ-SCOPED-PAUSE-WINDOWS` ([requirements](../specs/requirements.md)),
`DES-SCOPED-PAUSE-VIA-MOVE-TO-DELAYED` ([design](../specs/design.md)),
`INT-PAUSE-WINDOWS-FILE-CONTRACT` ([interfaces](../specs/interfaces.md)).
