# Roadmap example

A flow that keeps one project's roadmap: which open issues and pull requests are worked on now, next, later, or not
at all. It runs as a daily cron job with `"roadmap": { "project": "<id>" }`. The worker gives it the facts
(`/job/roadmap.json`), the flow writes an update (`/outbox/roadmap.json`), and the worker decides after the job ends
what of it applies. The full guide is [`docs/roadmaps.md`](../../docs/roadmaps.md).

| File | What it is |
|---|---|
| `triggers.roadmap.example.json` | the daily cron entry |
| `.pi/skills/roadmap-keeper/SKILL.md` | the flow |
| `.pi/skills/roadmap-fixture/SKILL.md` | a test flow that keeps the roadmap as it is, with no judgement |
| `.pi/skills/roadmap-fixture/keep.mjs` | the test flow's script (Node only, no dependencies) |

## Set it up

1. Copy this folder to a folder of its own, and make it a git repository with a commit. A local job needs one, and
   the flow is read from the commit:

   ```bash
   cp -R examples/roadmap ~/roadmap
   cd ~/roadmap && git init && git add -A && git commit -m init
   ```

2. Turn the roadmap on for the project in `projects.json`, with a `roadmap` block (the file's `version` becomes 2):

   ```json
   { "version": 2, "projects": [
     { "id": "web", "members": ["github:acme/web"],
       "roadmap": { "mode": "advise", "goals": "Stable exports for the billing launch." } } ] }
   ```

   Start with `advise`: each update is kept as a proposal you apply on the console. `keep` lets an update apply on
   its own within its limits.
3. Add the entry from `triggers.roadmap.example.json` to your triggers file, with `folder` set to the absolute path
   of your copy and `project` set to your project's id. Declare the resolver that reads its secret
   (see [`docs/secrets.md`](../../docs/secrets.md)).
4. Add the forge's API host to `egress-allowlist.conf`, for example `api.github.com`.

The entry does not set `"github": true`, on purpose: that would hand the deployment's own GitHub credential to a job
that reads issue text. The flow reads with a token of its own (`ROADMAP_READ_TOKEN`), with Issues and Pull requests
read only on the project's repositories.

To keep a copy of the roadmap in one pinned issue on the forge, add a second secret, `ROADMAP_MIRROR_TOKEN`, with
Issues write on the one repository that holds the issue. The flow writes that issue alone (no labels, no milestones:
a label is a forge event that can start runs) and says in its update what became of it; the Roadmap tab shows a
failed write. pi-dispatch's own store stays the roadmap's truth, so an edit made in the issue by hand changes nothing.
Without the secret the flow writes nothing on the forge.

## Test it with zero spend

Point the trigger at a local model with a nonzero price, set `"flow": "roadmap-fixture"`, and run it now:

```bash
pi-dispatch run --trigger roadmap-web
```

The worker logs `roadmap_collected`. In `advise` mode its outcome is `proposed`; in `keep` mode it is `applied`, and
every open item is in Later. Switch `"flow"` back to `roadmap-keeper` for real runs.
