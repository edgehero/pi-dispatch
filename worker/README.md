# @edgehero/pi-dispatch

The worker and the `pi-dispatch` command line tool of
**[pi-dispatch](https://github.com/edgehero/pi-dispatch)**, which runs the
[pi](https://github.com/earendil-works/pi) coding agent for you in the background, in a sealed box for each job, up to the spending limit
you set, and shows it all on one web page. Most people want the
[main README](https://github.com/edgehero/pi-dispatch#readme) first: it explains why and how to use it.

The worker takes jobs from a durable queue (Valkey with BullMQ). Before anything is spent it checks every
cap that applies: job counts and a daily token count for the whole deployment, job counts per repo, folder
or project, and dollars per day, week or month for the deployment and per repo, folder, project or model,
plus each project's share of the budget split. It then starts one locked down container per job (Docker or
Podman), holds the job to its own dollar cap when one is set, gives the agent the job, records what it loaded, what it did
and what it cost, and removes the container. Jobs come from the command line, from cron triggers, or from
forge events that the
[receiver](https://www.npmjs.com/package/@edgehero/pi-dispatch-receiver) queues.

## Start

You need Docker or Podman and Node 22.19 or newer on one machine that stays on (a Linux server or VM, or
your own Mac or Windows machine with Docker Desktop), and an API key for a model provider that pi supports.
pi-dispatch itself needs no AI key: the key is for pi, inside each job.

```bash
mkdir my-dispatch && cd my-dispatch
npx @edgehero/pi-dispatch up        # job image, Valkey with a password, egress proxy, config files, doctor
#  edit .env and set your provider key
npx @edgehero/pi-dispatch worker    # run jobs
npx @edgehero/pi-dispatch run ./my-project --task "add type hints" --flow tidy
```

On the NVIDIA OpenShell venue (`PI_BACKENDS=openshell` in `.env`), `up` also checks its gateway, offers to start
and register it (it never installs OpenShell), and puts the job image into the gateway's engine
([backends](https://github.com/edgehero/pi-dispatch/blob/main/docs/backends.md#the-openshell-venue)).

A local job edits your folder **in place**, and there is no undo, so commit first. The worker refuses a
folder with uncommitted changes unless you pass `--force`. The folder must be the root of a git repository
with at least one commit, and `run` refuses any other folder before it queues anything.

## Commands

| Command | Does |
|---|---|
| `init` | write `.env` and the config files into this folder (never overwrites) |
| `up` | one pass that asks before each container action: image, Valkey, egress proxy, `init`, `doctor` |
| `console` | get into the web console: starts its service if it stopped, then opens your browser signed in |
| `doctor [--fix] [--live] [--openshell] [--secrets] [--no-publish] [--check-pools --cap-usd AMOUNT]` | check the whole setup; `--live` reads the isolation guarantees back from real containers; each run publishes its checks (paths, URLs and secret values cut out) for the console and the panel, unless `--no-publish`; `--check-pools` then makes one short paid call to each random pool candidate no free read speaks for |
| `worker` | run jobs from the queue |
| `run <folder> --task "..."` | queue one job against a local folder |
| `run --trigger <id>` | fire one cron trigger from the triggers file now, once, as its schedule would |
| `status`, `pause`, `resume`, `cancel <jobId>` | control the running worker from any terminal |
| `status --target owner/repo#12` | what the queue holds for one issue or pull request (`group/project!7` for a GitLab merge request): its jobs queued or running, and for each flow whether asking again would be joined to a job or dropped |
| `steer <jobId> "..."` | send a running job a message, which the agent reads between its steps (`--later` once it would otherwise stop) |
| `capacity` | how busy each host was over the last day, week or thirty days, read from the run records |
| `metrics` | the deployment's numbers in the Prometheus text format, printed or written to a file (`--out`) |
| `service render\|install\|uninstall\|status\|start\|stop\|restart` | run the worker (or `--receiver`, `--console` for the operator console, or `--relay` for the model relay) as a service (user level on macOS and Linux, nssm on Windows) |
| `relay` | run the [model relay](https://github.com/edgehero/pi-dispatch/blob/main/docs/model-relay.md) in a terminal, which keeps the model key out of the jobs; `service install` runs it as a service |
| `backup <folder> [--drain] [--yes] [--with-sessions] [--deadline-ms <n>] [--report] \| --check [--json]` | stop the writers in order, copy the Valkey volume (on the host that runs it) and every stateful file with its timestamps and checksums into a new folder, and start everything again ([backup](https://github.com/edgehero/pi-dispatch/blob/main/docs/backup.md)); `--check` changes nothing and says what would stop, how much it copies and which entries are secret. The console's Back up now runs it for you |
| `restore <folder> --check [--json] \| [--drain] [--yes] [--files-only] [--deadline-ms <n>] [--report]` | `--check` changes nothing and says what the backup brings back (one-shots that fire again, spend windows that under-count, held jobs, newer run records); without it, put the backup back and run doctor. The console's Restore runs it for you |
| `join <address> <code>` | join this machine to a fleet with the code of a line from **Fleet > Add a machine**; `install.sh` runs it for you |
| `machine finish` | finish a rename or a retirement of this machine that was cut short, in its deployment folder |
| `setup github` | create a GitHub App in one browser click |
| `auth` | manage host owned subscription authentication: `status`, `login`, `logout`, `usage`, `trial` |
| `canary` | replay up to three retained jobs on another model in disposable workspaces, under one experiment cap |
| `agent try antigravity` | try an agent that is not pi, on a stand-in model: it costs nothing |
| `agent sign-in antigravity`, `agent sign-out antigravity` | sign in to Google's own agent for this machine's jobs, or take that away. [Which jobs run with it](https://github.com/edgehero/pi-dispatch/blob/main/docs/agents.md) you choose on Models |
| `updates` | which pi and which extensions jobs run, what is newer, and adopting it |
| `opener install` | register `pi-dispatch-open`, so the console can open a sandbox in your own terminal |
| `mcp` | sign this host in to MCP servers that take only an OAuth sign-in: `status`, `login`, `logout` |
| `import-pi` | stage your own pi setup (models, skills, persona) for every job, without credentials |
| `chat <jobId \| url \| key>` | follow and steer a running job, answer a parked one, or fork a finished one into your own pi (`--fork-as-job` to run it as a job), through the operator console |
| `failed list`, `failed remove <jobId>`, `failed remove --replaced`, `failed remove --all` | list the failed jobs and take away what is done with, through the [operator console](https://github.com/edgehero/pi-dispatch/blob/main/docs/console.md): chosen ones, those a later run replaced, or all of them; `--preview` says first what would go |
| `requests list`, `requests show <id>`, `requests withdraw <id>` | read what waits for you and take away what is no longer needed, through the operator console; an agent's token does it where [you let it](https://github.com/edgehero/pi-dispatch/blob/main/docs/console.md#a-session-that-handles-your-requests) |
| `sandbox <jobId>` | reopen a finished run's workspace in a fresh container with no credentials; `--list`, `--attach` and `--new` to see, return to or prepare one |
| `resident <list\|pause\|resume\|logs> [<name>]` | see the residents of the triggers file's `residents` block, pause one (its credential is withdrawn and it stops), resume it after you confirm, or read the end of its current segment's log on this host |
| `triggers check [file]` | judge a triggers file before you move it over the one the services run: the worker, the receiver, the poller and the watch collector each say whether they would load it, and why not |
| `egress render` | write `model-endpoints.conf` from `model-endpoints.json` and `egress-private/private-endpoints.conf` from `private-endpoints.json`, then print the command that reloads the egress proxy |

Before you rely on it, read [`SECURITY.md`](https://github.com/edgehero/pi-dispatch/blob/main/SECURITY.md).
In short: the agent can read the provider key and the forge token inside its container, and the
guardrails that tell it not to leak them are prompt text. The default GitHub source (`gh`) forwards your
whole login, full scope and never expiring. pi-dispatch never merges anything, but the job's token can,
so branch protection on your default branch is the real control.

The full guide, with the console, triggers, providers, the panel and every forge, is the
[main README](https://github.com/edgehero/pi-dispatch#readme). MIT licensed.
