# Azure DevOps triggers

An Azure DevOps work item tagged by a project member, or a pull request opened in one, starts the same job
GitHub does: same queue, same container, same budget, same pause windows, same run history.

```jsonc
{ "on": { "type": "label", "any": ["pi:fix"] },
  "run": { "kind": "azure", "flow": "fix", "repository": "widgets", "image": "pi-job:azure" } }
```

Two fields there are Azure-only, and both are explained below: `repository`, because a work item does not
name one, and `image`, because Azure's CLI does not fit in the default one.

## Read this first: the transport is the weakest of the four

**Azure DevOps Service Hooks offer no HMAC.** A subscription can carry HTTP Basic credentials or a static
custom header, and nothing else. That means the credential proves *the sender knew a secret* and says
**nothing about whether the body arrived as it was sent** — anyone holding it can compose any delivery.

Three consequences, none of which pi-dispatch can engineer away:

1. **HTTPS is mandatory.** Over plain HTTP the credential is on the wire in base64, which is not
   encryption. Azure requires HTTPS for Basic auth; do not work around it.
2. **The delivery id comes from the body**, because Azure sends no delivery-id header at all. That is the
   one departure the GitLab arm explicitly refuses — and it refuses it *there* because GitLab has a header,
   which Azure has not. A delivery with no `id` is rejected rather than run undeduplicated.
3. **There is no replay window.** Azure signs no timestamp, so unlike GitLab there is no second line of
   defence: once a job key ages out of the 31-day retention, a captured delivery replays as new paid work.

What still holds: the author gate runs on every delivery, so holding the secret does not let a stranger
name themselves a project member; and every money gate — budget cap, pause windows, branch policies —
applies to a forged delivery exactly as to a real one.

The full reasoning is `OQ-015` in [`specs/open-questions.md`](../specs/open-questions.md). If you are not
comfortable with it, this is the arm not to enable.

## Set it up

```bash
AZURE_ORG_URL=https://dev.azure.com/your-org
# a PAT for a dedicated identity -- see the scope trade-off
AZURE_TOKEN=...
# or: header
AZURE_WEBHOOK_MODE=basic
# for basic: the base64 of "user:password" you set on the subscription
AZURE_WEBHOOK_SECRET=...
# required only when MODE=header
# AZURE_WEBHOOK_HEADER=X-Pi-Secret
```

