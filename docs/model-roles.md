# Model roles

A role says which one model does a kind of work. For a mix that each run draws from, see [shared model pools](model-pools.md).

A model role is a reviewed name such as `planner`, `editor` or `explorer`. Triggers select the name;
the operator maps it to a physical model in `triggers.json`:

```json
{
  "modelRoles": {
    "default": {
      "planner": "anthropic/claude-opus-5-5",
      "editor": "anthropic/claude-sonnet-5-5",
      "explorer": "anthropic/claude-haiku-5-5"
    },
    "shop": {
      "editor": "openai/gpt-6.1"
    }
  },
  "triggers": []
}
```

Replace the example model references with models present in your pinned catalog or operator overlay.
A trigger's `run.model: "role:editor"` resolves at pickup. The worker reads the map again on the next
delivery, so changing the map changes every new job of that role without editing the triggers. A
project's entries override default entries by role; unmentioned default roles remain available.
An explicit `run.provider` must agree with the mapped provider. Prefer leaving it absent for a role
that may move between providers. The main provider uses the normal credential resolution. A child
using another provider still needs that provider's credential explicitly made available through the
deployment's existing forwarding or secret configuration; a role map does not grant extra credentials.

Role names start with a lowercase letter and contain at most 32 lowercase letters, digits, underscores
or dashes. `inherit`, `constructor` and `prototype` are reserved. There are at most 128 map rows,
16 roles per row, at most 32 merged aliases and 16 models in a job's expanded allowed list. A reference is `provider/model`, with
each half following the normal model/provider identifier limits. Unknown role-object fields and
ambiguous case duplicates refuse. No model-callable tool can write this policy. Unrelated console
trigger edits preserve it.

The worker adds mapped models and role fallbacks to the job's reviewed allowed ceiling. An existing
allowed list still has to authorize a literal main model; declaring unrelated roles does not add an
otherwise unlisted main model. Unknown models, unknown roles, provider conflicts and list overflow
refuse before token minting, cloning and spend reservation. A broken save retains the last validated
map and logs `model_roles_last_good`; a malformed first read refuses, and a transient read failure
without a validated map retries.

## Reviewed fallback models

A role can declare ordered fallback candidates:

```json
{
  "modelRoles": {
    "default": {
      "editor": {
        "model": "provider/primary",
        "fallbackModels": ["provider/secondary"]
      }
    }
  },
  "triggers": []
}
```

Declare fallbacks on the role or the trigger, never both. The existing failover checks select one
physical model before paid work. Its executable allowed list is a singleton, including child calls.
A subagent role mapped to another model is refused locally before its child starts. The role map
cannot widen that selected singleton. A recovery keeps its checkpoint's physical main model and
revalidates current policy; removing the role or excluding that model can refuse recovery.
A chained job resolves its inherited authored `role:` reference against the map at its own pickup.

## Candidates: what each host has

A role can list the models that could fill it, in the order you prefer them, and each host takes the first one it has:

```json
{
  "version": 17,
  "modelRoles": {
    "default": {
      "strong": { "candidates": ["anthropic/claude-sonnet-4-5", "openrouter/anthropic/claude-sonnet-4.5", "openai/gpt-5.1"] },
      "cheap": { "candidates": ["anthropic/claude-haiku-4-5", "ollama/qwen3:8b", "openai/gpt-5.4-mini"] }
    }
  },
  "triggers": []
}
```

A trigger still says `"model": "role:strong"`, so changing what fills a role later never touches a trigger. At each
pickup the worker asks, for each candidate in order, whether this host has it:

