# GitLab triggers

pi-dispatch services GitLab projects the same way it services GitHub repositories: an issue label, an
`@pi` comment, or merge-request activity starts a job that clones the project at its default-branch SHA,
runs your flow in a container, and comments back.

Triggers live in the same `triggers.json`, with the same `{any, all, none}` label predicates and the same
`flow` / `packages` / `image` options. The only new field is `run.kind`:

```jsonc
{ "triggers": [
  { "on": { "type": "label", "any": ["pi:fix"] },
    "run": { "kind": "gitlab", "flow": "fix" } },

  { "on": { "type": "comment", "phrase": "@pi" },
    "run": { "kind": "gitlab", "flow": "triage" } },

  { "on": { "type": "pull_request", "action": ["open", "update"] },
    "run": { "kind": "gitlab", "flow": "review" } }
] }
```

You can serve both forges from one deployment. Rules are grouped per forge, so a GitHub delivery never
matches a rule you wrote for GitLab even when both select the same label — and you may have one `@pi`
comment trigger on each.

## Set it up

**1. Mint a project access token.** Project Settings → Access tokens. Scope it `api` (see
[the scope trade-off](#the-scope-trade-off) below), give it the **Developer** role, and set the
shortest expiry you will tolerate re-minting. Not Maintainer: a Maintainer token lets the job (and the forge's own
MCP server, [mcp.md](mcp.md#the-forges-own-server)) unprotect a branch or change who may merge, which is the
boundary the next steps rely on.

```bash
GITLAB_TOKEN=glpat-xxxxxxxxxxxx
# your instance, if self-hosted
GITLAB_URL=https://gitlab.com
```

There is no source to choose. `GITLAB_AUTH_SOURCE` exists, accepts only `pat`, and defaults to it: GitLab
has no App or installation-token equivalent, so the variable is there to answer an operator who reasons by
symmetry with `GITHUB_AUTH_SOURCE` and sets `app`, which gets a refusal naming the reason rather than a
setting that quietly does nothing. It is read only once `GITLAB_TOKEN` is set: with no token there is no
GitLab configured and the whole block, this variable included, is skipped.

**2. Add the webhook.** Project Settings → Webhooks, URL `https://<your-host>/gitlab` — note the path;
`/` is the GitHub endpoint. Subscribe to **Issues events**, **Comments**, and **Merge request events**.

**3. Choose a verification mode.** This is required and has no default, because the two are not equally
strong:

| Mode | What it proves | Needs |
|---|---|---|
| `signature` | The body arrived exactly as GitLab sent it (HMAC-SHA256, replay-windowed) | GitLab **19.0+** |
| `token` | The sender knew a secret. **Nothing about the body.** | any version |

```bash
GITLAB_WEBHOOK_MODE=signature
# the "Signing token" GitLab shows you
GITLAB_WEBHOOK_SECRET=whsec_...
```

or

```bash
GITLAB_WEBHOOK_MODE=token
GITLAB_WEBHOOK_SECRET=<the "Secret token" you set on the webhook>
```

The receiver verifies **exactly** the mode you declared. A delivery carrying the other mode's header is
refused even if it is correct — otherwise a sender could pick which gate it faced, and it would always
pick the weaker one.

**4. A GitLab-only deployment needs nothing from GitHub.** Every forge arm is conditional: the receiver
mounts a forge's route, resolves its identity for the bot-loop guard, and requires its credentials only
when your triggers name that forge. So no `WEBHOOK_SECRET` and no `gh` login are needed here, and `/`
(the GitHub endpoint) answers 404 rather than 401, because an endpoint that answers is one you could
believe is armed. Add a `github` trigger later, or set `GITHUB_AUTH_SOURCE`, and both become required again from the receiver's next start,
as they should. The exception is GitHub by polling ([polling.md](polling.md)): set `GITHUB_INGEST=poll`, which
`pi-dispatch setup github --no-webhook` writes for you, and the receiver keeps serving GitLab alone from the same
`.env`.

**5. Check it.** `pi-dispatch doctor` reports whether the token, the verification mode and the webhook
secret are set. Any one of `GITLAB_WEBHOOK_MODE`, `GITLAB_WEBHOOK_SECRET` and `GITLAB_TOKEN` set makes `serve` arm
`/gitlab` and need all three, whether your triggers name GitLab or not (a `GITLAB_TOKEN` set for GitLab jobs alone
counts), so doctor judges them whenever one is set and names `serve` as what refuses to start: `poll` and `watch`
never read them. With GitLab triggers and none of the three set, `serve` starts and arms no `/gitlab` route, and
doctor says those triggers never fire. Where GitHub is in play too, it names the transport that carries it, and it
checks `WEBHOOK_SECRET` only where the receiver serves GitHub.

**6. Start it.** `pi-dispatch-receiver` from your deployment folder; `serve` is the default command, so
there is nothing to type after the name. A container profile is the alternative
(`docker compose --env-file .env -f deploy/docker-compose.yml --profile receiver up -d`, which needs
`deploy/docker-compose.yml`: a clone carries it, and `/dispatch setup` copies it in when you choose the receiver
container), and [`docs/github.md`](github.md#three-ways-to-run-the-trigger-edge) lays out the choice. The third way it offers, `pi-dispatch-receiver poll`, cannot serve this forge: the poller
reads api.github.com and has no GitLab path at all.

## Self-hosted instances

Set `GITLAB_URL` to your instance root and everything follows it: the receiver's member lookup, the
worker's API calls and clone URL, and `GITLAB_HOST` inside the job container so `glab` talks to your
instance rather than gitlab.com. Nothing is hardcoded to gitlab.com; that value is only the default.
(Webhook verification is the exception that needs nothing here, because it reads the delivery's own headers
and the configured mode and secret, never an instance URL.)

```bash
GITLAB_URL=https://gitlab.internal.example.com
```

Two things are worth knowing before you point it at a private instance.

**A private CA needs to be trusted, in two places.** The worker and receiver run on the host, so a CA that
your OS trusts is not automatically one Node trusts:

```bash
NODE_EXTRA_CA_CERTS=/etc/ssl/certs/your-internal-ca.pem
```

Without it, every call fails, and the log names the reason rather than the bare `fetch failed` Node rejects
with. The receiver's boot-time identity check reports `gitlab identity: GET /user failed (...)`, and inside
those parentheses is the fetch's whole cause chain, joined with colons, so the certificate error itself is
what you read. That message is the diagnosis; if you see it, this is what it means. A trust failure is
treated as configuration, so the receiver exits 2 and your supervisor leaves it stopped: setting the CA is
the only thing that changes the answer, and restarting into the same failure would only hide it. An
instance that is merely unreachable is retried in-process (5 seconds between attempts, backing off to 30,
for `RECEIVER_IDENTITY_RETRY_SECONDS`, default 10 minutes); when a window ends the receiver exits 1 and
the supervisor starts another, so an instance restart measured in minutes is ridden out rather than
outlasting the recovery.

The **job container** is a separate trust store: the job's `git push` and `fetch` and `glab` run inside it
(the clone runs on the host first), so the CA has to be in the image. Add it to your own image
(`docs/job-image.md`): a `COPY` of the cert into
`/usr/local/share/ca-certificates/` plus `update-ca-certificates`. The stock image trusts only the public
roots.

**Redirects are refused, not followed.** If `GITLAB_URL` is `http://…` and your instance redirects to
HTTPS, calls fail rather than silently following — a redirect is somewhere to send a credential, and
following one is how a token ends up at a host you did not name. Set `GITLAB_URL` to the final URL.

Plain `http://` works only with the egress policy off (`PI_EGRESS=0`). It sends the token in the clear on
every API call, push and fetch (and the clone on the host), so it is only reasonable on a trusted network, and it is not what the
isolation model assumes elsewhere. With the policy on (the default), GitLab must be served over `https://` on
port 443: git in a job never sends an `http://` remote through the proxy, and the proxy refuses a `CONNECT` to
any other port (issue #508, `docs/egress.md`). Otherwise a job's git push and fetch fail, and on a port other
than 80 its API calls fail too.
`pi-dispatch doctor` warns when `GITLAB_URL` is anything but `https://` on 443.

## Minimum GitLab version: 17.4

pi-dispatch dedups redeliveries on GitLab's own `webhook-id` (called `Idempotency-Key` before 19.0), which
GitLab keeps constant when you resend a delivery. Older instances send neither, and a delivery without one is
**refused with 400** rather than run.

That refusal is deliberate. The alternative — synthesising a key from the payload — produces something
that is *not* stable across a resend, so it would dedup some redeliveries and bill you for the rest. A
clear error beats a guarantee that silently only half holds.

## Who can trigger a job

**A project member with Developer access or above — resolved from the API, for every trigger type.**

This is stricter than the GitHub arm, and it has to be. On GitHub, applying a label requires write access,
so the label *is* the approval step. On GitLab that reasoning fails three ways:

- the minimum role for managing labels has differed across GitLab versions;
- Ultimate's **custom roles** let you grant it at any level;
- **a Guest can set labels on an issue they are creating** — so a stranger can open an issue with your
  trigger label already on it.

So a GitLab label is a routing hint, never an approval, and the actor's `access_level` is checked on every
delivery. Group-inherited membership counts (the lookup uses `members/all`), so a maintainer who holds
their role at the group level is not refused.

If that lookup cannot complete (a 5xx, a dead socket, a revoked token), the receiver answers **503**. It does
not silently drop the event: "we could not tell" and "you are not allowed" are different answers, and only one
of them should look like a refusal. GitLab does not send it again on its own, so resend it once the lookup works
([When a delivery fails](#when-a-delivery-fails)).

## Answering a question a skill asked

A flow armed with `run.awaitInput` can ask a person a question ([questions.md](questions.md)). Answer it with a
comment that starts this item's comment trigger: the next such comment is the answer to a free-text question, and only
`<phrase> /approve` or `<phrase> /decline [reason]` answers one that takes a decision. The comment passes the comment
trigger's author rules like any other, and the worker takes it as the answer before anything is spent.

## When a delivery fails

GitLab sends each delivery once. A 4xx, a 5xx or a timeout is a failure, and GitLab does not retry it. The
receiver answers **503** when it cannot finish a delivery: the access lookup above failed
(`gitlab_access_lookup_failed`), or the enqueue failed, for example while Valkey is down (`enqueue_failed`; on a
trigger with `replicas`, the line says how many were `queued` of the `replicas` before the failure, and those stay
queued). Each line names the delivery id. The delivery does not run unless you resend it.

**Resending one.** In the project, Settings, Webhooks, **Edit** the hook, open **Recent events** (the last 2 days),
**View details** on the delivery, then **Resend Request**. The API can do the same on GitLab 17.4 or later:
`GET /projects/:id/hooks/:hook_id/events` lists the last 7 days, and
`POST /projects/:id/hooks/:hook_id/events/:hook_event_id/resend` sends one again (five requests a minute for each
user, for a given project). A resend fails if the hook's URL has changed since.

A resend carries the same `webhook-id`, so it is queued at most once, and on a replica trigger the replicas already
queued stay one job each while the rest queue. GitLab signs a resend when it sends it, with a fresh
`webhook-timestamp`, so the receiver's 5-minute replay window never refuses a resend in `signature` mode.

**GitLab switches a failing hook off.** After 4 failures in a row it disables the hook for a while, from one minute
growing to 24 hours as failures continue, and from GitLab 17.11 it disables the hook for good after 40. (On a
self-managed instance this applies to project hooks only where the `auto_disabling_web_hooks` feature flag is on.)
So a Valkey outage, or a revoked `GITLAB_TOKEN`, can switch your hook off, and while it is disabled it sends
nothing and refuses resends. Re-enable it by sending a test request from the hook's settings: a 2xx answer turns it
back on. Then resend what failed.

**Where you see failures.** The log lines above, the hook's Recent events, and the console's Connections page,
which counts `lookup-failed` and `enqueue-failed` per forge over the last 24 UTC hours and warns when either is above
zero. It counts answers, so a resend that succeeds later does not lower it.

## Labels: the diff is the trigger

GitLab has no `labeled` event. Adding a label arrives as `action: "update"` carrying a before/after diff,
so pi-dispatch fires on **the labels an event added**, not on the labels an issue currently has.

This matters more than it sounds. If it matched the current set, then every later edit of a labelled issue
— retitling it, reassigning it, changing its milestone — would start another paid run, forever.

Practical consequences:

- Adding your trigger label fires exactly once.
- Editing the issue afterwards fires nothing.
- **Removing** the label fires nothing.
- An issue **opened** with the label already on it fires once (there is no previous set to diff against),
  which is safe only because the access gate above already ran.
- **A `pi:after:` date label** ([dated requests](wait-for.md#dated-requests)) is the one addition matched against the
  whole current set: adding `pi:after:2026-12-01` to an issue that already carries its trigger label dates that job,
  which then waits until the date. Removing the date label or the trigger label (`changes.labels` lost it) wakes the
  held job, which reads the issue and ends; moving the date is one update that queues the new date and wakes the old.

## Merge-request actions are GitLab's own words

| GitHub | GitLab |
|---|---|
| `opened` | `open` |
| `reopened` | `reopen` |
| `synchronize` | `update` (carrying `oldrev`) |
| `labeled` | — *(a label add is `update` with a `changes.labels` diff)* |
| `review_submitted` | `approved` *(near, not equal — see below)* |
| `closed` | `close` |

`approved` and `review_submitted` are the closest the two vocabularies come, and treating them as the same
word would mislead in both directions. `approved` is **one verdict**: GitLab emits it when an approval
lands, and nothing at all for a comment-only review. `review_submitted` is **every verdict** — an approve,
a request-changes and a plain commented review alike — which is why the GitHub side has an
`on.reviewState` narrowing and GitLab has no need of one. The gates differ too: a GitLab trigger is
access-gated by an API lookup on the actor whatever the action, while `review_submitted` is gated on the
reviewer's `author_association` specifically (see `SECURITY.md`).

Writing a GitHub word on a GitLab trigger is **refused when the file loads**. It would not crash anything
otherwise — it would simply never match an event, and the trigger would sit there looking configured and
doing nothing.

`close` is close-only: it never shares a rule with other actions, because a close is gated on the actor
who closed the MR rather than on the author, and it takes `on.number` (the **iid**, the number in the MR's
own URL, not the global id) and `on.once`: see [close triggers and one-shots](triggers.md#close-triggers-and-one-shots). `merge` is still not
offered, and a merged MR does not fire the close rule either: GitLab reports a merge as its own
`merge` action, which drops unhandled, so a close rule fires on an explicit close only.

An MR rule with a label predicate fires on the labels that event added. An MR rule without one fires on
its named actions, which is safe here because every GitLab trigger is access-gated regardless.

## The scope trade-off

A GitLab project access token needs the **`api`** scope to post a note, and `api` grants full read/write
to that project's API. GitLab offers no narrower split — no equivalent of GitHub's `contents` vs
`pull-requests`, and no short-expiry per-job token like a GitHub App's.

So on the credential axis, GitLab is weaker than GitHub's App path, and equal to its `gh` / PAT paths.
`CONST-TOKEN-SCOPED-PER-JOB` states this rather than papering over it. What you can do:

- **Use a project token, not a group token.** A group token reaches every project in the group.
- **Rotate it.** The expiry bound the constitution names as the blast-radius limit is yours to enforce
  here, because no GitLab mechanism enforces it for you.
- **Protect your default branch.** The worker refuses a job whose default branch is unprotected, before
  spending anything — wildcard protection rules (`release/*`, `*`) count.
- **Keep the token at Developer.** Leave "Allowed to merge" on the protected branch at Maintainers, and let no
  approval rule count the token's bot user: then nothing the job runs (`glab`, a `/merge` quick action in a note,
  the forge's MCP server) can merge into it.

The token reaches the container as `GITLAB_TOKEN` / `GL_TOKEN` only, never under the GitHub names: `gh`
would send a GitLab credential to github.com on its first invocation.

## What runs in the container

A GitLab job gets `glab`, not `gh`, and its prompt envelope is written in `glab mr` terms. Both CLIs ship
in the job image; `image/verify-image.sh` checks for both, because a missing one fails silently — the
agent follows an envelope naming a command that is not there, explains itself in prose, and exits 0.

Everything else is identical to a GitHub job: the same isolation flags, the same `/job:ro` inputs, the
same budget and pause windows, the same run history, and the same rule that **the harness never merges**.
The agent is also instructed never to merge by default. A reviewed trigger may
[explicitly permit its job to land its own merge request](triggers.md#allowing-a-job-to-land-its-change),
but this grants no GitLab permission: a Developer token still cannot land on a protected branch whose
Allowed to merge setting permits only Maintainers.

**`run.replicas` works here** (issue #187). `"replicas": 2` on a `label`, `comment` or `pull_request` rule
races two independent sandboxes on one delivery, each on its own `pi/issue-<iid>-r<i>` branch, each opening
its own merge request titled `[r1/2] …`. Two caveats specific to this arm. It is **webhook only**: there is
no GitLab poller, so nothing fans out on a poll. And GitLab's `update` action is a firehose: a merge request
edit, a label change, a description tweak and a push all arrive as `update`, and unlike GitHub's `labeled`
there is no positive-selector requirement to narrow it, so `replicas: 2` on `action: ["update"]` multiplies
every edit rather than every push. See [`docs/replicas.md`](replicas.md) for the budget arithmetic.

## A merge grant

A [merge grant](merge-grant.md) works on a GitLab cron, label or issue trigger. In shadow mode the worker records whether it
would merge each run's merge request, and a person merges. In merge mode the worker merges it itself, with a second GitLab
account of its own, `GITLAB_MERGE_TOKEN` (issue #1250). See [merge-grant.md, On GitLab](merge-grant.md#on-gitlab).

## Follow-ups

When a merge request a job opened goes red, or no longer merges into the default branch, the work goes back to that job
(issue #1443), up to 3 more paid jobs each. The jobs' token reads all of it. See
[follow-ups](follow-ups.md#where-they-act) for what counts as a failed check on GitLab and how to turn them off.

## What is not supported

- **Group-level webhooks.** Untested, and nothing refuses one: verification reads only the delivery's
  headers, and the gate routes on the project id the payload carries. So do not expect an error if you
  configure one; expect behaviour nobody has checked. Configure the webhook per project.
- **Chaining from a GitLab job.** A forge job gets no `/outbox`, exactly as a GitHub job does not — its
  task text is adversarial input (`OQ-009`).
- **Multiple GitLab instances in one deployment.** One `GITLAB_URL`.
- **Per-job token minting.** GitLab can mint project tokens by API, but only from a personal access token
  and only with a date-granular expiry. Not shipped; see `CONST-TOKEN-SCOPED-PER-JOB`.

`OQ-013` in [`specs/open-questions.md`](../specs/open-questions.md) is the honest statement of where this
arm is weaker than the GitHub one, and what would close the gap.
