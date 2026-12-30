# Where it runs, and setting up a host

## Where it can run

pi-dispatch is a long running worker that starts containers, so it runs on a machine where it can do both: Node 22.19 or
newer beside a container runtime, on the same host.

| Where | Works? |
|---|---|
| A Linux server or VM you control (a VPS, a cloud VM, a home server) | **Yes.** The main target. Run the worker as a service ([Run as a service](service.md)). |
| Your own Mac or Windows machine with Docker Desktop | **Yes**, while you are logged in, because Docker Desktop is. |
| Several machines sharing one queue | **Yes** ([`multi-host.md`](multi-host.md)). |
| Serverless and app platforms (Vercel functions, Netlify, Cloudflare Workers, a PaaS without a container runtime) | **No.** There is no container runtime to start jobs in, and nowhere for a worker that never stops. |
| Hosted sandbox services as the place jobs run (Vercel Sandbox, E2B, Modal, Daytona and similar) | **Not yet.** A new venue needs an adapter, and [`backends.md`](backends.md) is the contract it would implement. |
| A Docker or Podman daemon on another machine (`DOCKER_HOST=ssh://...`) | **No.** Job files are mounted from the worker's own disk, which that machine does not have, and it would receive every job's provider key and forge token. |

Only the receiver needs to be reachable from the internet, and only for webhooks. Behind a firewall, use the receiver's
`poll` mode instead, which needs no public URL ([`polling.md`](polling.md)).

- **`local`**, the default: the Docker daemon, or rootful Podman through its Docker API. Easiest to set up, and the only
  choice on Windows. The worker needs the daemon's socket, and that access is equivalent to root on the host.
- **`podman`**: rootless Podman as the worker's own account, on Linux. No daemon runs as root, each job runs as the
  worker's own uid, and Valkey, the egress proxy and the worker run as systemd user units. Pick it for a shared or security
  sensitive server ([`podman.md`](podman.md)).
- **`openshell`**: one NVIDIA OpenShell sandbox per job on a gateway on this host, in copy mode, so nothing of the job is
  mounted into the sandbox. The gateway's policy is the egress control, so no egress proxy starts. A provider made for each job
  holds its secrets, one per endpoint, so the agent sees placeholders rather than the values, with no secrets manager
  needed. `openshell-bind` runs the same policy with the job's folders bind mounted. `pi-dispatch doctor --openshell` checks the gateway first, and both
  [`up`](backends.md#the-openshell-venue) and `service install` set it up. Pinned to OpenShell 0.1.4, since its
  interfaces are marked experimental.

Each job gets the memory and CPUs its project's row sets (4 GB and 2 CPUs by default), and starts only when its size fits
beside what already runs on that machine ([`sizing.md`](sizing.md)).

## Set up a host

A machine that runs jobs for good, rather than while you watch. As an ordinary account, not root, with Docker or rootless Podman and Node
22.19 or newer installed, install into a folder that stays ([step 2 of Install](../README.md#install)), under `umask 022` as shown there, then:

```bash
./node_modules/.bin/pi-dispatch up --console     # lists each action and asks first: job image, Valkey, egress proxy, config, the console's service
./node_modules/.bin/pi-dispatch doctor --live    # checks the setup and reads its isolation back from real containers
./node_modules/.bin/pi-dispatch service install  # keeps the worker running, restarted at boot
sudo loginctl enable-linger "$USER"              # on Linux: user services start with no one logged in
```

**Reach the console from your own machine.** It listens on the host's loopback only. Forward a port, and make a sign in link for that port on
the host ([more](console.md#from-another-machine)):

```bash
ssh -L 4790:127.0.0.1:4790 yourhost              # on your own machine; then, on the host:
./node_modules/.bin/pi-dispatch-console link --name operator --port 4790
```

**Connect a forge.** `pi-dispatch setup github --webhook-url '<receiver URL>'` creates a GitHub App in one browser click, or `--no-webhook`
if the host has no public address, and `pi-dispatch service install --receiver` keeps the receiver running. GitLab, Forgejo and Azure DevOps
have a [setup page each](README.md#forges).

**Before it runs unattended:**

- Set a spend limit at your provider, and caps here ([costs](costs.md)).
- Protect the default branch of every repository it may touch: the worker refuses a GitHub repository without it.
- On a shared server, prefer `PI_BACKENDS=podman`: access to the Docker socket is equivalent to root ([Podman](podman.md)).
- List the hosts jobs may reach, since everything else is denied ([egress](egress.md)).
- Use the GitHub App rather than the default `gh` source, which forwards your whole login ([GitHub](github.md)).
- Take the [backup](backup.md) seriously, and read [`SECURITY.md`](../SECURITY.md).

**Add a second machine.** Point it at the same Valkey and give every worker a name with `PI_WORKER_NAME`. Each host keeps its own logs, jobs and
sandbox folders ([several machines](multi-host.md)). Run one worker per container daemon.

**Keep it working.** `pi-dispatch service restart --drain` restarts after this host's running jobs finish, and `/settings/updates` in the console shows
what is newer ([service](service.md)).

## What `pi-dispatch doctor` checks

One line for each check, with what to do about each warning. Run it whenever something looks wrong:

<picture>
  <source media="(prefers-color-scheme: light)" srcset="images/cli-doctor-light.svg?v=2026-12-01">
  <img src="images/cli-doctor.svg?v=2026-12-01" alt="pi-dispatch doctor before the worker first starts: one line per check, four warnings with their fixes, among them that no worker on this host reports yet, and the verdict that the configuration is checked, with how to start the worker as a service">
</picture>
