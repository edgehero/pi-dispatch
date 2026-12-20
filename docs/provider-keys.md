# Provider API keys

Open **Configuration → Connections → Provider API keys** to manage keys between first-run sessions. The
setup page links to the same controls, including after all eight setup steps are ready.

Each row names a provider and its canonical environment slot, with configured, missing, managed, shadowed
or unknown source facts. A configured key has not been validated by this page. The inventory includes the
deployment default, providers in validated trigger/model/fallback/role routes, explicit managed bindings and
known slots that are configured but currently unused. Providers sharing one slot appear together.

A row follows the order in which pi reads a provider's variables. One that pi reads before the slot outranks a key
saved there, such as Anthropic's `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_OAUTH_TOKEN` before `ANTHROPIC_API_KEY`, so the
row reads **Other credential takes precedence**; so does the slot's own variable when it is set in the environment the
console runs in, since that wins over the `.env`. One that pi reads after the slot is a fallback, read only while the
slot is unset. Since pi 1.6.0 each Qwen Token Plan provider reads its own variable first and then the region variable
both plans used to share:

| Provider | Slot | Fallback |
|---|---|---|
| `qwen-token-plan` | `QWEN_TOKEN_PLAN_TEAM_API_KEY` | `QWEN_TOKEN_PLAN_API_KEY` |
| `qwen-token-plan-individual` | `QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY` | `QWEN_TOKEN_PLAN_API_KEY` |
| `qwen-token-plan-cn` | `QWEN_TOKEN_PLAN_TEAM_CN_API_KEY` | `QWEN_TOKEN_PLAN_CN_API_KEY` |
| `qwen-token-plan-individual-cn` | `QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY` | `QWEN_TOKEN_PLAN_CN_API_KEY` |

With only the fallback set, the row reads **Shared key set** and names both variables: its jobs run on the shared
one. **Add key** saves the provider's own variable, which pi prefers from then on, and leaves the shared one in place
for the other plan that reads it. With the provider's own variable set, the shared one does not change the row.
The preview of that Add says both: the provider's future jobs use its own variable instead of the shared one, and the
shared one stays for the other plan, which it names.

