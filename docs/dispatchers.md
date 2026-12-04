# Dispatchers

A dispatcher reads the events your watch rules admit, decides each one with a decision model, and writes down what it
would have done. This first build runs in **shadow mode**: it starts no job, files no issue and proposes nothing. Its
journal shows how often it would act, and on what, before you let it act. Starting jobs and proposing rules come later.

A watch rule stays the right tool for one source and one investigation ([watch](watch.md),
[watch decisions](watch-decisions.md)). A dispatcher sits beside your watch rules: the rule decides what is an event
(its match, threshold, window, cooldown and caps), and the dispatcher decides what such an event calls for.

## Declaring one

Dispatchers live in `triggers.json`, beside `watchSources`, and you write them by hand. No console form or tool writes
them, and every writer keeps the block as you wrote it.

```json
{
  "watchSources": { "prod-logs": { "verify": "hmac-sha256", "secretEnv": "WATCH_PROD_SECRET" } },
  "triggers": [
    { "on": { "type": "watch", "id": "checkout-errors", "source": "prod-logs", "fingerprint": ["service"],
              "minCount": 5, "window": "10m", "cooldown": "6h", "maxPerDay": 4 },
      "run": { "kind": "local", "mode": "issue", "issue": { "kind": "github", "repo": "acme/web" } } }
  ],
  "dispatchers": {
    "infra-dispatch": {
      "purpose": "Decide each admitted checkout event; journal only.",
      "mode": "shadow",
      "inputs": [{ "watchRule": "checkout-errors" }],
      "decide": {
        "model": "openrouter/typesafe/jev-1.13",
        "maxCostUsd": "0.001",
        "questions": { "act": { "type": "choice", "criteria": {
          "investigate": "A new failure that a person should look at.",
          "ignore": "Known noise that needs nothing." } } },
        "act": { "investigate": 0.7, "ignore": 0.9 },
        "fields": ["service"]
      },
      "would": { "investigate": "start triage-incident, read-only" },
      "limits": { "decisionsPerDay": 200, "maxUsdPerDay": "0.50" }
    }
  }
}
```

- **The id** (`infra-dispatch`) is lowercase letters, digits and dashes. It keys the dispatcher's journal and day
  counts, so keep it when you edit anything else.
- **`mode`** must be `"shadow"`. Any other value refuses the file rather than loading as shadow.
- **`inputs`** names 1 to 8 watch rules of the same file by their `on.id`. Other inputs (forge events, deploys,
  CloudWatch) are not built yet. A write that would remove a watch rule a dispatcher names is refused.
- **`decide`** has a watch rule's `decide` shape, with three differences: the `act` options are your own names, at least
  one of them needs a threshold (above 0.5, at most 1), and there is no `otherwise`. The model is admitted as a watch
  rule's is: a decision model pi lists, with an input price, no output price, on an api the runner's cost bound prices.
  Radius's `pi-decision` models are refused, since their cost comes from Radius's server. `fields` are the event's
  scalar fields the model may see; it never sees samples or message text.
- **`would`** says, per option, what you would have it do. It is shown in the journal and buys nothing.
- **`limits`** are the dispatcher's own, per UTC day: how many decisions, and how many dollars. The dollar limit must
  cover at least one decision's cap. Your deployment's job and dollar windows apply as well.

A misspelt block name (`dispatcher`, `Dispatchers`) refuses the file, since an ignored block would decide nothing while
it looks configured. `pi-dispatch doctor` shows one line per dispatcher: its rules, its model, its cap and its limits.

## What happens to an event

1. A watch rule admits an event. Each dispatcher naming the rule writes it to its journal once, as **admitted**, and
   queues one decision job. The rule's own investigation or issue goes ahead as before; nothing a dispatcher does can
   stop it.
2. A worker picks the decision up. It reads `triggers.json` again: a dispatcher removed, no longer naming the rule or
   paused decides nothing. Just before its container, past every check that could make the job wait, it holds one
   decision and its cap against the day's limits. At the limit the event is **capped** and nothing is called. If the
   job then stops before its container starts, the hold is given back whole.
3. A fresh container makes one classify call through the watch decision path: an empty read-only workspace, no repository,
   no tools, only the decision model's key, at most the cap.
4. The worker reads the answer and writes the event's result:
   - **answered**: the provider gave a response id, which proves the paid call was answered. The answer over its
     threshold is what the dispatcher would have done, and the day is charged what the call cost.
   - **review-needed**: answered, but under its threshold, malformed, or the job ended early. Nothing would have been done.
   - **uncertain**: no response id. Nothing proves the call was not made or billed, so its whole hold stays spent for the
     day, and no second call is made.

An event is decided at most once. A worker that restarts settles anything left open with no job behind it: an event that
never held anything is **lost**, and one that held its cap is **uncertain**, its hold kept.

## Pause

An operator can pause a dispatcher on its page in the console. While paused, new events are journaled as **paused** and
nothing is called, including decisions already queued. A decision already running finishes. Resume clears only that
dispatcher's pause; a dispatcher you removed from `triggers.json` stays removed.

## In the console

**Triggers**, then **Dispatchers**, lists each dispatcher with today's numbers. A dispatcher's page shows its inputs,
its model, its day counts and its journal, newest first. Viewers see the counts and what each event's outcome was;
operators also see the event's fields and a shortened response id to find the call in the provider's records.

## What it costs and where it is kept

Each decision is one classify call under its cap (a fraction of a cent on most decision models), plus a container
start. The journal lives in Valkey under `dispatcher:*` for 30 days, the day counts for 8 days
([backup](backup.md)). Every reason a decision can end with is in [reasons](reasons.md#dispatcher-unavailable).
