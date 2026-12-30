# Shared model pools

A model pool is a mix of models with the share each one gets. Every run draws one model from it. Give a pool a name, and many
automations can use it: change the pool once, and the next run of each of them draws from the new mix.

```json
{
  "version": 27,
  "modelPools": {
    "default": {
      "strong": {
        "candidates": ["anthropic/claude-opus-5-5", "openai/gpt-6.1"],
        "weights": { "anthropic/claude-opus-5-5": 3 }
      },
      "reviewers": { "candidates": ["openai/gpt-6.1"] }
    }
  },
  "triggers": [
    {
      "on": { "type": "label", "any": ["pi:fix"] },
      "run": {
        "kind": "github",
        "flow": "fix",
        "modelSelection": { "strategy": "random", "pool": "strong" },
        "maxCostUsd": "2",
        "review": { "flow": "review", "maxCostUsd": "0.30", "pool": "reviewers" }
      }
    }
  ]
}
```

Replace the example models with models of your pinned catalog or overlay.

An automation picks its model in one of four ways: one model, a [role](model-roles.md), a shared pool, or
[a pool of its own](triggers.md#choosing-randomly-from-a-reviewed-pool), which works as it always did.

## A pool in the file

- **Where.** `modelPools` stands beside `modelRoles`. A row is `default` or a project's id, with at most 16 pools; there are at
  most 128 rows.
- **Its name** starts with a lowercase letter and holds at most 32 lowercase letters, digits, dashes and underscores. `inherit`,
  `constructor` and `prototype` are reserved.
- **Its models** are 1 to 16 exact `provider/model` references, each once. A pool holds no role and no other pool.
- **Its shares** are `weights`, whole numbers from 1 to 100, as for [a pool of its own](triggers.md#weighting-the-pool). A model that
  `weights` leaves out weighs 1. Without `weights` the shares are equal.
- **Its agents** are `agents`, for a model that [two agents can run](agents.md#a-model-with-each-of-its-agents-in-a-pool): a share for each, in place of its weight.
- **It has no limit on it.** What a run may cost stands on each automation.

A block with a name close to `modelPools`, such as `modelPool`, refuses the file, since a loader that passed over it would leave every
automation that names a pool without a model.

**A project's own version.** Give a pool the same name in a project's row, and the jobs of that project draw from it instead. The
other pools of `default` stay available there. A job's project is the one its repository or folder belongs to in
[the projects file](projects.md).

## Naming a pool

- **On an automation**, `run.modelSelection` holds `"strategy": "random"` and `"pool"`, and no `candidates` or `weights`. Leave out
  `provider`, `model` and `fallbackModels`, as with any pool.
- **For its review**, `pool` on [`run.review`](triggers.md#a-review-after-the-checks) or on `run.mergeGrant.review`. The review
  then draws from that pool in place of the automation's models. Without it a review uses the models of the work.

**Naming a pool allows its models** for that automation, as naming a role does. So `run.models` is not needed beside it and
`PI_ALLOWED_MODELS` does not hold it back. A run that drew a model may still use that model alone, and the `run.auxiliaryModels` of its
automation. Only a person names or changes a pool: no `dispatch_*` tool, no agent token and no resident can.

A name that no pool has does not break the file. The jobs of that automation are refused as
[`model-pool-unknown`](reasons.md#model-pool-unknown) when a worker picks them up, before anything is spent.
`pi-dispatch triggers check` and doctor name the automation.

## When a pool changes

A worker reads the name when a job starts, in the last triggers file that was valid. A job in line keeps the name and not the models.

| A job that | Does this after the pool changed |
|---|---|
| waits in line | draws from the pool as it is now |
| drew a model and never started, also because its plan was full | draws again from the pool as it is now |
| ran, and is retried, answered or followed up | keeps its model while the pool still has it. If the model was taken out, it is refused as `model-selection-policy-changed` |
| is running | goes on with its model |
| names a pool that is gone | is refused as `model-pool-unknown`, with nothing spent |

An automation that moves to another pool, or to one model, refuses the jobs it has in line as `model-selection-policy-changed`, as for a
change of its own pool. A change of weights alone keeps every job.

A save that breaks the file keeps the pools of the last valid one, also when no job used a pool since, and the worker logs
`model_pools_last_good`.

## What it may cost

A pool may hold models a subscription pays for beside models an API key pays for, such as OpenRouter's. Every automation that uses such
a pool needs a dollar limit of its own, `run.maxCostUsd`, or `"none"` there ([no limit](triggers.md#no-limit)). Without one its
jobs are refused as `auth-route-unbounded` before anything is spent, and the deployment's own limit does not count. A review needs it
too: `maxCostUsd` on the review, or the automation's.

So putting the first such model into a shared pool can stop automations that need no limit today. `pi-dispatch triggers check` names each
one that may be, after a change by hand: a pool of more than one provider, one of which can be on a
subscription. Doctor says it for the subscriptions this machine really has.

## What a run says

The run record keeps the pool's name with its models and weights as they were at the draw, beside the model that ran, so it still
explains itself after the pool changed. A pool of the automation's own is recorded as before, without a name.

## Older workers and receivers

A file that names a pool needs `"version": 27`, and its jobs are job data version 30. An older receiver keeps the file it had, an
older worker does not start on such a file, and one that runs holds such a job (`newer-release`) and spends nothing. A `modelPools`
block that no automation names needs no version, unless a pool in it has `agents`: that needs `"version": 29`, and a job of a pool of an automation's own with `agents` is job data version 36. Update every worker, receiver and console before an automation names a pool
([upgrading](upgrading.md#5100)).