- **A subscription.** The provider is bound to a ChatGPT or Claude sign-in on this host ([subscription
  sign-in](subscription-auth.md)). Such a candidate counts as had whatever its quota or sign-in says. When the
  subscription has run out, the job waits for it, or is refused with the sign-in's own reason; it never moves on to
  a paid candidate. The one exception is a model the sign-in never offers: a ChatGPT sign-in reaches only the models
  of its Codex catalog ([which ones](subscription-auth.md#which-models-a-chatgpt-sign-in-reaches)), so a candidate it
  does not offer is not had (`auth-model-not-offered`) and the role goes on to its next candidate.
- **A key**, a keyless local server, or a pi login: the provider's credential on this host, a model the catalog or
  your overlay knows, and one it can price.
- Anything else is not had, and the role goes on to its next candidate.

The job's own role takes its first candidate this host has; none is `model-role-unheld`, refused before anything is
spent. Every other role then takes its first candidate of the same kind of billing as the job's: a subscription job's
roles stay on subscriptions, a key job's on keys, and a free local model (a declared keyless endpoint that costs
nothing) can sit beside either. A role with no candidate of that kind is left out of that job, so a subagent asking for
it is told the role is unknown and the job goes on. One job is therefore never billed to a subscription and a key at
once. Only the chosen models join the job's allowed list. The worker logs each choice as `model_roles_chosen`, and the
run record keeps it as `roleChoice`: the job's own model and its billing, each role's model and the roles left out,
shown on the run page's Model roles row, so two hosts' runs of one trigger say why their costs differ.

A role's candidate that is limited gives way to the next one this host has of exactly the same billing: a subscription
whose window is confirmed used up to another subscription, a key that is cooling down or past its dollar window to
another key, a free local model to another free one. So when one model of a role is at its limit, the role's other
models of that kind pick up its work until it resets. When none of that kind is free, the role keeps its first
candidate and the job waits on it as before; nothing ever moves to a paid candidate because a subscription ran out. A
resumed session, a reply to a parked question, an approval and a recovery keep the model they ran on. The worker logs
each move as `model_roles_moved`.

A role lists at most 8 candidates, never another role and never the same model twice. Candidates take the place of a
role's `model` and `fallbackModels`, and a trigger whose role lists candidates cannot also declare `fallbackModels`. A
file with candidates needs version 17.

## Repository agents

With a role map, the worker stages the repository's `.pi/agents/*.md` from the prepared base commit.
These are committed blob contents, never agent-written worktree files or symlink targets. Agent
frontmatter contains a bounded `name`, `description`, optional `tools` and optional `model`:

```markdown
---
name: scout
description: Locate relevant code and tests
tools: [read, grep, find, ls]
model: explorer
---
Find the files relevant to the requested task and explain what they do.
```

A bare role or `role:explorer` resolves through the job's immutable map. `inherit`, or omitting
`model`, uses the parent's current model and thinking level. A literal `provider/model` must be on
the executable allowed list. Explicit role or literal model selection does not inherit thinking.
Malformed definitions refuse before budget reservation. The image must declare `modelRoles` support;
older images are refused before token minting and cloning. The first-party tool is enabled only when
the worker stages role inputs, preserving the existing tool set for deployments without mappings.

The `subagent` tool accepts one of these forms:

```json
{"agent":"scout","task":"Find the worker model gates"}
```

```json
{"tasks":[{"agent":"scout","task":"Find tests"},{"agent":"scout","task":"Find specs"}]}
```

```json
{"chain":[{"agent":"scout","task":"Find code"},{"agent":"scout","task":"Check this result: {previous}"}]}
```

Parallel batches allow at most four tasks; chains allow at most sixteen. The complete batch's agent
names and models are checked before any child starts. A chain stops on a failed result. Children use
the existing parent model policy, token accounting and dollar guards, and they lose the tools the trigger's
`run.excludeTools` and `run.excludeExtensionTools` remove, whatever the agent's own `tools` say, so an agent that lists only `bash`, on a trigger
that removes it, runs with no tools ([exclude-tools.md](exclude-tools.md)). Because of this, a job with `run.excludeTools` whose scope has a
role map needs an image that declares `loadExclusions`, even if it never starts a child ([what a fleet needs](upgrading.md#what-a-fleet-needs-before-a-trigger-leaves-something-out)). This does not enable pi's
experimental virtual-model routing or add the inline subagent tool recursively to child sessions.

An unknown agent, unknown role or off-list model returns a named tool error before child startup;
the parent can continue. Raw names remain in tool output and the transcript. Authenticated history
holds the physical model, validated role identity and up to eight refusal rows containing only an
agent-name SHA-256 hash and fixed reason. Run details show the role and refusal count.

Use [model proposals](model-proposals.md) and a capped canary to evaluate a candidate before editing
the reviewed role map. Proposals never adopt a model or change endpoints automatically.

The complete JSON-encoded agent snapshot is bounded at 16 MiB before reserves, including the expansion caused by escaped prompt characters.

Project scope keys use the same lowercase, 1 to 32 character letter/digit/dash identifiers as projects.json. Scope lookup uses own keys, so a project named `constructor` remains an ordinary project identifier.

## On a subscription

On a [subscription connection](subscription-auth.md), a role child whose model is on the subscription runs inside the
runner, in the same process as the job's own agent and on the subscription the runner admitted. Before this, it was a
separate pi process, whose first call was refused and stopped the whole job as `model-not-allowed`. Inside the runner the child's calls pass the same checks as the job's own,
the model list, the cost cap and the subscription allowance among them, and they count in the job's tokens and cost.

Such a child has pi's built-in tools (by default `read`, `bash`, `edit` and `write`), only those the agent's `tools`
name when it names any, and never one the trigger's `run.excludeTools` or `run.excludeExtensionTools` remove, as any role
child. It is told the job's guardrails and instructions and the agent's prompt, and it can use the job's skills from the
repository, the trigger and the operator's overlay. A role child of an API-key job, a pi process, is told the agent's
prompt but not the job's guardrails or the operator's overlay instructions, and it reads what pi itself finds. It has no extension tools: no staged package, overlay extension,
repository extension or MCP server is loaded for it, and it has no `subagent` tool of its own. A role child of an
API-key job is a pi process and loads the extensions it finds; this one loads none, because loading the job's extensions
again would register the subscription's provider a second time, which the runner refuses for the whole job. A child
whose last answer ended in an error, or that was stopped, returns a failed result, and a chain stops there; one whose
provider failed says only that it failed.

A role child on an API-key provider is a pi process as before. A subscription child the runner cannot run inside itself
(the subscription was not admitted, or the runtime has no such model) returns a named tool error before it starts,
`subscription-child-unsupported`, and the parent can continue. A separate pi process that a staged package's own tool
starts uses the subscription through an admission of its own, with the extensions it loads
([subscription authentication](subscription-auth.md#supported-jobs-and-visibility)); the job's own `subagent` tool
still runs its child inside the runner.

An image from before this release starts every role child as a pi process, so a newer worker refuses a subscription job
with a role map on it before it spends (`job-image-subscription-roles-unsupported`). See
[upgrading](upgrading.md#mixed-versions-what-is-safe).

## Editing in the console

Open **Spend → Models** to inspect the role map by default and project scope. The page links each consuming
trigger by its displayed row number and flow. Repository-agent declarations are not readable here, so their
role use is not counted. Existing scopes without a current project remain visible.

An operator opens Change, chooses a physical model and ordered fallbacks, then reviews the `modelRoles` diff
and confirms. Nothing runs now; the next delivery reads the new map, while recovery keeps its checkpoint's
physical model. The preview checks the pinned catalog and overlay, effective provider/fallback conflicts and
the combined sixteen-model ceiling, including literal-model triggers. Removing an override may reveal the
default mapping. Removing a role that would leave a trigger unresolved refuses.

The preview also asks the worker's own role step about every job already in line, of any trigger, a schedule,
the CLI or the console, under the map as it stands and as proposed, and names each job the edit makes the worker
refuse at pickup, by the reason the worker records: `model-role-unknown` (a role undeclared in its scope),
`model-role-provider-conflict` (a provider that conflicts with its role model) or `model-roles-invalid`
(fallbacks on both its role and its trigger, or more than 16 models). It names five and counts the rest. A job
the map refuses already is not named, nor one the worker refuses on its own model fields first (an auxiliary model
grant with no job cap, a random pool beside a fixed model), and a watch job or an answer draft reads no map. Where the jobs in line
cannot all be judged (their read failed, was cut or took too long, more than 200 wait, or one is a question
grouping job, whose model only its own runtime knows), it says so and names only the jobs it judged. Confirm
still writes the edit; the named jobs are refused when a worker picks them up.

A role's model also joins every job's allowed-model list in its scope, so the preview then asks the worker's own
model checks after the role step, on the job the step resolved, and names a job they refuse under the edited map
but not under the current one: `model-not-allowed` (a model its allowed-model list does not name), for example a
job that names no model and runs on a deployment default `PI_ALLOWED_MODELS` does not list, where the removed or
remapped role was all that listed it; `model-not-allowed` (a listed model whose server-side fallbacks its list
does not name); or `model-unknown` (a malformed allowed-model list), where removing the last role leaves a job's
own list read as it is. The worker picks the model of a random pool's job, a fallback job or a recovery between the
role step and these checks, by cooldowns, spend windows, prices and the previous attempt, which the preview does not
read. Where the edited map leaves such a job's model, fallbacks and allowed-model list as they are, it is not
refused; where it moves any of them, the preview counts the job as not judged and says the jobs in line could not
all be read. A job the edit takes off a fallback list, so that the checks read its one model, is judged like any
other.

Two later pickup checks read a worker host's own facts, which each host publishes in its registry row: whether its
job image declares what a job needs, and which providers it holds a key for. A scope's first role gives every job
in it the map's aliases, which an image built before model roles refuses (`job-image-model-roles-unsupported`, and
`job-image-load-exclusions-unsupported` for a job with `run.excludeTools` on an image without load exclusions), and a
role moved to another provider is refused on a host with no key for it (`provider-unconfigured`). The preview asks
what the edit adds of every live host that may take the job (the host whose own queue it waits in, or every host for
the shared queue) and names the job with the hosts that would refuse it: *gh-4f21 as provider-unconfigured (on
mini2 and mini3)*. A job whose run secrets declare the new provider's key brings its own, so no host's is asked. A host whose
row predates these facts, a job on an image of its own or on another venue than the host's default, and a registry
that could not be read leave such a job not judged, and the preview says the jobs in line could not all be read,
naming these reasons too. So does a host whose image predates subscription authentication, where the edit moves a
job onto a provider a subscription could bind, since no row says which providers a host binds.

A stale input file, changed comparison or reused confirmation refuses and asks for a fresh preview. Undo
previews restoration of the previous entry and refuses if intervening edits made it stale. Other trigger
content and document policy are preserved. Viewers, agents and read-only consoles can inspect the page but
cannot edit or adopt. The `dispatch_models` tool reads machine facts; no tool writes the map.