`AZURE_AUTH_SOURCE` accepts only `pat` and defaults to it. Azure DevOps has no App or installation-token
equivalent, so the variable exists to refuse a wrong assumption of symmetry with `GITHUB_AUTH_SOURCE`
rather than to offer an alternative, and it is read only once `AZURE_TOKEN` is set
([`docs/gitlab.md`](gitlab.md#set-it-up) states it once).

`AZURE_WEBHOOK_MODE` is **required** and deliberately not defaulted. Both modes are shared-secret compares
that cover no bytes, so which header carries the secret is something somebody has to have decided — a
default would let you arm an endpoint without ever noticing what its gate does and does not prove.

Then create Service Hook subscriptions (Project Settings → Service hooks → Web Hooks) pointing at
**`/azure`**, for the events you want:

| Event | What it drives |
|---|---|
| Work item created / updated | the tag trigger |
| Work item commented on | the comment trigger |
| Pull request created / updated | the pull_request trigger |
| Pull request commented on | the comment trigger, on a PR |

An Azure-only deployment needs nothing from GitHub. Every forge arm is conditional: the receiver mounts a
forge's route, resolves its identity for the bot-loop guard, and requires its credentials only when your
triggers name that forge. So no `WEBHOOK_SECRET` and no `gh` login are needed here, and `/` (the GitHub
endpoint) answers 404 rather than 401, because an endpoint that answers is one you could believe is armed.
Add a `github` trigger later, or set `GITHUB_AUTH_SOURCE`, and both become required again from the receiver's next start, as they should,
unless `GITHUB_INGEST=poll` says GitHub comes from the poller ([polling.md](polling.md)).

Then start it: `pi-dispatch-receiver` from your deployment folder, where `serve` is the default command, or
the container profile instead (`docker compose --env-file .env -f deploy/docker-compose.yml --profile receiver up -d`,
it needs `deploy/docker-compose.yml`, which a clone carries and `/dispatch setup` copies in when you choose the receiver container); [`docs/github.md`](github.md#three-ways-to-run-the-trigger-edge) lays out the choice. The third way it offers, `pi-dispatch-receiver poll`, cannot serve this
forge: the poller reads api.github.com and has no Azure path at all.

## Tags are the label analogue, and the DIFF is the trigger

Azure has no `labeled` event. A tag change arrives as `workitem.updated` carrying a before/after pair, and
the set your rule is tested against is **what was added** — not the tags the item currently has.

That distinction is the difference between a working trigger and a runaway bill. If the current set
matched, every later edit of any field on a tagged work item — a retitle, a reassignment, a typo fix —
would start another paid run, forever.

Practical consequences:

- Adding `pi:fix` to a work item fires. Editing its title afterwards does not.
- **Removing** a tag never fires.
- A work item **created** already carrying the tag fires: it changed from having none.
- **A `pi:after:` date tag** ([dated requests](wait-for.md#dated-requests)) is the one addition matched against the
  whole new tag set: tagging `pi:after:2026-12-01` on a work item that already carries `pi:fix` dates that job. Removing
  the date tag or the trigger tag wakes the held job, which reads the work item's `System.Tags` and ends. Azure keeps a
  tag's spelling project-wide, so if a tag `PI:After:...` was ever created, the date is refused as invalid with a
  comment: only `pi:after:` in lowercase parses. Pull requests carry no tags here, so only a comment's `after` dates one.
- Tags are one semicolon-separated string on the wire (`"performance;urgent"`); spacing is trimmed, so
  `a; b` and `a;b` behave the same.
- The `pi-awaiting-input` tag of a parked job ([sessions](sessions.md#parked-jobs-the-agent-asks-then-waits)), and the
  `pi-working` tag of a work item a job is working on ([triggers](triggers.md#which-issues-a-job-is-working-on)), are
  written the same way: read `System.Tags`, add or remove that one tag, write the list back. The write first tests the
  revision it read, so a tag someone else added in between is not written over (a refused test reads the work item once
  more), and a list that already says what is asked is not written at all. A work item answered without its revision
  number is written without that test, and the worker logs `azure_tags_unversioned` with its number. Tags are matched
  without regard to case, as Azure matches them. These calls are tested
  against recorded Azure responses only, not a live organisation.

## A work item does not name a repository

Azure work items belong to a **project**, and a project may hold many repositories — so nothing in the
delivery says where the agent should work. `run.repository` supplies it, and is **required** on azure
`label` and `comment` triggers: exactly the two a work item can fire. It is **refused** everywhere else,
which means on every other forge's triggers *and* on an azure `pull_request` trigger, because a pull request
names its own repository. Refused rather than accepted and ignored: a field that quietly does nothing is one
an operator sets once and then trusts.

## Pull-request actions are Azure's own words

An azure `pull_request` trigger takes exactly two action words, `created` and `updated`:

```jsonc
{ "on": { "type": "pull_request", "action": ["created", "updated"] },
  "run": { "kind": "azure", "flow": "review" } }
```

GitHub's `opened` or GitLab's `open` on an azure rule is **refused when the file loads**, rather than left to
load clean and never match an event. There is no close word either: the close triggers the other forges got
in issue #231 (the `issue` type, and a close-only `pull_request` rule) are **refused at load on azure** — not
yet covered rather than declined, because a work item's close is a `System.State` transition whose terminal
names vary by process template, and a PR abandon arrives as `git.pullrequest.updated` with nothing in the
projected subset to tell it from any other update. `git.pullrequest.merged` stays unoffered with it. A label
predicate is refused here too, for the reason in the unsupported list below.

## Who can trigger a job

The actor's **project membership** is resolved from the Graph API. Two lookups (three requests), not one: the
actor is resolved to a subject descriptor, then the project's own descriptor is fetched and the actor's
memberships are checked against it, transitively, so a member of a team inside the project counts. A lookup
that **cannot be completed** (a 5xx, a dead socket, a token that cannot read the Graph, a 200 in a shape the
harness does not recognise) answers **503**, which Azure resends for about 3 minutes and, if it still fails, on
probation for about 36 hours ([When a delivery fails](#when-a-delivery-fails)).

The actor arrives in two different shapes depending on the event, and this is the sharpest edge on this
forge:

- a **pull request** names them by GUID;
- a **work item** names them only as `"Display Name <email>"`, with no id anywhere.

So the address is matched **anchored**, never as a substring: the address inside a trailing `<...>`, or the
whole trimmed string when that string is itself nothing but an address. The display half is
attacker-settable: someone who names themselves `pi-bot@example.com is not me` must not read as the
harness, or as anyone else.

**How the email path scales, and its one bound.** Azure's Graph has no lookup-by-email endpoint, so the
work-item path fetches the organization's user list and filters it locally, following the continuation
token across pages until it finds the actor. An actor on the first page still costs exactly one request.
The walk is bounded at 20 pages, and reaching that bound is reported as **indeterminate**, not as a
refusal: the receiver answers **503**, which Azure resends for about 3 minutes and then on probation (see
[When a delivery fails](#when-a-delivery-fails)), because "we could not finish
looking" and "you are not allowed" are different answers and only one of them should look like a refusal.
An actor genuinely absent from a list that ends is still a determinate refusal (204). Pull requests skip
all of this: a PR names its actor by GUID, which is a direct descriptor lookup.

Your `AZURE_TOKEN` needs to be able to read the Graph (`vso.graph`). If it cannot, every delivery answers
503 rather than silently admitting or refusing anyone.

## When a delivery fails

Azure DevOps is the one forge that sends a failed delivery again on its own, and only for a short while. The
receiver answers **503** when it cannot finish a delivery: the membership lookup above failed
(`azure_membership_lookup_failed`), or the enqueue failed, for example while Valkey is down (`enqueue_failed`; on a
trigger with `replicas`, the line says how many were `queued` of the `replicas` before the failure, and those stay
queued). Each line names the delivery id, the payload's own `id`.

- **A 503 is a transient failure** to Azure, which "attempts to resend the notification" (Microsoft's words) up to 8
  times, waiting longer each time, about 3 minutes in all. It resends the same notification, so each resend carries
  the same payload `id` and is queued at most once, and on a replica trigger the replicas already queued stay one
  job each while the rest queue. An outage shorter than that loses nothing.
- **After the last resend it is an enduring failure.** Azure puts the subscription on **probation** (shown as
  *Enabled (restricted)*): it loses the new events that arrive meanwhile, and resends the failed one up to 7 more
  times over about 36 hours. One success brings the subscription back; if all 7 fail, Azure disables it
  (*Disabled (due to failures)*, `DisabledBySystem`). If you re-trigger the work by hand in that time (a new label
  or comment, so a new event with a new `id`), it can run twice: a probation resend that lands more than 10 minutes
  after your new event is not coalesced with it. Check the subscription's History before re-triggering.
- **A 500**, which the receiver answers only for an internal error, is an enduring failure at once: no quick resends,
  straight to probation.

**Where you see failures.** The log lines above, the subscription's **History** (Project settings, Service hooks,
select the subscription), and the console's Connections page, which counts `lookup-failed` and `enqueue-failed` per
forge over the last 24 UTC hours and warns when either is above zero. Each resend Azure makes adds to that count. A
disabled subscription is turned back on from the Service hooks page.

## The scope trade-off

`CONST-TOKEN-SCOPED-PER-JOB` wants a credential that is repo-scoped, minimally-permissioned **and**
short-lived. Azure is the mirror image of Forgejo: it gives you a real **expiry** (operator-chosen, up to a
year, and your organization can cap it by policy) and **cannot scope below the organization** —
`vso.code_write` grants write to every repository in the org, and there is no per-repository token scope.

So the bound has to come from the **identity**, not the token. Mint the PAT for a dedicated account or
service principal, and set that identity's permissions per repository in Project Settings → Repositories →
Security. The token's scopes select a capability class; the identity's permissions decide where it reaches.

## Branch policies, not a protected flag

Azure has no "protected" boolean. `pi-dispatch` reads the branch **policy** list and treats the default
branch as protected when any policy is both **enabled and blocking** and its scope covers the ref. Two
things that surprise people:

- an **advisory** policy (enabled, not blocking) does not count — it does not stop a push;
- a **prefix**-scoped policy protects branches it does not name: `refs/heads/releases/` covers
  `refs/heads/releases/1.0`.

A policy lookup that fails is a **retry**, never "unprotected" — a token that cannot read policies would
otherwise silently disarm the guard that stops the agent pushing to a protected branch.

## The container needs its own image

Every other forge's CLI is one static binary. Azure's is the Azure CLI plus its `azure-devops` extension:
roughly a gigabyte, with a Python runtime. Putting that in the image every job runs would make the
majority pay for the minority, so it lives in a variant:

```bash
docker build -f image/Dockerfile.azure -t pi-job:azure \
  --build-arg BASE=ghcr.io/edgehero/pi-job:latest .
```

`--build-arg BASE=...` is optional now that the Dockerfile defaults to the published image. Pass it when
you want a different base: whatever you tagged locally (`pi-job:latest`), or your own derived image.

Name it on the trigger with `run.image`. If you forget, the job is **refused before it costs anything**:
the image declares which forges it can serve (`dev.pi-dispatch.forges`) and the pre-spend preflight reads
that label on the inspect it already runs. Without it, the job would run, find no `az`, and fail at step 3
inside a paid container — on every single delivery, looking exactly like a bad agent run.

**`run.replicas` works here** (issue #187). `"replicas": 2` on a `label`, `comment` or `pull_request` rule
races two independent sandboxes on one delivery, each on its own `pi/issue-<id>-r<i>` branch, each opening
its own pull request titled `[r1/2] …`. Three things specific to this arm. It is **webhook only**: there is
no Azure poller. Azure's `updated` action is a firehose, like GitLab's `update`, and carries no
positive-selector requirement, so a replicating `pull_request` rule multiplies every edit rather than every
push. And the image must declare `dev.pi-dispatch.capabilities` including `replicas`: the published
`pi-job:azure` inherits that label from the default image it is built `FROM`, but a hand-rolled Azure
variant built from an older base will be refused pre-spend with `job-image-replicas-unsupported`, and the
fix is rebuilding it against a current base rather than editing the trigger.

## A merge grant, in shadow mode

A [merge grant](merge-grant.md) works on an Azure DevOps cron trigger in shadow mode (issue #1231): the worker records
whether it would merge each run's pull request, and a person merges. Merge mode, and grants on label or issue
triggers, are refused when the file loads until they have been checked against a live Azure DevOps (#1253). See
[merge-grant.md, On Azure DevOps](merge-grant.md#on-azure-devops).

## What is not supported

- **Azure Pipelines integration.** pi-dispatch is the trigger and the box; CI stays the project's business.
- **TFVC.** Git repositories only.
- **Completing a pull request**, ever (`CONST-MERGE-NEVER-AUTOMATIC`).
- **A label predicate on an azure `pull_request` trigger.** Azure attaches tags to work items and never to
  pull requests, so `any`/`all`/`none` could never match; the loader refuses it rather than letting the
  rule load clean and never fire.
- **Inferring the author gate from the payload.** Membership comes from the API, or the trigger does not
  fire.

## Answering a question a skill asked

A flow armed with `run.awaitInput` can ask a person a question ([questions.md](questions.md)). Answer it with a
comment that starts this item's comment trigger: the next such comment is the answer to a free-text question, and only
`<phrase> /approve` or `<phrase> /decline [reason]` answers one that takes a decision. The comment passes the comment
trigger's author rules like any other, and the worker takes it as the answer before anything is spent.

A work item's question is not closed when the work item closes (Azure's closed states are the process template's own
words): it waits for an answer, a withdraw or its 30-day expiry. A pull request's is closed when it completes or is
abandoned.
