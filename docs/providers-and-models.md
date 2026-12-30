# Providers and models

**pi-dispatch itself needs no AI key.** The queue, the caps, the containers, the console and the panel run no model. The key
is for pi, inside each job. pi-dispatch works with most providers pi supports. Pick the default in `.env`:

```bash
PI_PROVIDER=anthropic
# an exact model version keeps cost predictable
PI_MODEL=claude-sonnet-5-5
ANTHROPIC_API_KEY=...
```

Override them for one job with `--provider` and `--model`. The worker asks pi which variable your provider reads, and
`doctor` checks that it is set. If you are logged into pi with an API key, leave it blank: the worker reads it from
`~/.pi/agent/auth.json`. Providers without a single key variable (an AWS profile for Bedrock, for example) are refused before anything is
spent. A trigger's `run.models`, or `PI_ALLOWED_MODELS`, names the models a job may call, and the job is stopped before it calls another.

## Subscriptions

A subscription you already pay for works through an explicit connection in `PI_AUTH_CONNECTIONS_FILE`, one per provider:

- **OpenAI** through Sign in with ChatGPT (`openai-chatgpt`), on the direct Responses route.
- **Claude** through a community bridge you select and stage: `pi-anthropic-oauth@0.3.6` or `@gotgenes/pi-anthropic-auth@3.4.3`, each pinned and
  checked against its published source. These are community extensions with tested compatibility, not vendor endorsed. Anthropic's
  [terms](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) separate native applications from third party
  integrations, so read them first. Whether they permit your deployment is not something this project can tell you.
- **Google AI Ultra** through pi's own plan sign in (`google-ai-ultra`), on the plan's Gemini models. The connection names its Google
  client and accepts Google's Unpaid Services terms, under which Google may log and review prompts and responses, and someone signs in again
  every week. **Settings > Connections** shows which client you chose, the terms and when to sign in again. Its jobs need a job
  image that declares `googleAiUltraAuth`. pi prices the plan at $0, so a trigger's
  `run.maxSubscriptionUsd` and a resident's day hold count each plan call at the Gemini API list price of the same model.

```bash
pi-dispatch auth login chatgpt-main    # on the owning host: the browser sign in, and the worker keeps the renewal
pi-dispatch auth status
pi-dispatch auth usage chatgpt-main
```

The owning host keeps the refresh credentials, and a job gets only a short lived access credential. A binding owns its provider: when it is
disconnected or exhausted it never silently spends an API key, picks another account or changes the billing route. A known exhausted window holds
jobs until its reset, and the Models page shows each window. Subscription jobs need a finite `models` list and do not run on OpenShell
([`subscription-auth.md`](subscription-auth.md)).

## Roles and fallback models

A **role** is a name a trigger selects (`planner`, `editor`), which you map to a model per project in `triggers.json`, so moving a project to another
model is one reviewed edit ([`model-roles.md`](model-roles.md)). A **shared pool** is a mix of models under a name:
each run draws one of them by weight, and one edit reaches every trigger that names it ([`model-pools.md`](model-pools.md)).

```json
{ "run": { "kind": "github", "flow": "fix", "provider": "anthropic", "model": "claude-sonnet-5-5",
           "models": ["anthropic/claude-sonnet-5-5", "openai/gpt-4o"],
           "fallbackModels": ["openai/gpt-4o"] } }
```

On a trigger's page in the console, a person can change its `model`, `models` and `fallbackModels` with one preview and one Confirm. No `dispatch_*` tool
can set the list or the fallbacks ([what a trigger's jobs get](console.md#what-a-triggers-jobs-get)).

**Fallbacks** are tried in order on the job's next attempt when a provider is rate limited, out of quota or overloaded. Each is chosen at pickup,
before a credential is minted, a repository cloned or budget reserved, and must pass the same checks as the primary: on `run.models`, in the pinned
catalog with a cost bound and a credential, allowed by egress, with endpoint room. A failed model cools down for a while. An attempt may call only
its selected model, so a flow that means to use several keeps its own setup ([`model-failover.md`](model-failover.md)).

**Proposals and canaries.** Doctor suggests a change, `pi-dispatch canary` replays up to three retained jobs on the candidate in disposable workspaces
under one cap, and the Models page shows the comparison. A person adopts it, and no model can ([`model-proposals.md`](model-proposals.md),
[`canary.md`](canary.md)).
