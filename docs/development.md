# Working on pi-dispatch

To work on pi-dispatch itself, or to build a custom job image:

```bash
git clone https://github.com/edgehero/pi-dispatch && cd pi-dispatch
npm ci
node admin/build.mjs                                # the panel and console bundle, gitignored
valkey-server --port 6379 --save '' --daemonize yes
VALKEY_TEST_URL=redis://127.0.0.1:6379 PI_DISPATCH_REQUIRE_LOADER_TESTS=1 PI_DISPATCH_REQUIRE_WORKER_TESTS=1 \
  PI_DISPATCH_REQUIRE_RECEIVER_TESTS=1 npm test
```

Run the tests with an empty `HOME` outside the temp folder and a short `TMPDIR`: some load the real `~/.pi` setup, and unix sockets have a path limit.
They use `node:test` with hand written, injected fakes, and no network or Docker. A job image comes from `docker build -f image/Dockerfile -t pi-job:latest .`.
Jobs start with `--pull=never`, so build or pull every image first ([job image](job-image.md)).

| Path | What it is |
|---|---|
| `worker/` | the queue consumer, the CLI (`pi-dispatch`), the forge hosts, doctor, the service installer |
| `receiver/` | the always on trigger edge (`pi-dispatch-receiver`): webhook routes and the poller |
| `admin/` | the `/dispatch` panel and the web console (`pi-dispatch-console`) |
| `gateway/` | the optional browser terminal for a sandbox |
| `image/` | the job image, and the runner inside it |
| `deploy/` | service units, wrappers and the compose file |
| `specs/` | constitution, requirements, design and interfaces: the source of truth |
| `docs/` | the operator's reference, one file per feature or forge |
| `design/` | the console's design system: `system/` the cards and tokens, `tools/` the generators that build them |
| `launch/` | the recipes that render every image here |

**What a change needs.** The specs change in the same pull request as the code, with a revision row. A pull request that breaks a `CONST-*` entry is
asked to justify changing the rule first, not the code. pi and its packages stay on exact pins. The harness never calls a merge or approval API, and CI greps
for those calls. A reviewed trigger can explicitly permit its job's agent to land its own change through the forge's checks and approvals.
Sign off your commits with `git commit -s`: this project uses the [DCO](https://developercertificate.org/), not a CLA.

**The look.** A change to the console lands in `design/` first and is pasted into the console by hash. `python3 design/tools/build.py` rebuilds and checks
the cards, and `node launch/render-images.mjs --console --only <golden>` draws any state of any page, so you can look at it. [`AGENTS.md`](../AGENTS.md) is the
short version of what matters here.
