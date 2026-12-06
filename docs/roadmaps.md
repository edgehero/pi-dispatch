# Roadmaps

A roadmap per project says which open issues and pull requests are worked on now, next, later, or not at all, and
why. A flow keeps it current; pi-dispatch checks each update, keeps the roadmap, and decides what of an update applies
on its own and what waits for you. Issue #1254.

This page covers what has landed: the roadmap job, its modes, and what each update becomes. The Roadmap tab on a
project's page, your own moves and pins, the questions it asks on Parked, the pinned issue it mirrors to, updates
after events, the timeline and drive come in later releases.

## How it works

1. A cron entry with `"roadmap": { "project": "<id>" }` runs a flow every day (the example's is
   [`examples/roadmap`](../examples/roadmap/README.md)).
2. Before the job starts, the worker reads the project's open items and their links from each member repository
   ([`INT-ROADMAP-ITEMS`](../specs/interfaces.md)) and writes the facts to `/job/roadmap.json`: references, lanes,
   places, pins, links, your goals and your limits. No title, no issue text, no author.
3. The flow reads what each item says with its own read-only token, decides the lanes, and writes
   `/outbox/roadmap.json`.
4. After the job completes, the worker checks the update and keeps it as your settings say. The run page's
   **Session and plan** panel says what became of it.

The flow never changes anything on the forge, and no job can change the project's mode, goals or limits.

## Turn it on

Add a `roadmap` block to the project in `projects.json`. A file holding one is written at `"version": 2`:

```json
{ "version": 2, "projects": [
  { "id": "web", "members": ["github:acme/web", "github:acme/web-sdk"],
    "roadmap": { "mode": "keep", "goals": "Stable exports for the billing launch on 15 Jan.", "nowLimit": 2 } } ] }
```

| Field | What it is | Default |
|---|---|---|
| `mode` | `off`, `advise`, `keep` or `drive` (below) | required |
| `goals` | your goals for the project, in your words, at most 600 characters | none |
| `hour` | the hour (UTC) of the daily update | none |
| `nowLimit` | how many items Now holds at most, 1 to 10 | 2 |
| `movesPerUpdate` | how many moves between Next and Later one update makes on its own, 0 to 20 | 3 |
| `alone` | what keep mode changes on its own: `reorder`, `next-later`, `add-later` | all three |

Then add the cron entry to your triggers file, as the example's README says. `run.roadmap` is only for a cron entry on
a folder (`kind: "local"`), never beside `run.command` or `run.portfolio`.

## The modes

- **off**: no roadmap job runs. A roadmap job of such a project is refused before it spends (`roadmap-off`).
- **advise**: each update is kept as a proposal and nothing changes.
- **keep**: what is inside `alone` and `movesPerUpdate` applies; moves past the limit are clamped. A move into or out
  of Now, a drop to Not planned, and new goals are requests for you.
- **drive**: keeps the roadmap as keep does. Starting runs from Now comes in a later release; until then it starts
  nothing.

A pinned item never moves, whatever the mode.

## What an update becomes

The run's record carries `roadmapUpdate`: `applied`, `proposed`, or `refused` with its reason. The reasons are in
[reasons.md](reasons.md#roadmap-update-reasons). The ones you will meet:

- `plan-stale`: the roadmap changed after the update was written against it. Nothing to fix; the next update starts
  from the current roadmap.
- `plan-too-soon`: the update came less than 10 minutes after the last one kept.
- `plan-invalid`: the update broke a rule of the format; the run page names the field and the rule.
- `plan-absent`: the job completed without writing an update.

## Where it is kept

The roadmap, the last proposal, the pins and the last outcome are in Valkey under `roadmap:<project>`
([`INT-ROADMAP-STATE`](../specs/interfaces.md)). Every change is first written to
`PI_LOGS_DIR/roadmaps/YYYY-MM.jsonl`; a change that cannot be written there does not apply. Back up that folder with
the rest of the logs ([backup.md](backup.md)).
