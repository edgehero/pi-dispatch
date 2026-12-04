# The fleet chat

The fleet chat is one chat in the console where an operator talks to pi-dispatch itself: "why did gh-4f21 park?",
"pause triage until Monday", "what did the residents spend today?". Behind it runs one [resident](residents.md), the
fleet chat, which reads what an operator reads and makes the changes the console makes, through the same previews,
confirms and audit rows.

It is being built in parts (#1191). This page grows with each. What is in place now is the part that runs in the job
image; the resident entry that starts it, the console's side and the chat itself follow.

## How it is built

- **An AI library with pi under it.** The fleet chat's resident runs an AI SDK `HarnessAgent` with the pi harness,
  the same pi as every job. pi runs inside the resident's own runner, so every model call goes through the runner's
  meter: it is counted and priced against the resident's day hold, and a cap or a model its entry does not list stops it
  before the provider is asked.
- **What it may use.** The tools the console offers it, and pi's reads (`read`, `grep`, `glob`, `ls`) of the docs and
  skills it was given. Never a write, an edit or a shell: its files are an emulated shell over an in-memory folder,
  with no network and no file of the host.
- **What it never holds.** No console token, no forge token and no key a job uses. Its worker holds its console token
  and makes every console call for it, so what each tool may do is decided by the console's own marks.
- **How it talks to its worker.** Over its container's own stdin and stderr, the way a job's steering and live
  transcript travel on a venue that copies files, every message signed with a key no tool can read. No socket is
  mounted and no network path is added: the egress proxy still admits only its model's hosts.
- **Its conversations** are kept in the resident's own folder (`/state/fleet-chat`), so a conversation goes on after
  midnight's new segment and after a restart.

## Declaring it

The fleet chat is one entry of the [residents](residents.md) block with `console: true`. It runs on the console's own
host (its worker makes its console token in the console's tokens file, and talks to the console's own address), with
the job image itself as its image, since its command is built in:

```json
"residents": {
  "fleet-chat": {
    "purpose": "Answers questions about the fleet in the console",
    "image": "ghcr.io/edgehero/pi-job@sha256:<digest of the job image on this host>",
    "command": "/fleet-chat",
    "folder": "/srv/fleet-chat",
    "worker": "<the console host's worker name>",
    "venue": "local",
    "models": ["anthropic/claude-sonnet-5-5"],
    "secrets": { "ANTHROPIC_API_KEY": "op://vault/anthropic/key" },
    "dayHoldUsd": "3",
    "egress": ["api.anthropic.com"],
    "console": true
  }
}
```

- `console: true` needs its `models` and `dayHoldUsd`, takes `/fleet-chat` as its command, and keeps no `exchange` and
  no `pages`. A triggers file holds one such entry, and needs version 16 ([triggers](triggers.md)).
- Its worker refuses to start it where the console's address (`PI_CONSOLE_LISTEN`) is not a loopback address or a unix
  socket, or the console's tokens file is not on that host (`console-not-local`), and on a job image without
  `fleetChat` (`image-capability`).
- Once its container runs, its worker makes a console token for it (role `fleet-chat`, name `fleet-chat`), keeps it in
  the worker's own memory and withdraws it before every stop. A console that does not know the role yet signs nobody in
  with it.
- Its messages travel through Valkey (`chat:in`, `chat:out:<turn>`, `chat:turn:<turn>`), and its container's stderr
  carries its answers beside its own output: the segment log keeps its output and never a word of a conversation.

## The job image

The fleet chat needs a job image that declares the capability `fleetChat` ([job image](job-image.md)). The image's
conformance script proves it offline: one turn of the real harness on a stand-in for a provider, its tool asked and
answered over the signed channel, every model call metered, and no write, edit or shell tool offered.