A row's status is this host's sources alone. A trigger may bring its own key instead: its `run.secrets` binds the
provider's API-key variable, and every call its jobs make to that provider, for its own model, a watch rule's
`decide` model or an auxiliary model, then spends that key and never reads the host's
([the provider key as a run secret](secrets.md#the-provider-key-as-a-run-secret)). The row names those triggers (a
cron trigger by its id, any other by its row, with "for its decide model" or "for its auxiliary model" where that is
the only model on the provider) and the variable name, never a value. Where this host refuses those jobs
(a managed subscription row, or this host's `PI_FORWARD_ENV` naming the variable) the row says so; another host decides
that for itself, which the card says once. Saving a key in the slot does not change what they spend.

Choose another reviewed provider in the **Provider** selector. Saving its credential does not change the default
provider, model, roles, routing, budgets or egress. Authentication that requires cloud credentials or a
subscription login cannot be enabled through this generic key field.

## Provider coverage

The selector and canonical key names are derived from the exact installed pi release. Tests compare every
built-in provider, credential-variable order and the pinned source hash; a pi upgrade must pass those checks
and a separate authentication/help review. Add, credential forwarding and Replace are tested for every
eligible built-in provider, including aliases sharing a slot. These are offline tests of credential handling,
not proof of a successful provider request or every authentication mode offered by pi.

Provider support depends on authentication and required configuration as well as its name. Some routes need
additional explicitly forwarded settings: Cloudflare, for example, needs its account ID and AI Gateway also
needs its gateway ID. Saving the API key alone does not supply them. The generic browser editor deliberately
withholds special authentication routes even where a host-configured credential is supported by the worker.
Managed connections have their own policy and host login requirements. For the [Google AI Ultra plan](subscription-auth.md#google-ai-ultra-plan),
bind `google-ai-ultra` to a connection and sign in under **Subscription authentication**. A Gemini API key works with
provider `google`, not `google-ai-ultra`.

The worker currently has no main-provider credential route for Amazon Bedrock or legacy `openai-codex`.
Vertex's host API-key route is distinct from its application-default-credentials route; ADC-only authentication
is not supported by the worker's credential gate. Keyed custom main providers are also refused. A custom main provider
can use the explicitly declared [keyless endpoint contract](global-pi-overlay.md); registering a provider only
inside an extension does not make it visible to the pre-spend model checks. These limits are not removed by
appearing in pi's catalogue, and this key editor does not expand job credential permissions.

## Find or create a key at the provider

These links open the provider's own account pages. Sign-in may be required. pi-dispatch does not create keys
through a provider API and never retrieves a saved secret. Some providers display a new secret only once;
if it is lost, create a replacement at the provider.

- **Anthropic / Claude API:** open [Claude Console API keys](https://platform.claude.com/settings/keys),
  select the intended workspace/account and create a key. Follow the [official key guide](https://platform.claude.com/docs/en/get-api-key).
- **OpenAI API:** open [OpenAI Platform API keys](https://platform.openai.com/api-keys), select the intended
  project and create a key. The [official quickstart](https://developers.openai.com/api/docs/quickstart)
  describes API-key authentication. A ChatGPT subscription is a separate route, described below.
- **Google Gemini API:** open [Google AI Studio API keys](https://aistudio.google.com/apikey), choose the
  project and create a Gemini API key using the [current official instructions](https://ai.google.dev/gemini-api/docs/api-key).
  Vertex authentication is a different host credential flow.
- **OpenRouter:** open [workspace keys](https://openrouter.ai/workspaces/default/keys), create a named key
  and choose its credit limit. See [official API authentication](https://openrouter.ai/docs/api_reference/authentication).
- **DeepSeek:** open [DeepSeek API keys](https://platform.deepseek.com/api_keys) and create a key for the
  deployment. The [official first-call guide](https://api-docs.deepseek.com/) links to its key page.

Links were reviewed on 2026-11-01. The five direct key pages are official destinations; authenticated content
is not proof a particular account can create a key. Other provider choices link to this setup guide rather
than an invented dashboard URL. Consult that provider's own documentation for its account and key workflow.

## Add and replace

**Add** only fills an absent or decoded-empty canonical slot. A nonempty whitespace assignment requires Replace
too. **Replace** is a separate destructive confirmation for an existing key. Its preview names the provider,
exact slot and every shared-slot alias. A replacement affects
all consumers of that slot; it does not change a managed subscription binding or another provider's distinct slot.
The old secret is not shown or retained for Undo. If the slot, file, provider source or sign-in changes after
preview, confirm refuses and requires a fresh preview.

The field is write-only, at most 4 KiB. Preview clears it. Cancel, expiry, provider selection changes and
session end discard the pending input; enter it again after a refusal. No saved key, prefix or fingerprint
appears in the list, help, audit, logs or live panels. At most one private key preview per sign-in is pending
across Add and Replace, for no more than 60 seconds.

A managed binding continues to own its provider even when disconnected. An inherited environment credential
or higher-priority bearer/OAuth source may also make an environment-file key ineffective. Those cases show
host recovery instead of silently replacing a different source. A fallback pi reads after the slot never does: Add
goes ahead beside it and writes the slot's line alone. Where a host pi API-key login is the fallback,
the preview explicitly explains that a deployment key will take precedence; it never edits `auth.json`.

Saving a key does not reload a running worker or validate the key through paid inference. Restarting uses a
separate preview and confirmation, can interrupt in-flight or newly admitted work and cannot undo spending.
Already running jobs keep credentials they received. This host operation does not propagate a key to other
workers. After every affected consumer has reloaded and the new credential is verified, revoke the old key at
the provider. pi-dispatch does not revoke upstream keys for you.

## A key on another host

The card's **Keys of** line picks the host, as the Deployment environment card's does. On this console's own host the
editor above is the one that writes. On another host the card shows a form of its own: the provider (its canonical
slot, the default provider first), **Add a value** or **Replace the value**, the key itself in a password field, and
when its worker restarts. That host's own worker writes the key into its `.env`: the console never writes another
host's file.

The key never travels as it was typed. When you confirm, the console seals it to that host's own key (an X25519 key
the host made in its deployment folder, `host-seal.key`, whose public half its registry row publishes), bound to that
one request, so Valkey only ever holds the sealed form, and the request is removed once the host answers. The preview
names the host's key id; the worker logs its own at every start (`host_seal_key`), so you can hold one to the other on
the host. A host whose key changed since this console first saw it says so on its own line, behind a danger confirm.
The rows above are still this console's host's: whether the slot is set on the other host is read by its worker when
you preview, and its plan refuses Add on a set slot and Replace on an empty one. Which credential that host's jobs
spend (a subscription it binds, a variable pi reads first) is its own to say: its doctor does. The same limits hold:
at most 4 KiB, one private key preview per sign-in across both forms, for no more than 60 seconds, and nothing of the
key in the page, the audit, the logs or the flash. A host from before sealed values, or one that refused its key file,
publishes no key, and the form says so in its place.

## Subscription and special authentication

For host-owned OpenAI ChatGPT, Google AI Ultra and reviewed Claude community connections, use
[Subscription authentication](subscription-auth.md). A browser API-key form is not an OAuth-token input.
OpenAI API keys and Sign in with ChatGPT are separate authentication and billing choices.

Copilot's runtime credential variable does not mean a general GitHub personal access token is suitable.
The coverage limits above apply to Amazon Bedrock, Google Vertex, legacy `openai-codex`, `google-ai-ultra` and custom
providers.
A canonical variable name is not proof a provider offers manual dashboard key creation.
