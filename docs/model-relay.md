# The model relay

A job needs a model, and a model needs a key. Without the relay that key is in the job's container, where anything the agent runs can
read it, copy it and use it long after the job is over. With the relay, the key stays on the machine. A job gets a token of its own that
works for that one job, through the relay alone, and stops working when the job ends.

It serves jobs on Docker and Podman whose key is for **Anthropic, OpenAI or OpenRouter**. What it does not change is in
[What it does not cover](#what-it-does-not-cover).

## Set it up

```sh
pi-dispatch service install --relay
```

Run it once on each machine that runs jobs, in the deployment folder. It installs one more service beside the worker and opens the way to it
in the egress proxy. Installing the worker with `pi-dispatch service install` installs its relay too.

As a system service on Linux, run `pi-dispatch service install --system --relay` twice: the first time prints the `sudo` commands for the unit, and the
second time, once it runs, opens the way to it.

**An upgrade alone changes nothing.** Until the relay has answered once on a machine, its jobs hold the key as they did before, and doctor
and Fleet say so. From then on that machine's jobs need it:

- **A relay that does not answer makes jobs wait.** They are asked again every 30 seconds and start once it answers. A job never gets the
  real key instead. `pi-dispatch service restart --relay` starts it again.
- **`pi-dispatch service uninstall --relay`** takes it away on purpose. Jobs that start after that hold the key again.

`pi-dispatch doctor` asks the relay the way a job does and says, for each provider with a key on the machine, whether the key stays out of
the job. `Settings > What jobs hold` in the console shows the same for every machine.

The job image has to know the relay. A job on an older image is refused before it costs anything
([job-image-model-relay-unsupported](reasons.md#job-image-model-relay-unsupported)), and doctor says so beforehand for the image of `PI_JOB_IMAGE`, not for one that an automation names itself: use the image of the
same release.

## Count, then enforce

`PI_MODEL_RELAY` in the machine's `.env`, or **Jobs get a token, not the key** on the machine's Settings page:

| Value | What it does |
|---|---|
| `auto`, the default | Counts each call beside pi's own meter. After 50 jobs in a row where the two agree within 1%, it moves on to `enforce` by itself. |
| `count` | Counts, and never refuses a call for its cost. |
| `enforce` | Also refuses a call that could take a job past its cost cap, and closes the provider's own address to the job. |
| `off` | No relay: jobs hold the key. |

Restart the worker after a change in `.env`. **`count` and `enforce` ask for a relay from the first job**, so without one that answers every job whose
key would go to it waits. Set the relay up first.

`PI_MODEL_RELAY_PORT` moves the relay from port 7791. After a change, restart the relay and the worker, then run `pi-dispatch egress render` and the
reload it prints: the proxy opens that one port.

pi's own meter runs inside the job, so a program there can go around it. The relay counts outside the job. A run's page shows both counts, and
which calls came from another program: a `curl` with the job's token is counted, priced and named there, although pi never saw it.

**What `enforce` cannot price it refuses**, in a job with a cap: a tool the provider runs itself, such as its web search, a dearer
tier it has no price for, and any setting the relay does not know. A model that picks another one per call, such as `openrouter/auto`, has no price beforehand. Its calls
go one at a time, so the last one can take a job past its cap.

A request can also bring in more than it holds: a PDF, a file, an answer kept at the provider, or behind OpenRouter a picture
by its web address. The relay counts that as the most the model can read, so near its cap such a call can be refused although it would have fitted.

**In `enforce`, a tool that needs the provider's own address** with a key of its own needs that host on the project's or the
automation's list ([allow a host](egress.md#allow-and-block-a-host)).

## A project that opts out

A project keeps the key in its jobs with **The model relay** off on its Settings page, or `optOut: ["model-relay"]` in
[projects.json](projects.md). Only a person can do that. Its jobs then wait for no relay, and none of their calls are counted by it.

## What a job sees

The job's `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `OPENROUTER_API_KEY` holds a token that starts with `pdr_`. pi sends its calls to the
relay by itself. A script of yours that calls the provider's address directly with that variable gets the provider's own "not authorised"
answer, a 401. Give such a script a key of its own through [secrets](secrets.md).

The relay takes the paths pi uses and refuses every other one, so the token opens no account page, file or batch. An automation with a
[list of models](triggers.md) also holds the relay to that list. Without one the job may call each model of its provider, as pi may.

A job that [waits for an answer](questions.md) has no working token while it waits. It gets a new one when it goes on, and the relay counts on from
where it was. Where its sandbox was closed meanwhile, the new one starts with what is left of the cap.

## What was tried for real

On 2027-01-02, without an account at any provider:

**A job's token sent straight to the provider** is refused with a 401, each time for a made-up `pdr_` token:

| Provider | Address | Its answer |
|---|---|---|
| OpenAI | `/v1/responses` | `invalid_api_key` |
| Anthropic | `/v1/messages` | `authentication_error`, as `x-api-key` and as a bearer token |
| OpenRouter | `/api/v1/chat/completions` | "Missing Authentication header" |

**The system service** under systemd 252, in a Debian 12 container that boots with it, installed with the commands that `pi-dispatch service install --system --relay` prints:

- It starts, runs as the worker's user and not as root, and comes back after a restart, a `kill -9` and a restart of the whole container.
- A `PI_MODEL_RELAY_PORT` it cannot use stops it with exit 2, and systemd does not try again.
- With no call under way it stops within a second.
- Uninstalling it prints the `sudo` commands for the unit. After those, no unit, no process and no line in the egress proxy's rules is left.

**Not measured yet**: what the relay counts beside pi's own meter on a real provider's answers, what a provider bills for a PDF, a thread
it keeps and reasoning it keeps, how fast GitHub refuses a GitHub App's token after a job, a job's call through the system service, and the
service of a user on Linux or macOS. The relay was tried with real job containers
and a stand-in for the provider.

## What it does not cover

- **A subscription** keeps working as it did: the job holds a short-lived access token that the machine renews
  ([subscriptions](subscription-auth.md)).
- **Another provider** keeps its key in the job. So does a provider whose address your `models.json` changes, and a key that the job also
  gets under another name. Doctor and the machine's Settings page say which and why.
- **Jobs on OpenShell** keep that venue's own placeholders ([backends](backends.md)).
- **Always-on automations and the Assistant** hold their key as before.
- **`pi-dispatch canary`** runs its trial of a pi package with the key in the sandbox, as before.
- **`PI_EGRESS=0`**: a job that reaches any address goes around a relay, so there is none.

## Where the key is

The worker writes one file for each job that runs, in `model-relay/grants` in the deployment folder: mode 0600, named after the token's hash,
with the key in it and never the token. A job whose task folder holds that folder is refused
([local-folder-holds-model-keys](reasons.md#local-folder-holds-model-keys)). The file is removed when the job ends, and what a stopped worker left is cleared when it starts again. The relay
reads that file at every call and holds no key of its own. It has no Valkey login and no forge token, and logs no token, key or text of
a call. What an attacker gets from a job, and what is left, is in [SECURITY.md](../SECURITY.md#the-model-relay-1311).
