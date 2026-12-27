# GitHub automation

This page is the detail behind the [GitHub automation](../README.md#github-automation) section of the README.

Label an issue, and a container works it on a fresh clone, opens a PR, and comments back:

```mermaid
flowchart LR
  GH["GitHub repo<br/>issue labeled, @pi comment, PR, or review"] -->|"webhook, HMAC-signed"| R
  subgraph EDGE["receiver/ (public edge, binds 0.0.0.0)"]
    R["verify raw-body HMAC (401 on mismatch)<br/>filter: label allowlist, author gate, bot-loop"]
  end
  R -->|"enqueueGitHubJob (jobId = gh-&lt;delivery&gt;)"| Q[("Valkey + BullMQ<br/>pi-jobs, AOF, 31d+ retention")]
  subgraph HOST["worker/ (host process)"]
    W["mint the job's token, refuse an unprotected branch,<br/>hardened clone at the default-branch SHA, run container"]
  end
  Q --> W
  W -->|"docker run --rm"| C["job container: the agent commits,<br/>pushes --force-with-lease, gh pr create, comments"]
  C -->|"GITHUB_TOKEN via env only, human lands by default"| GH
```

## Who can start a job, and what the token can do

- Only a collaborator's label, `@pi` comment or formal review starts a job. The label is the approval
  step. PR triggers (label, comment, auto on open/update, or a submitted review) gate the auto path on
  the PR author being a collaborator. A fork PR from a stranger never auto-fires. A review trigger gates
  on the **reviewer** instead. This way a collaborator reviewing that same fork PR can fire it.
- What bounds the per-job token depends on which auth source you run. The App creates one scoped to a
  single repository. It expires in an hour, and the worker revokes it
  [when the job ends](job-limits.md#a-github-app-token-ends-with-its-job). The default `gh` source forwards your own login into every
  token-carrying job. It has full scope and does not expire. This is what `pi-dispatch doctor` warns
  about. Under every source it *can* merge, because GitHub gates push and merge behind the same scope.
  **Branch protection on your default branch is the real control.** The worker refuses an unprotected
  repo before any spend. A classic branch protection rule counts, and so does a ruleset that requires an
  approved pull request ([which branches count as protected](#which-branches-count-as-protected)).
- The checkout is always the base repo at its default-branch SHA. It is never a PR branch. Landing a
  commit on your default branch is enough to run code in a job container. Issue and comment text never
  runs code. It stays data.

## Credentials in one click

`pi-dispatch setup github` runs GitHub's App Manifest flow against your own
loopback. One browser click creates the App id, private key and webhook secret. Every `.env` line is shown
before one consent. The key lands with mode 0600. No secret is ever printed. The App is the strongest
auth source (per-repo one-hour tokens). A fine-grained PAT carries an expiry you set. `gh` carries
neither (`GITHUB_AUTH_SOURCE`).

### From the console

The console's **Set up** page makes the same App with buttons, where it has the host setup grant (#1265). Its
**GitHub App** card asks for the webhook (your receiver's public address, or none when the poller brings the events), an
organization if the App is not yours, and a name. Then:

1. **Create on GitHub.** Its preview says what the App asks for, and that nothing is written on the host. Confirm it,
   and a link opens GitHub's form in a new tab, from the host's own address. Press GitHub's button there; GitHub sends
   that tab back to the host, and the card moves on.
2. **A browser on another machine** (the console reached on your network, through a tunnel or a proxy): GitHub sends the
   tab to `127.0.0.1`, which there is your own machine, so the tab fails to load. Copy its whole address into the card
   and hand it over; the host checks it belongs to this setup and finishes the App. The address carries GitHub's
   one-time code: the console keeps it for a minute at most and shows it nowhere. Through a tunnel, GitHub's form opens
   only where the tab can reach the host's port the card names, so forward that port too, or open the page on the host.
   On a console reached over your local network, the form and that address cross the network unencrypted, as a sign-in
   there does: anyone who can alter that traffic could take GitHub's code and with it the App's key, and whatever
   listens on that port of your own machine gets the code. The preview says so; a browser on the host, or an ssh tunnel
   forwarding both ports, is the safer way. The form opens once: to open it again, stop the setup and start it again.
3. **Write the key on the host.** Its own preview lists the key file and every line it writes (the webhook secret only
   where none is set), then its own Confirm writes them.
4. **Install the App on GitHub**, on GitHub's own page, then **read the installation**: the console asks GitHub which
   installations the App has and writes the one you confirm.
5. **Copy the key to other hosts** whose jobs use the App. Each copy is sealed to that host's own key on the way, so
   Valkey sees ciphertext only and this console never holds the key. That host then needs the App's id, the
   installation id and its GitHub source set to the App, on its own page.

The merge identity's App ([merge grants](merge-grant.md)) is made the same way, from the card's second form. Only the
sign-in that started a setup takes its next step; one runs at a time, and it ends after 30 minutes, or 10 without an App,
or when you stop it. A setup that ended keeps what it wrote; an App GitHub created stays on GitHub until you delete it
on its settings page. Without the grant, or on a read-only console, the card folds `pi-dispatch setup github` below
the reason.

## App permissions

No job's App gets the Workflows permission. A change to a workflow file is proposed by the job, approved by a person and pushed by the
merge identity, whose App may have it ([changes to protected files](merge-grant.md#changes-to-protected-files)).

The App that `pi-dispatch setup github` makes asks for these repository permissions, named as GitHub's settings page
names them:

| Permission | Access | What needs it |
|---|---|---|
| Contents | Read and write | the agent pushes its branch, and before each job the worker reads whether the default branch is protected |
| Pull requests | Read and write | the agent opens its pull request |
| Issues | Read and write | the worker's status comments, the agent's replies and the labels the worker puts on an issue (`pi-working` while a job runs, [triggers](triggers.md#which-issues-a-job-is-working-on); `pi-awaiting-input` while one waits) |
| Metadata | Read-only | GitHub gives it to every App; the worker reads the default branch's ruleset rules with it |
| Checks | Read-only | the [merge gate](merge-grant.md) and the [work look](work.md#the-pull-request-look) read a pull request's head checks (asked for since issue #834) |
| Commit statuses | Read-only | the same, for checks reported as commit statuses |

When the worker starts under `GITHUB_AUTH_SOURCE=app`, it reads what the App's installation was granted and logs a
`github_app_permission_missing` line naming any of the first four it lacks. Checks and Commit statuses are asked for
by `pi-dispatch setup github` since issue #834 and are not in that check, since no job needs them: without them the
merge gate and the work look record every pull request's checks as unreadable, which the worker says once at boot in a
`github_app_check_reads_missing` line (issue #1309). To add one, set it in the App's settings on GitHub
(Developer settings, GitHub Apps, then the App, then Permissions & events), save, and accept the new permission on
the App's installation. Until the installation accepts it, its tokens do not carry it.

### Which branches count as protected

Before each job, the worker reads the default branch, and it counts the branch as protected in two cases:

- A classic branch protection rule covers it. The worker does not read what the rule requires, so make it require a
  pull request review.
- An active ruleset covers it with a pull request rule that requires at least one approving review. The ruleset can
  be the repository's own, or one its organization or enterprise applies.

GitHub marks a branch protected for any active ruleset, including one that stops no push, such as the ruleset behind
an organization's automatic Copilot reviews. The worker reads the branch's rules and does not count such a ruleset, so
a repository whose only ruleset is that kind is refused as [`unprotected-branch`](reasons.md#unprotected-branch). A
ruleset that is disabled, or only evaluated, does not count either.

### A token that cannot read the branch

GitHub refuses the worker's read of the default branch to a fine-grained PAT without access to the repository's
contents, and to a classic token or `gh` login not yet authorized for an organization that uses single sign-on. The
worker then refuses each job as [`branch-protection-unreadable`](reasons.md#branch-protection-unreadable), before
anything is spent.

## Three ways to run the trigger edge

Pick one, or let `/dispatch setup` walk you through the choice, which it offers right after the
credentials step:

1. **Webhook receiver on the host** (lowest latency): Run `npx @edgehero/pi-dispatch-receiver` from your
   deployment
   folder. Or run `pi-dispatch service install --receiver` to run it as a user-level service. Your reverse
   proxy or tunnel does the public exposure.
2. **Webhook receiver in a container**: Run `docker compose --env-file .env -f deploy/docker-compose.yml
   --profile receiver up -d`. This runs the prebuilt
   [`ghcr.io/edgehero/pi-dispatch-receiver`](https://github.com/edgehero/pi-dispatch/pkgs/container/pi-dispatch-receiver)
   beside Valkey. It needs `deploy/docker-compose.yml`, which a clone carries and `/dispatch setup` copies in
   when you choose the receiver container. Triggers are mounted read-only. No docker socket goes
   anywhere. In a folder `/dispatch
   setup` built, the
   compose file sits in `deploy/` of that folder. The command names the folder's own project with `-p <folder
   name>` (lower case, only letters, digits, `_` and `-`). Where `pi-dispatch up` had already started the
   deployment's Valkey, add `-f deploy/docker-compose.valkey.yml`. This gives compose's Valkey that same
   volume, so the worker and the receiver share one queue. Run it the same way afterwards. Setup hands
   over only a
   `pi-dispatch-valkey` that is this folder's. It refuses while another deployment's Valkey uses that volume.
3. **No public URL at all**: Run `pi-dispatch-receiver poll` to fetch issue events, comments and PRs over TLS
   with your own credential. It uses conditional requests, nearly free against the rate limit. Same
   gates, same
   queue, about 60 seconds of latency, zero public surface. Pair with `setup github --no-webhook`, which
   also writes `GITHUB_INGEST=poll`, so a webhook receiver you run for another forge serves no GitHub route. A
   fresh poller starts from now and never replays old labels. Name the repositories in `POLL_REPOS`. Or
   run under `GITHUB_AUTH_SOURCE=app` and let the App installation name them
   ([`docs/polling.md`](polling.md)).

## Completion receipts for polled label jobs

After the queue confirms that an original label job completed with exit 0, the worker posts a short fixed receipt
on its issue or pull request. This also happens when the job produced no artifacts and `statusComment` is off.
Its `pi-dispatch-terminal:v1` marker identifies the exact `gh-poll-e<ID>` job. The receipt confirms scheduling
completion only: the work still needs its ordinary checks and independent review.

Failed jobs, attempts awaiting retry, recoveries, replicas and runs parked for input or approval get no such receipt.
A successful final retry of the original job remains eligible. When the post fails (an error from the forge or the
network, or a forge login that did not come up), the worker tries it again after 1, 5 and 15 minutes, while the job
still ended that way, and logs `receipt_lost` when it gives up. A worker that stops before its last try can still lose
it. Missing receipts, including those on older jobs,
remain unknown. The worker neither reconstructs them from agent reports nor repeats a paid job to obtain one.
See [the exact protocol](../specs/interfaces.md#int-forge-terminal-receipt) and [upgrade notes](upgrading.md#completed-label-job-receipts-920).

### Ended receipts

A label job that ends without completing gets a receipt of its own, with a `pi-dispatch-ended:v1` marker, posted
after the comment that says why. The marker names the same `gh-poll-e<ID>` job, how it ended and, where
[reasons.md](reasons.md) explains it, the reason:

- `end=refused`: refused before anything was spent, for example `reason=auth-mixed-billing`;
- `end=stopped`: stopped after the job had reserved money, for example `reason=cost-cap` or `reason=max-minutes`;
- `end=failed`: failed for good, after the queue's last retry, for example `reason=container-infra-exit`, or at once where
  a retry could do the same work twice (`reason=subscription-limit-after-tools`, or `plan-credit-after-tools` on a plan's credit).

So a tool watching the item can tell a stop from a completion, and look the reason up to decide whether asking again
can help, without reading the sentence. The receipt also says that the label that started the job stays on, and that
removing it and adding it again asks again. An operator can retry a failed job under the same id, so the newest
receipt for a job is its end. A dated request that ends silently (a duplicate, a replaced or cancelled date, a job
label removed before the date, a held request still pending, an item or trigger gone) gets no receipt either, since
asking again by the label is not what it needs. The same limits apply as for completion receipts: polled label jobs
only, no recoveries or replicas, a failed post tried again for about twenty minutes, and a check of who posted it. See [the exact protocol](../specs/interfaces.md#int-forge-ended-receipt).

## Answering a question a skill asked

A flow armed with `run.awaitInput` can ask a person a question ([questions.md](questions.md)). Answer it with a
comment that starts this item's comment trigger: the next such comment is the answer to a free-text question, and only
`<phrase> /approve` or `<phrase> /decline [reason]` answers one that takes a decision. The comment passes the comment
trigger's author rules like any other, and the worker takes it as the answer before anything is spent.

## Dated requests

A `pi:after:2026-12-01` label beside a job label, or `<phrase> after 2026-12-01` in a comment, holds the job until that
date ([wait-for.md](wait-for.md#dated-requests)). GitHub sends a date change as two deliveries, `unlabeled` and
`labeled`, in either order: while both labels are on, the later date holds, so the order does not matter. Removing the
date label or the job label (an `unlabeled` delivery, or the poller's `unlabeled` entry) wakes the held job, which
reads the item and ends. GitHub re-fires a label rule whenever any label is added to a labelled item: a re-fire with
the same date joins the held job silently, and one after the date label was removed ends `deferred-start-pending`
rather than running.

## When a delivery fails

GitHub sends each delivery once. It does not send it again on its own, whatever the receiver answered, and it marks a
delivery failed when the answer is not a 2xx or takes longer than 10 seconds. The receiver answers **503** when it
cannot finish a delivery, in two cases:

- **The enqueue failed**, for example while Valkey is down. The receiver logs `enqueue_failed` with the delivery id.
  On a trigger with `replicas`, the line also says how many replicas were queued before the failure (`queued` of
  `replicas`). Those stay queued and run; the rest were never queued.
- **The permission lookup for a close failed** (close triggers only, see [triggers.md](triggers.md)). The receiver
  logs `github_permission_lookup_failed` with the delivery id. Nothing was queued.

Either way the delivery does not run unless someone redelivers it, and GitHub keeps deliveries for that for 3 days.

**Redelivering one.** Open the webhook's **Recent Deliveries**: for the App that `pi-dispatch setup github` made, the
App's settings, **Advanced**; for a repository or organization webhook, its **Webhooks** settings. Pick the delivery
whose id the log line names and choose **Redeliver**. With the REST API, list the deliveries
(`GET /app/hook/deliveries` for the App, `GET /repos/{owner}/{repo}/hooks/{hook_id}/deliveries` for a repository
webhook), find the entry whose `guid` is the logged id, and `POST` to that entry's `/attempts`
(`/app/hook/deliveries/{delivery_id}/attempts`).

A redelivery carries the same `X-GitHub-Delivery` id, so it is queued at most once: a delivery that did queue (one
GitHub marked failed only because the answer was slow, say) is not queued again, since its job id is already in the
queue, and on a replica trigger the replicas already queued stay one job each while the rest queue.

**Where you see failures.** The two log lines, and the console's Connections page, which counts `lookup-failed` and
`enqueue-failed` per forge over the last 24 UTC hours and warns when either is above zero. It counts answers, so a
redelivery that succeeds later does not lower it.

**A close has one backstop.** The polling transport (`pi-dispatch-receiver poll`, [polling.md](polling.md)) reads
closes from the events feed with its own ids and retries a failed lookup itself for a while, so it catches a close
the webhook answered 503 for, on a repository it polls. On any other repository a close answered 503 needs a redelivery.
