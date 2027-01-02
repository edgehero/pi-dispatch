# Subscription authentication and quota

An explicit subscription connection lets the worker use OpenAI ChatGPT authentication, a supported Claude
community OAuth extension or a Google AI Ultra plan ([below](#google-ai-ultra-plan)). The owning host handles login and
renewal. Jobs receive only a short-lived access
credential that remains valid beyond their deadline; refresh grants stay in a private host store. A job's deadline is
30 minutes ahead, and the host moves it on while the job runs, for the same connection only
([job limits](job-limits.md#credentials-that-expire-while-a-job-runs)).

This is opt-in. Without a provider binding, existing environment/API-key behavior stays the same. A binding
continues to own its provider when disconnected or exhausted: it never silently spends an API key, selects
another account or changes the billing route.

## Configure a connection

Create an owned connection-policy file that is not group or other writable, and name it in the worker's
environment:

```sh
PI_AUTH_CONNECTIONS_FILE=/absolute/deployment/auth-connections.json
# Optional. The default is subscription-auth beside PI_SETTINGS_FILE.
PI_AUTH_STORE_DIR=/absolute/private/subscription-auth
```

For OpenAI:

```json
{
  "version": 1,
  "connections": [
    {
      "id": "chatgpt-main",
      "provider": "openai",
      "adapter": "openai-chatgpt",
      "ownerHost": "worker-one",
      "quotaWindows": ["five-hour", "seven-day"]
    }
  ],
  "bindings": { "openai": "chatgpt-main" }
}
```

`ownerHost` is the worker's configured name. This implementation
supports the direct OpenAI Responses route at `https://api.openai.com/v1`, using the pinned pi 1.4.0
authentication flow. It does not silently substitute legacy `openai-codex`, classifiers or a custom proxy.

One attempt's ordinary model routes, including its root, fallback and internal decision roles, cannot mix
subscription-bound and unbound API providers (`auth-mixed-billing`). Reviewed fallback between OpenAI and Claude
subscription connections is supported when both providers are explicitly bound and ordinary admission passes. A job
uses one connection a provider for its whole attempt, and an unavailable subscription never falls back to an API key.

### Several logins of one provider

A connection is a login, and a host may hold more than one of a provider, each with its own `id`, its own sign-in and
its own usage. `bindings` names the default, which work uses that chose no other
([which work uses which login](#which-work-uses-which-login)). `pi-dispatch auth login`, `auth logout`, `auth usage` and
`auth trial` take the id of any of them.

A job is decided for one login a provider before it starts, and keeps it:

- When you change `bindings` while a job works, the job goes on, and is renewed and measured, on the login it started
  with. Its next attempts do too. The next job takes the new default.
- When you remove the login's row, change what signs it in, or sign it out, the job's access is not renewed any more.
- A login that belongs to another host leaves the job waiting for that host's worker. One that cannot be used for another
  cause stops the job with [its own reason](reasons.md#auth-connection-missing). No other login and
  no API key takes its place.

A row may also say what you call the login and which plan it is. Both need `"version": 2`:

```json
{
  "version": 2,
  "connections": [
    { "id": "chatgpt-main", "name": "Work", "plan": "ChatGPT Pro", "provider": "openai", "adapter": "openai-chatgpt", "ownerHost": "worker-one" },
    { "id": "chatgpt-two", "name": "Personal", "provider": "openai", "adapter": "openai-chatgpt", "ownerHost": "worker-one" }
  ],
  "bindings": { "openai": "chatgpt-main" }
}
```

`name` is 1 to 60 characters and no two logins share one; `plan` is 1 to 40. Each is one line. They are for people: they choose
nothing, and changing one does not touch a running job. Leave the file at version 1 while any worker or console that reads
it is older than this release ([upgrading](upgrading.md#several-logins-of-one-provider-1605)).

With two logins of one provider on a host, `pi-dispatch auth status` there adds `sameAccount` to each. `same-as:<id>` means
that both are signed in to the same ChatGPT account, so they very likely share its limits. `unknown` means that it cannot
be told, and is what every Claude and Google login says. It never says that two accounts are different, because the
provider does not promise that it can be seen.

### Which work uses which login

Name a login by its id on a project, on an automation or on a resident:

```json
"logins": { "openai": "chatgpt-two" }
```

It stands on the project in [projects.json](projects.md), under `run` of an automation in [triggers.json](triggers.md), or on the
resident's entry beside `models`. In the console a person chooses it on the project's Settings, or on the Edit tab of an automation
or an always-on automation: the preview names what changes, the jobs in line and the machine they go to. The automation's wins over its project's, and that over the default in `bindings`, for each
provider on its own. A council, a draft, a merge review and other work that is no automation's uses its project's. Only a person
sets it: the tools, the Assistant, starters and a repository's own files cannot.

- **When.** The worker reads the choice when the job starts, so a job in line takes a change.
- **It stays.** The logins are written down before the job's first container. Its later attempts, a recovery and the run that goes on
  after an answer or an approval use them, whatever you changed since. A follow-up and a re-run are new work and choose again.
- **Work that starts by itself** follows the same rules. A [test of main](triggers.md#after-a-merge) uses its own automation's login. The task that fixes main,
  each next round of it and your answer to its question use the login of the automation that fixes it, not of the test. A change in several
  repositories starts no job of its own. Where a repository's own checks test main nothing runs, so there is no login to choose.
- **It cannot be known.** Where the automation is gone or changed and may have named a login, the job is refused
  ([`login-automation-changed`](reasons.md#login-automation-changed)). It never takes the default instead, nor the login of another automation like it. An edit of
  the logins alone reaches the jobs in line; an edit of the logins and something else at once has them refused. A job that has its login
  already keeps it through such an edit, also where its first container never started, with every limit that was set for it since. Only where an automation of the file is
  held to [only some logins](#only-this-login) is it refused as well, since that one may be its own.
- **Where.** The job runs on a machine that has the login. Another machine hands it back, at no cost, and the job says which machine it
  waits for. When no machine has the login for ten minutes, the job is refused
  ([`auth-connection-missing`](reasons.md#auth-connection-missing)). Give a login the same id on two machines, each signed in there, and
  either may run the job.
- **On the console.** An automation's Edit tab has a field for each provider under **Signed in as**: Same as everyone, or one
  login. Its preview names the jobs in line that take it and the machine they go to. Connections lists every choice, and says where one
  names a login no machine has. An always-on automation has the same choice in its one form, and its preview says whether its machine has that login.
- **Where you read it.** A run's page and Runs say "on Claude, own" beside the model, where there is more than one login to tell apart. Tasks, Needs you, Jobs
  and a waiting run's page name the login a job waits for and until when. Models judges each pool by the logins its automation runs on. An operator reads
  the name you gave a login; a viewer and an agent token read its id. The Assistant and the tools say which login a job waits for, by its id, and change nothing.
- **An API key** pays for a job only where nothing was chosen and there is no default.
- **Signed out.** A job whose login is signed out waits, at no cost and with no attempt used, and the console names the login. It goes on by
  itself within a minute of the sign-in. That is so for the default login too, and for a renewal that was cut short. After
  seven days of waiting for a sign-in the job ends ([`login-sign-in-expired`](reasons.md#login-sign-in-expired)); sign in and run it again. Time the job waited for something
  else does not count, nor does the time a worker was off. A login whose machine is away is waited for without an end. A sign-in that ends while the job runs ends the job, as before.

### Only this login

A choice says where work starts. Where the machine has [a list of next logins](#going-on-with-the-next-login), a full plan can still move that work to another
login, which may be another person's. **Only this login** stops that:

```json
"logins": { "anthropic": "client-b" }, "onlyLogins": { "anthropic": true }
```

It stands on a project or under `run` of an automation, beside `logins`. In the console it is a tick under the login, on the project's Settings and on the
automation's Edit tab. When that login is full, signed out or not on a machine that runs, the work waits. No other login pays, and no API key.

A **group of logins** is for work that may use a few of them and no other. It has a name and one provider, and its logins are used in the order you give:

```json
"loginGroups": { "batch": { "provider": "anthropic", "logins": ["client-b", "own"] } }
```

`loginGroups` stands at the top of [triggers.json](triggers.md). A project or an automation then names the group in place of a login: `"onlyLogins": { "anthropic": "batch" }`, with no
`logins` for that provider. In the console: **Groups of logins** on Subscriptions, and the group in the same list as the logins.

- **A group only narrows.** Work moves from one of its logins to another only where the machine's own list of next logins has both, with its terms read by you.
  Without such a list it stays on the group's first login and waits for it.
- **An automation can narrow its project, and not widen it.** Where the project is held to some logins, its automations use fewer of them and no other. An automation that chose a login
  its project leaves out has its jobs refused ([`login-not-allowed`](reasons.md#login-not-allowed)), and both pages say so before that.
- **An automation that takes the events of every repository** is judged for each job, by that repository's project. One for comments on Azure DevOps is such a one, whatever repository it names. A project that leaves its choice out has only its own jobs refused, and the preview names it.
- **Always-on automations** have no such choice of their own. One that belongs to a project is held to what the project is. A login that the project leaves out can't be chosen for it.
- **Everything the work starts** is held too: its roles and helper models, a pool, a chained automation, a merge review, a try again and an included credit. A
  decision or a step of a [learning automation](dispatchers.md) is the exception: it belongs to no project, so it uses the machine's default login.
- **On a machine with no connections file** held work never uses that machine's API key. It waits for the machine that has the login.
- **A change reaches the jobs in line.** A run that started keeps its login. A job whose container never came up is still in line. The preview names every login the work could use after the change, and each automation that would be left out.
- **A group that is gone** has the jobs that name it refused ([`login-group-unknown`](reasons.md#login-group-unknown)). The console does not delete one that is in use. On a machine with no triggers file
  nobody can say who is in a group, so there the jobs that name one wait.
- **One provider is enough to refuse a job.** Where a pool has models of Claude and of ChatGPT, and the choices leave no Claude login, none of its jobs starts, whichever model it would draw. Models says so of each of them.
- **Only a person** sets it, as with `logins`. A viewer and an agent read a group's name and the ids in it.

### The login with the most room

A group uses its logins in the order you give. It can choose in two other ways, for new work:

```json
"loginGroups": { "batch": { "provider": "anthropic", "logins": ["client-b", "own"], "prefer": "room",
  "hours": [{ "from": "22:00", "to": "07:00", "tz": "Europe/Amsterdam", "days": ["mon", "tue"], "first": "own" }] } }
```

- **`"prefer": "room"`** starts new work on the login with the most left of its tightest limit, less the part you [keep back](#quota-reserve). One that is full goes last.
  It compares the logins of the group that are also on the machine's own [list of next logins](#going-on-with-the-next-login), and no other. It counts only where each of those that is not full says how much it has, by a
  reading of the last five minutes. Where one does not, they go in their order. A login its provider just refused for this model has no room.
  Only Claude says how much is left before a job starts. A group of ChatGPT or Google logins with `"prefer": "room"` is refused.
- **A login another machine keeps** is read there: when that machine starts work on it, or while somebody looks at a page that shows it. One that nobody used for a while has an old reading, so the group then goes by its order.
- **`hours`** puts another login first at some hours, at most 8 of them. `from`, `to`, `tz` and `days` are as in a [pause window](pause-windows.md): `tz` is UTC when left out, and hours past midnight belong to the day they
  start. `first` is a login of the group. In its place `"prefer": "room"` or `"prefer": "order"` says how the group chooses then. The first hours that are on count.
- **It opens no login**, as a group never does. Without a list of next logins with both on the machine, work stays on the first, or on the one that goes first at that hour.
- **Hours name a login, as you do when you choose one.** So they need no list of next logins and no accepted terms, and work on that login may use the paid extra usage you allowed on it. Leave a login out of the hours where you want neither.
- **What a run chains** starts from the login its parent was given, also when those hours are over by then.
- **A job that waits** for a full login looks again when the hours of its group begin or end.
- **Only new work is moved.** A job that started, a try again, an answer and a recovery stay on their login and with who pays. A login that an automation or a project names itself is not a group's to choose.
- **Two jobs that start at once** read the same numbers and can take the same login. The next one sees what they used.
- **An always-on automation** in a project with such a group starts on the group's first login, at every hour.

In the console it is **Which goes first** in the group's form. The preview of an automation and a run say which login it is and why. Those and
a job that waits say why not another: it is full and until when, it has less room or as much, it comes later in the order, it has only what you keep back, its provider just refused this model, it is signed out, it does
not say how much it has, no list of next logins has it together with the other, or it is not for this work. An agent token reads which login a run was on, and none of these reasons.

### Changing the logins of a machine

On the console's Subscriptions page (Settings, Connections) each login has its own card: **Add a login** in the page's head, and on a card **Make it the
default**, **Edit** for its name and plan, **Set paid extra usage**, **Use it on another machine too**, **Sign in**, **Sign out** and **Remove**. The machine that keeps the login makes each change, after
a preview. A machine of an earlier release is not offered, and the page says so with its upgrade. A viewer and an agent token read a login's id, never
the name or the plan you gave it.

Or on the machine that keeps them, in its deployment folder:

```sh
pi-dispatch auth add chatgpt-two openai --name "Personal" --plan "ChatGPT Plus"
pi-dispatch auth login chatgpt-two
pi-dispatch auth edit chatgpt-two --name "Home" --no-plan
pi-dispatch auth default chatgpt-two
pi-dispatch auth next openai chatgpt-main chatgpt-two --accept-terms
pi-dispatch auth next openai --off
pi-dispatch auth extra chatgpt-two --usd <amount> --on-my-bill
pi-dispatch auth extra-stop chatgpt-two
pi-dispatch auth link chatgpt-far openai --on mini2
pi-dispatch auth unlink chatgpt-far
pi-dispatch auth remove chatgpt-two
```

Each says what it would change and asks; `--yes` answers for you. The worker reads the file at each use, so nothing restarts.

- A new login is nobody's default, and no work uses it until you choose it.
- A Claude login (`anthropic`) takes the reviewed package this machine's other Claude login uses, or the only one [staged](#claude-community-compatibility) here.
- A Google login (`google-ai-ultra`) needs `--client pi`, or the id of a login here whose client it takes, and `--accept-terms`
  ([its terms](#googles-unpaid-services-terms)).
- **The same login on another machine.** Use it on another machine too adds it there under the same id, signed out. Sign in there, to the same account:
  no credential is copied. From then on either machine takes the work that chose it. On the command line that is `auth add` with the same id on that machine.
- **A login that another machine keeps.** `auth link` only names it in this machine's file, so that [a list of next logins](#going-on-with-the-next-login)
  here can have it. It is refused unless that machine runs and says that it keeps the login. `auth unlink` takes the name out again, once no list and
  no default here uses it. A Google login needs `--accept-terms` here too.
- A login that is a default, on a list, chosen by a project, an automation or a resident, named in another machine's file, or used by a job in line or at work is not
  removed, and the command names what uses it. So is one that a run waiting for your answer or approval was on. Sign it out first too
  (`pi-dispatch auth logout`).
- No command takes a default away. To do it, remove the provider from `bindings` in the connections file by hand. Work that chose no
  login then uses the provider's API key, which is billed by use. Another machine's file you change on that machine.

### Going on with the next login

When a login is at its plan's limit, its jobs wait. You can let new jobs go on with another login instead, in an order you give:

```json
"next": { "openai": { "logins": ["chatgpt-main", "chatgpt-two"], "acceptsNextLoginTerms": true } }
```

> **Read your plans' terms first.** A provider may forbid using several accounts to get past a limit, and may close them for it.
> `acceptsNextLoginTerms` says that you read the terms of the plans on this list and that they allow it. Without it the file is
> refused, and no subscription on this host works ([`auth-policy-next-terms`](reasons.md#auth-policy-next-terms)).

`next` stands beside `bindings` and needs `"version": 2`. It is off when you leave it out. No tool, chat or agent can set it.
On Subscriptions, **Go on with the next login** has the list of each machine: tick the logins, put them in order with Move up, and tick that you read
the terms. **Take the list away** ends it.

- **Which jobs.** New work, when it is picked up. A later attempt, a recovery and a run that goes on after an answer stay on their login.
  So does a job that resumes any conversation, with `run.resume` too: it waits for its own login.
- **Until it starts.** The list is asked again at each look until the job's container starts. Take the list or a login off it and the job is
  back on its own login. It also goes back when its own login has room again; else it takes the first of the list that has room.
- **When.** The job's own login is on the list, and its plan's limit is reached for every model the job could start on. A login that is
  signed out, kept back by [the quota reserve](#quota-reserve) or whose usage cannot be read keeps its jobs waiting as before.
- **Not for work that is held** to [one login or a group](#only-this-login): it uses those of the list that it is held to, in its own order, and waits where that leaves only its own.
- **Which login.** The first of the list that can carry it: with room in its plan, or else with [an included credit](#the-credit-that-comes-with-a-plan) the
  job may use. Each login's own reserve counts. Where none can, the job waits for the one that comes free first, and says which.
- **No paid extra usage.** The job runs inside the next login's plan or on its credit. A used-up plan counts as full, also where
  `extraUsageCreditMicros` lets that login's own work spend past it. The job's own login can go on with paid extra usage only where no login of the list
  can carry the job ([what goes first](#the-credit-that-comes-with-a-plan)). A plan that fills up during the run can still bill extra, up to
  the job's own cost cap.
- **On another machine.** This machine's file has to name the login too. On Subscriptions, **Add** beside it does that, or `pi-dispatch auth link` here. Then
  tick it on the list. The job goes to that machine. Where the login is full or signed out by then, the job is put back on its own.
- The run's record says the login, and that it was the next one.

### The credit that comes with a plan

Some Claude and ChatGPT plans come with API credit for each billing cycle: what it is and which plans have it is on
[Anthropic's page](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers) and
[OpenAI's page](https://help.openai.com/en/articles/20001626). It is spent with an API key, apart from the plan. You can let work go on
with it when the plan is full. pi-dispatch spends it up to the amount you write down, and never past that.

> **Have no paid credits behind that key.** The provider spends what you bought as soon as the included credit is gone, and it tells
> nobody how much is left. Take a key of the organization the credit arrives in, with no bought credits, auto-reload off and nothing else
> that uses it. `confirmsNoPaidCredits` says that you checked this.

On Subscriptions, **Add a credit** asks for the login, the dollars, when they renew, the next billing day and who may use it. Then store the key
under the login there: it is sealed to the login's machine, and no page shows it again. Each credit has its line, with what is left by our own count,
**Set the count**, **Change** and **Stop using it**. An automation has a switch of its own on its Edit tab, under **A plan's extra credit**. That line names
each credit its jobs can spend: of the login it chose, else its project's, else the default, and of the logins on a list of next logins. For a credit that is
for every automation the switch is on from the start, and off there keeps the credit for the others. Where the models a job may call are of two providers, no credit pays for it,
and the tab says that its jobs wait for the plan. For a machine that is away it says that the credit is not known.

Or on the machine that keeps the login:

```sh
pi-dispatch auth credit claude-main --usd <amount> --renews monthly --next-billing <YYYY-MM-DD> --no-paid-credits
```

This shows what it will write and asks. Then put the key in this machine's `.env`, in the variable the command names
(`PI_PLAN_CREDIT_KEY_...`), and in no other variable. The setting is `credit` on the login's row of the connections file, and needs
`"version": 2`:

```json
"credit": { "usd": 25, "renews": "monthly", "nextBilling": "2027-01-15", "key": "PI_PLAN_CREDIT_KEY_CLAUDE_MAIN", "usedBy": "every", "confirmsNoPaidCredits": true }
```

- **`usd`** is what your plan gives for one cycle. There is no default: read it on the provider's page. The amount above is an example.
- **`renews`** is `monthly` or `yearly`. Anthropic gives a plan that is paid by the year its credit every month: choose `monthly`. OpenAI
  gives a Business workspace that is billed by the year all of it at once: choose `yearly`.
- **`nextBilling`** is a billing day. Write the day the provider's page shows. Only where your own clock is ahead of UTC, as in Europe and
  Asia, write the day before it: such a page may show a day that has not begun in UTC. A cycle that starts later here than at the provider spends
  the new credit on the old cycle's count. The cycle starts at 00:00 UTC on that day of every month, or of that month every year.
  - **The first two days.** The provider's own renewal comes at an hour we do not know. For 48 hours what was spent of the old cycle counts as
    well, so that no credit is spent twice. If the old one was used up, its jobs wait for that moment, and nothing of the new amount is lost.
  - **A 29th, 30th or 31st.** Take the date from a month that has that day. A shorter month has it on its last day, and the cycle may then start a
    day before that.
  - **The last day of a month**, as 28 February, may be the day before a 1st. In a longer month the old cycle then counts until two days after the
    last of that month. For a plan that renews on the 28th or the 30th, a date from another month is shorter.
- **`key`** is a variable of this login alone. The command names one after the login's id. Where another login has that one already, as two long
  ids that begin alike do, choose your own with `--key-slot PI_PLAN_CREDIT_KEY_<NAME>`.
- **`usedBy`** is `every` (what the console and the command write, unless you choose otherwise): each automation with a dollar limit of its own, but for those
  with `"planCredit": false` in their `run`. Or it is `marked`: only automations with `"planCredit": true`. Left out of the file it is `marked`, as it was.

**Which jobs.** A job goes on with the credit when all of this is true:

1. Its login's plan is at its limit. A login that is signed out, kept back by [the quota reserve](#quota-reserve) or whose usage cannot be
   read does not open its credit.
2. The credit is for it: it is for `every` automation and this one did not turn it off, or it is for `marked` ones and this is one. Where what the automation says
   cannot be read, it does not use the credit: it may have turned it off.
3. It has a dollar limit of its own, `run.maxCostUsd`. The machine's `PI_MAX_COST_USD` alone is not enough.
4. That whole limit still fits in what is left.
5. Every model it may call is of that one provider, and has a price on this machine.

Otherwise the next thing in the order below is asked, and where nothing can carry the job it waits. The reason of its wait says which of these failed, on Tasks, Jobs
and the run's page, with a button where one helps: to the automation's dollar limit, to its switch or to the credit. Always-on automations, the chat,
canaries, pool checks, drafts of a task and the decisions of a dispatcher never use the credit. A council, an answer draft, a merge review and a grouping use it only under `every`, and
with a limit of their own.

**What goes first.**

1. The plan of the job's own login.
2. The credit that came with that plan. You paid for it already, and what is left is gone at the end of its cycle.
3. [The next login](#going-on-with-the-next-login) of the list: its plan, then its credit, then the one after it in the same way.
4. Paid extra usage of the job's own login, where it has `extraUsageCreditMicros` and Claude says that it is on. That is money on your bill, so a job
   starts on it only where nothing above can carry it. With [a quota reserve](#quota-reserve) only a job that may use the reserve does. For ChatGPT this step is
   not there: bought credits don't let a job start on a full plan.
5. Wait, until the first of these has room.

Subscriptions, Spend, Models and an automation's Edit tab say it in this order, with up to what a job may spend of the login's own paid extra usage. A login
that takes a job as the next one never uses its extra usage, and takes no job whose own limit is above what it allows.

**This is the order for a start.** When a plan fills up during a run and paid extra usage is on, the provider bills the rest of that run by itself, up to the
run's own limit. The credit does not come in between.

**In a pool, a list and a role.** A model stays in the draw of a random pool while the credit can carry the job on it. When the credit cannot, only that model is left
out, until its own limit opens. In a fallback list and in a role the same model on the credit goes before the next model.
A model that could only start on paid extra usage is taken last: after every other model of the pool, list or role, and after the next login. That holds too where another model of the job has room
on its own login and cannot start for something else, a cooldown for example: the job goes to the next login then.

**A run keeps what pays for it.** A run that started on the credit goes on with it alone, also in a later attempt or after an approval, and
one that started on the plan never moves to the credit: when it goes on and the plan is full, it waits for the plan, also where paid extra usage is on. One that
started on paid extra usage goes on with that. A run on the credit that fails after it may have used its tools is not started again, whatever it failed of
([`plan-credit-after-tools`](reasons.md#plan-credit-after-tools)): with `run.recover` it goes on from its last checkpoint, else it ends.

**How it is counted.** The job's whole limit is set aside before its container starts. After the run, what it did not use comes back. Where
the cost of a run cannot be read, its whole limit counts as spent, so the count can be too high and is meant to be. The count is kept in
Valkey and in this machine's private store. If both are lost, the credit is closed until you say what was spent:

```sh
pi-dispatch auth credit-count claude-main --spent <amount from the provider's page>
```

The amount is that of the new cycle. **In a cycle's first two days the provider's page may still show the old one: enter 0 as long as the credit has not
renewed there**, and what the page shows once it has. The old amount would use up the new cycle too. What was counted until then, in the cycle
before and in the new one, stays counted beside your amount until the 48th hour, so 0 gives nothing away.

Do the same after you used that key for something else, and after the login moved to a machine of another name. Do it too after this machine's clock was
ahead for a while: a job that ran then leaves the credit in the cycle of that later day until you set the count.

After a restore of Valkey and this machine's files from one backup it is asked of you: what was spent since that day is not in the backup, so
`pi-dispatch restore` closes the credit until you set the count, and its preview names the logins ([backup](backup.md)). **If you put both copies back by
hand, without that command, nothing closes it**: the credit is open again with the count of the day of the backup, and jobs can spend what was spent since
once more. Set the count with the command above before you start the worker.

**When it closes by itself.** The provider can refuse a job on the credit. What happens then depends on what it said:

| What the provider said | The credit is closed | What the job does |
|---|---|---|
| For certain, that the credit is used up, sooner than was counted | until the next cycle | waits for it |
| The key is wrong | until another key is in the variable, or you change the credit | ends and says so |
| Something that may pass: "used up" without the provider's own code for that, or no access (403) | for 15 minutes, then 30, and so on up to 6 hours; 15 again after a run that the provider took | waits, and goes on by itself |
| Too many requests, with a time to come back | not at all | as with any API key |

A job whose every call was refused before the provider began an answer has spent nothing. It waits, and uses neither an attempt nor a place in the day's number of jobs. One that spent
something fails as any other job does. When a pause is over, one job tries first. The others wait until the provider took it or refused it, or until it is
gone, and look again every five minutes.

In the first two days of a cycle "used up" closes the credit for a while only, whatever the words. The provider's new credit may not be there
yet. A provider that goes on refusing keeps such a job waiting,
with one try in six hours. Stop it, or take the credit away (`auth credit-stop`). Setting the count opens a credit that the provider closed.

**Where you see it.** The run's record says how much of the credit it took. It is in no dollar window, and Spend counts it neither as paid nor
as a plan's use ([costs](costs.md#the-credit-that-comes-with-a-plan)). `pi-dispatch auth credit-stop claude-main` takes the credit away
again. Its count stays, so setting it up again in the same cycle gives nothing twice.

A random pool's candidates may hold both classes. Each draw is one attempt in its own candidate's class: a bound
provider's model, also one whose connection cannot sign in now, is a subscription candidate, and any other model an
API-key one. The first draw passes over a subscription candidate that cannot take the job now (exhausted, signed
out, or allowing less paid extra usage than the job's cap) and may land on an API-key candidate the trigger listed;
once drawn, the class never changes, and a replacement after a subscription limit stays among the subscription
candidates. A pool that mixes the classes on this host needs a positive `run.maxCostUsd` on its trigger, or `"none"`
there ([no limit](triggers.md#no-limit)), and is otherwise refused as `auth-route-unbounded` before its draw. That cap bounds the API-key draws and the draws on a
connection with paid extra usage, which the runner prices from pi's model catalog and the overlay `models.json` as
they were at the job's start (a model priced at zero there is not bounded). A draw on a connection without paid
extra usage is not counted against it (see [the cost cap](#the-cost-cap-and-the-dollar-windows)); the trigger's
`run.maxSubscriptionUsd`, when set, limits those draws at list price instead, and doctor's line for the pool says which. A connection whose
`extraUsageCreditMicros` is below the job's cap is passed over at every draw (`auth-credit-cap-required`), so a
mixed pool then runs only on its API-key candidates, and doctor warns when a mixed pool's cap is above it, or when the pool
has no cap at all. See
[random pools](triggers.md#choosing-randomly-from-a-reviewed-pool).

An ordinary flow can explicitly authorize additional panel calls with `run.auxiliaryModels`. This hand-authored
list contains 1–16 exact `provider/model` references, each also present in the explicit finite `run.models`
allowlist, and requires a positive explicit `run.maxCostUsd`, never `"none"`. It permits a panel to use subscription models and
paid API models together. Random selection and fallback keep their authored root candidates; the chosen
attempt carries its root plus every auxiliary model into the existing model and cost guards. After a random draw the
drawn candidate is the attempt's only root, so another candidate of the pool that is also listed in
`run.auxiliaryModels` runs as an auxiliary model of that attempt and never decides its billing class. Extension calls
must use the admitted pi runtime so that every call shares the job's cost cap. Separate CLI processes and
unmetered HTTP requests do not gain subscription admission.

Unless the job may [go without it](#a-helper-whose-plan-is-full), every declared auxiliary route must pass authentication, model, quota and spend admission before the job
starts. An exhausted Claude auxiliary therefore holds an OpenAI-root job too; the dispatcher does not silently
omit a panel member. API credentials come from the host's configured environment or pi API-key login, or a
declared `run.secrets` value. A project bundle may carry no variable of an auxiliary model's provider, its API key
included: the job is refused as `secret-name-reserved`. The same `run.secrets` value can be the main model's credential when the job's own provider
is an API-key provider ([the provider key as a run secret](secrets.md#the-provider-key-as-a-run-secret)); a
provider bound to a connection here never takes one, and a trigger that binds a bound provider's API-key variable
is refused as `secret-name-reserved`. A subscription token in a declared `ANTHROPIC_API_KEY`, for the main model or
an auxiliary one, is refused as `provider-unconfigured`. The console preserves the field, but its model-callable
tools cannot author this grant. Upgrade workers, receivers and consoles before adding it; see [upgrading](upgrading.md).

Run management commands in a terminal on the owning host, with the same deployment environment as the worker:

```sh
pi-dispatch auth status
pi-dispatch auth login chatgpt-main
pi-dispatch auth logout chatgpt-main
pi-dispatch auth usage claude-main
```

`auth usage` reads usage only through an adapter that has a usage read: the Claude adapters, and the Google AI Ultra adapter,
whose number is [only shown](#how-full-each-plan-is) and never holds a job. On a
ChatGPT connection it answers `auth-usage-unsupported`, so the console does not offer it there. When another write to
the connection's quota record lands during the read (a job's admission reading usage at the same moment, say), it
prints the record's reading if that one is fresh, with `reason` `subscription-stale-state` or
`subscription-stale-evidence`; otherwise it writes its own reading once more, unless the record asks for a probe after
a provider's refusal, when it answers unavailable.

Login follows the selected adapter's browser authorization. The browser console does not receive credentials
or perform renewal; its buttons ask the owner host's worker for each of these ([Signing in from the
browser](#signing-in-from-the-browser)). Logout disconnects future snapshots and prints `logout.remoteRevocationConfirmed` separately. A false value means remote revocation is unconfirmed, including when an adapter was removed or changed.
Already running jobs may receive renewed access snapshots for the same connection. A logout or a changed binding
stops further renewal, so such a job ends as `credential-expired` before its last published lease ends. A lease that only helpers
the job may [go without](#a-helper-whose-plan-is-full) use does not stop it.

OpenAI proactive usage lookup is unavailable on this direct Responses integration unless its adapter publishes
a supported typed observation. Known quota failures still supply closed exhaustion/reset evidence; other
percentages remain unknown. A ChatGPT subscription past its plan's usage limit (or a Business workspace's
per-user limit) answers the model call with HTTP 200 and the refusal inside the stream; the runner reads the
refusal's closed code (`subscription_sharing_usage_limit_exceeded`, or
`subscription_sharing_workplace_individual_usage_limit_exceeded`) from that event, never from the sentence pi
prints, so the job is recorded with `providerFailure.kind` `quota-exhausted` and the connection shows exhausted.
ChatGPT's passing outages (`subscription_sharing_usage_unavailable`, `subscription_sharing_user_unavailable`)
are not a quota and pause nothing. `auth usage` reports unsupported or unavailable explicitly, without scraping
another CLI's diagnostics or claiming that a connected credential has remaining quota.

The host store must be outside the global overlay, job directories, sandbox roots and every local job's
repository folder. A local job mounts its original folder, including untracked files; this also matters when
servicing a home or dotfiles repository that contains the default state directory. Every local job is checked
before token minting and again against its resolved mount source before the budget reservation. A contained
store refuses as `local-folder-holds-subscription-auth`, even for an unbound API job or before the first login
creates the store. Existing and dangling symlink parents are resolved for this check. Its directory is owned
mode 0700 and credential files are owned regular files with mode 0600. Do not copy a connection's refresh
credentials to several independent worker stores: the declared owner serializes renewal and persists rotating
replacements. A refresh with an uncertain result requires reauthentication rather than blindly replaying it.
An unreadable filesystem retries without disconnecting the stored credential. Missing or damaged adapter
metadata refuses until the reviewed adapter is restored or staged again; it does not spend an API key instead.
If the existing access token cannot safely cover startup and the provider declares a future earliest refresh time,
the job waits until that instant without a refresh call, uncertain marker or spent queue attempt. The same free
deferral handles quota or owner state that changed during selected preparation.

## How full each plan is

Subscriptions, Connections, Models, Change models, Spend, `/plans` in `pi-dispatch chat` and `GET /api/plans` say the same of a plan, from the same
reading. A number is one that the provider gave, with the time it was read. pi-dispatch works out none.

| Plan | What is shown |
|---|---|
| **Claude** | Each limit Anthropic reports, by its own name: 5 hours, Week, and a week of its own for one family of models, such as "Week, Fable only" |
| **Google AI Ultra** | One monthly limit, its reset, and which part of what was used went to each model |
| **ChatGPT** | No bar and no percent: OpenAI gives apps no number. How many runs pi-dispatch did on it in 7 days, the last one that worked, when it was last full, and a link to your own page at OpenAI |
| **OpenRouter** | The limit of the key, on [Spend](insights.md) and Models |

- **A number is new for five minutes.** After that its bar is grey and it is no warning and no promise of room. After its reset it is gone: the
  limit began again, and nobody here knows how full it is since. The same goes for a login that is signed out or whose machine is off.
- **Opening a page asks for a new number.** The machine that keeps the login reads it, at most once in five minutes for each login, however
  many pages and consoles are open. The read costs nothing, and it never renews a sign-in: a token lasts some hours, about one hour with Google, and
  once it has ended the old number stays, grey, until a job renews the sign-in or you press **Read again** beside it.
- **Home, System and Models name a plan that asks for a look**: from 80% used, full, or signed out. A plan with room is not named there.
- **A limit that the newest answer left out** keeps its last number, grey, with the time it was read, until its reset.
- **A limit without a number says "not known"**, never 0%. A limit nobody here knows is shown by the name its provider gives it.
- **A limit that your file leaves out** (`quotaWindows`) is not shown, except where it holds jobs: when it is full or at the login's reserve.
- A machine keeps these numbers in Valkey for 90 days, so a page can still say the last one of a machine that is off.

### Antigravity on a machine

Antigravity is Google's own agent. On a Google AI plan it has limits of its own, apart from the month that pi draws from on Google AI Ultra: five hours and a week on Pro and Ultra, and
a week alone on the free plan and Plus ([Google's plans](https://antigravity.google/docs/plans/)). If it is
signed in for a machine's jobs, Subscriptions, Models, Spend and `/plans` show how full those limits are.

**The way without a terminal:** [sign in for the jobs](agents.md#run-jobs-with-antigravity) on Subscriptions. Its limits stand there as "Antigravity on <machine>, for jobs" soon after, with no file to change and no program to install. The machine asks that sign-in at most once in five minutes, while
somebody has a page with a plan open, and never while a job uses it: then you see what that job's own questions brought. When you sign out the numbers go too.

**For an `agy` of your own** on a machine that runs a worker there is a second way. It shows the limits of whoever is signed in to that program, which can be another account, so it is a row of its own:

1. Install Antigravity's command-line program on the machine and sign in with it, as the account that runs the worker.
2. Set where it is in that machine's `.env`, as a whole path: `PI_ANTIGRAVITY_BIN=/home/me/.local/bin/agy`. Start the worker again.

You need not look the path up: `pi-dispatch doctor` on that machine gives this line with the path in it. Subscriptions gives it to an operator too, where no job of that machine can have a sign-in of its own.

- **Until you set it nothing is started.** The worker only looks whether the program is there: in `~/.local/bin` of its own account, then on its search path. You add the line on the machine itself. The console can't, since
  the setting names a program that the machine runs.
- **A path that names no program** is said on the page, with the right one where the worker found it. A program that could not be run, or gave no answer in 20 seconds, has words of its own and the question to ask it by hand.
- Only an operator sees a path. A viewer reads that the limits are not shown yet, and an agent token reads nothing of it.

- **The worker asks the program, and not Google.** It runs `agy login --status` and `agy usage --json`, at most once in five minutes, and only while somebody has a page with a plan open. Reading
  them used nothing when it was measured: the answer counts its own turns and tokens, and both were 0. The program gets no key of pi-dispatch, and nothing it says of the account is kept.
- **Each limit is of a group of models**: five hours and a week for the Gemini models, and the same two for the models of others. One that nobody has used yet shows no reset, since its time only starts with the first use.
- **A number can lag behind.** Right after one question Antigravity said 0.025%, and five minutes later 1%. So a little more may be used than a page shows.
- **"Not known" is said of an answer that can't be read.** Google does not document what the answer holds. pi-dispatch reads the one that version 1.6.6 gave on Google AI Ultra, and a later version may answer in another way.
- **What happens when a limit is full** stands beside it: Antigravity stops, or it goes on with Google AI credits, which cost money. pi-dispatch reads that from Antigravity's own settings. Where they do not say, it is
  "not known", since the desktop app can have turned the credits on.
- **A machine that is signed out** is asked nothing more, so no browser opens on it. The page says what the program said, and when. Which account is signed in is not said.
- **It is ended when it has answered**, with what it started beside it, also when the worker stops. Only a program that it puts in a session of its own can stay.
- When a machine gets another name, the answer under its old name is taken away, and it gives one under the new name.
- Take the line out of `.env` to stop it. The worker then takes its last answer away, and the page says again that its limits are not shown.

### What a number does

Showing a number is apart from acting on it. What makes a job wait is in [quota admission](#quota-admission), which reads none of this for Google
and ChatGPT.

## Signing in from the browser

Each login has its own card on **Subscriptions** (Settings, Connections), with its own buttons, run by the worker of the host that
owns it (its `ownerHost`, where its credentials are kept), whichever host the console runs on (#1293). Each is a preview
and a Confirm, a person's alone (never an agent token, a viewer, the Assistant or a page a job wrote), audited under its
own name with the host and the connection:

- **Sign in**, **Sign in again** and **Sign in now** open the steps on a page of their own
  (`/settings/connections/subscriptions/sign-in`), with until when each login is signed in. **Start** there runs
  `pi-dispatch auth login <connection> --frames` on the owner host, as that host's worker's own child:
  the same login as at a terminal there, writing the same auth store. The page follows the
  sign-in (the steps below), and a reload picks it up again. One sign-in runs at a time on a host; it ends when it
  finishes, at five minutes, or when you press Cancel. A second person reads who is signing in, and for how long at most.
  Start asks nothing first where nothing is lost by it: where the machine keeps the sign-in it has until the new one works, or has none. With a
  worker of an earlier release, which logs the login out first, you get a preview and a Confirm.
- **Sign out** removes the connection's credentials from the owner host's store and asks the provider to revoke them
  where it can, behind a danger confirm: jobs that need it wait until it is signed in again.
- **Read usage** (where the adapter reads usage: Claude and Google AI Ultra) asks the provider for the connection's usage now and records it, and the
  answer says each window's percent used and reset; every page that shows the plan says the same once the host next publishes its status.
- **Authorize one quota trial** (where the quota is exhausted with an unknown reset and no trial waits) is
  `pi-dispatch auth trial` on the owner host.

The commands stay folded under **Sign-in and its details** ("Or on the host"), which stands open for a host the console cannot ask. A host whose worker
takes no requests from the console (from before them, or `PI_HOST_REQUESTS=0` in its own `.env`) gets the commands with
its version named. A host whose worker publishes no seal key gets no Sign in: what the provider asks travels to the host
sealed, and only its key opens it.

What you answer (a code, the address the browser ended on, a choice) may carry an authorization code, so the console
never keeps it: it is sealed to the owner host's key and bound to that sign-in and that question, sent once, opened only
on that host and written to its login, and never in Valkey, the audit log, a log line or an answer. The sign-in's steps are
published for the page under `host:login:<host>:<session>` (the provider's link, a code, the question, how it ended), and
gone two minutes after it ends. A worker that starts again after it was killed removes the steps of the sign-in that died with it (`host:login-now:<host>`
names that one), so you can start a new one at once. Only the person who started a sign-in can read, answer or cancel it.

On a console with host setup (`pi-dispatch service install --console --host-setup`) whose own host's worker takes no
requests, a connection that host owns keeps the console's own browser sign-in (#1193). **Sign in here** starts
`pi-dispatch auth login <connection> --frames` on that host, the same login as at a terminal, which writes the same auth
store. Either way, the page shows what the login says, one step at a time:

- a notice the provider asks to be shown, in fixed words with its link (Google's Unpaid Services terms, before a Google
  AI Ultra sign-in's link);
- a link to the provider's sign-in page, relayed only for `auth.openai.com`, `claude.ai`, `console.anthropic.com` and
  `accounts.google.com`;
- a code to type there, where the provider gives one;
- a question, in the console's words: the address the browser ended on (ChatGPT's callback on port 1455 of the host, or
  a Google AI Ultra sign-in's on a free port of 127.0.0.1, for a browser on another computer), a code the provider shows
  (Claude), or a choice;
- how it ended: the connection's state, or a closed failure code.

The console never sees a token: the login runs on the host, and the page holds a link, a code and the answer you typed.
**Sign in here** runs one sign-in at a time on a console, yours alone, for at most 10 minutes, and Cancel ends it. It is
audited as a `write` of kind `subscription-login` naming the connection, never what was typed (a sign-in on its owner
host's worker: `host-auth-login`, and `host-auth-login-answer` and `host-auth-login-cancel` for each answer and cancel).
The Assistant never signs anything in: a sign-in is yours.

### The first sign-in, on Set up

A new deployment has no login yet, so [Set up](console.md#first-run) puts one in place (#1762): the connections file and the store with their
settings, one login of the provider you pressed, and then the same steps as above. The first login of a provider is its default there, since you sign
it in for pi to work on. Cancel, and the next press uses that login again.

For Claude it also fetches `pi-anthropic-oauth` 0.3.11, the reviewed package of [Claude community compatibility](#claude-community-compatibility),
and holds it to the bytes of that review. The page says so first. Google's notice about its Unpaid Services terms stands on the page with its
own box to accept, before the sign-in begins.

### Signing in again, before it ends

Every page says until when a login is signed in, in one of these forms:

| It says | It means |
|---|---|
| Signed in until 2 Jan | the last day its sign-in can hold |
| Sign in before Thu 10 Dec | it can end from that day on, and that is soon. A time stands there where its provider named the end and it is less than a day off |
| Ended at 11:15 UTC | the end its provider named has passed. Its machine asks the provider, and then it reads as signed out |
| Renews its sign-in itself | its machine keeps it going, and you have nothing to do |
| Signed out since 15:31 | only a person can put it right |
| When it ends is not known | its provider named no day, and it was signed in with an earlier release |

| Provider | A sign-in lasts | What you do |
|---|---|---|
| Claude | about 30 days from the day you signed in, however much it is used. Anthropic can end it up to 3 days sooner | approve once, and paste one code |
| ChatGPT | 30 days from its last renewal. Its machine renews it once a week, also when no job used it | nothing, unless OpenAI ends it |
| Google AI Ultra | at most 7 days from the day you signed in. Google can end it much sooner, and one sign-in ended after 75 minutes. Where Google names the end, the page shows that, with its time on the last day | approve once, and from another computer paste one address |

A day the provider did not name itself is an expected one: the sign-in page and the details of a login say which it is. The provider decides: a new password, or signing out
there, can end a sign-in sooner.

- **You hear of it in time.** From 3 days before the first day a Claude login can end, and from 1 day before for Google, it stands in **Needs a look** on System
  and on Home, on Subscriptions and on Models, with what uses it and **Sign in now**. The first morning of that, at 8 o'clock on its machine, the
  [script for what waits for you](notifications.md#pi_on_needs_person-when-something-waits-for-you) runs, once for each end. A sign-in that ends that soon after you made it, or up to half a day later, is not warned of, since you would hear it a minute after you signed in: it stands there, and the
  script runs, when it has ended. A login that is signed out stands there
  at once, also when no job waits for it, and in Needs you as soon as one does.
- **The old sign-in stays until the new one works.** Jobs at work go on, and new ones start. Cancel, a wrong code, five minutes without an answer
  or a machine that restarts change nothing.
- **The same account, or nothing changes.** Sign in as somebody else and the new sign-in is refused, the old one stays, and the page offers to add
  that account as a login of its own. The machine keeps no name and no id of an account, only a mark it can compare. A login from an earlier release has no mark until its
  next renewal or sign-in (Google: its next sign-in), so until then it can't be told. Once you signed a Claude or Google login out, any account may take its place.
- **The last page does not open, and that is right**, when you sign in to ChatGPT or Google in a browser on another computer or a phone: that page is on the machine.
  Copy its whole address and paste it at step 2.
- **Claude shows a code.** From the console, Anthropic's last page is always the one that shows a code to copy, so it works in a browser on any computer or phone.
  In a terminal, `auth login` still offers what the package offers: a page of that machine, or the code.
- **No terminal.** Only a machine that takes no sign-in from the console shows the command, with why.

## Admission and renewal

On the `local` and `podman` venues, an image with `subscriptionLease`, `idleWatch` and `credentialRefresh` lets the
worker admit a job using the access token that is valid now. The worker requests a lease up to 30 minutes ahead,
shortening it when necessary to end more than 60 seconds before the token expires. More than four minutes of lease
must remain at admission and immediately before the container starts. This lease is the job's local permission to
use the token; it does not change the bearer token's actual expiry at the provider.

The host extends the lease while the job runs, using the existing token until the provider permits renewal.
It never rotates a token before `earliestRefreshAt`. A lease that cannot advance until that instant is an expected
wait, not a failed renewal. A real renewal failure is retried while there is time; if no replacement can be
published, the worker stops the job as `credential-expired` two minutes before the last published lease ends. A lease that only helpers
the job may [go without](#a-helper-whose-plan-is-full) use does not stop it.
The runner keeps checking its own lease and expiry on model requests. See [job limits](job-limits.md#credentials-that-expire-while-a-job-runs).

The short lease requires the worker's renewal path and its read-only credential drop to work. If the drop cannot be
prepared, the container does not start. Renewable access must also fit the existing drop format (8 to 4096 printable
ASCII characters); an incompatible value is refused before startup as `auth-capability-unsupported`. This does not
change the host store's credential format, and a rotated replacement is saved before any delivery refusal.
An older image without the new capability keeps the full deadline plus
six-minute coverage requirement, so it can still wait for renewal even while the token is valid. Update the worker
and job image, rebuilding derived images, to remove that wait ([upgrade order](upgrading.md#the-order)). OpenShell
subscription jobs remain unsupported.

Renewed access values are added to the run's literal secret redaction before publication, including opaque OAuth
tokens without a recognizable prefix. Earlier values stay covered for the rest of the run. Transformed or encoded
copies are outside literal redaction's protection; refresh grants remain only in the host store.

When two jobs share a connection, a refresh by either job can invalidate the other's old access token.
The worker watches for that replacement and sends it to active siblings without extending their leases.
The runner applies it before requests. A Claude request that was already in flight may retry its identical
body once after a 401, but only with a proven newer credential from the same connection. A refusal of the
current credential still stops the job; it does not switch accounts, billing routes or models. Both the
worker and derived job images need the updated implementation. The existing `credentialRefresh` and
`subscriptionLease` capabilities and the drop format remain unchanged.

`credential_watch_unavailable` means prompt notification is unavailable and periodic checks remain.
A delayed or failed credential delivery can still stop a request. After fixing the credential or delivery
problem, start an ordinary new run; a saved draft artifact is not proof that the interrupted job finished.

A remaining authentication hold writes `subscription_auth_hold` to the worker log after the queue accepts the
delay, with only the job id, `why: "subscription-auth"` and the retry instant `until` in epoch milliseconds.
`pi-dispatch status` includes the reason and retry time in `waitingDetails`, with explicit partial/unavailable
indicators when it cannot read everything. A job already past its due time is marked `due`, so an old auth reason
does not claim it is still waiting for renewal. See [status output](service.md#status-output).

## OpenAI Sign in with ChatGPT

An OpenAI API key and Sign in with ChatGPT are separate choices. Use the [API-key guide](provider-keys.md)
for a project API key. For the reviewed host-owned ChatGPT route, first configure the `openai-chatgpt`
connection and explicit `openai` binding shown above. There is no token to retrieve into the browser form.

### Which models a ChatGPT sign-in reaches

A ChatGPT sign-in reaches only the models of its account's Codex catalog, which pi ships as `openai-codex`. At pi 1.9.0
that is `gpt-5.6-luna`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-6-astra`, `gpt-6-luna`, `gpt-6-sol`, `gpt-6.1-sol`, `gpt-6.1-terra`, `gpt-6.2-astra` and `gpt-6.2-sol`, each also known and priced under `openai`. A model pi knows under `openai` that
the catalog does not list (`openai/gpt-5.4-mini`, `openai/gpt-5.5`) answers every call with
`model_not_in_accessible_catalog`, so the worker refuses it before anything starts, as `auth-model-not-offered`: a
job naming it, a job whose allowed list holds it, and a resident, the Assistant's entry included. A role's own model
joins the allowed list of every job in its scope, so a role mapped to such a model stops each of them. A role's
candidate it does not offer is passed over for the role's next one, and a random pool draws another of its candidates
(only a pool none of whose candidates is offered is refused, with the pool's own reason). `pi-dispatch doctor` names each such model and where the
triggers file names it, with the models the sign-in offers; the console's previews of a trigger, a resident's entry and
a role say it too, and setup suggests `openai/gpt-6.2-sol` (strong) and `openai/gpt-6-luna` (cheap) for a ChatGPT
sign-in. A Claude sign-in has no such list here.

Run the installed command from the deployment directory, as the account that owns the connection store:

```sh
cd /absolute/deployment
./node_modules/.bin/pi-dispatch auth login chatgpt-main
./node_modules/.bin/pi-dispatch auth status
```

`chatgpt-main` must be the configured connection ID, and its `ownerHost` must match the effective
`PI_WORKER_NAME`. The CLI reads the selected deployment settings from this directory and refuses conflicting
shell/file declarations. Keep `PI_AUTH_CONNECTIONS_FILE`, `PI_AUTH_STORE_DIR`, `PI_SETTINGS_FILE`, worker name
and the deployment's actual `VALKEY_URL`/Valkey credential context consistent with the worker. An unavailable
Valkey or another host's policy is not evidence of a successful login.

`auth` reads and writes the quota rows in Valkey, and each of those commands waits at most 5 seconds. When one meets
a Valkey that is down or stops answering, `auth` ends with one line naming Valkey and what it said (exit 1), never a
stack trace, and asks you to run `pi-dispatch auth status` once Valkey answers. A login sends nothing to Valkey, so after one the
line starts with "the login finished, but": only the status read after it failed. A logout sends nothing to Valkey
either: it still prints its result (exit 0) with the status part unavailable, and the same line, starting with "the
logout finished, but", on stderr. After `auth trial`, the line adds that the grant may or may not have been made only
when the grant's write itself was sent and got no answer, since Valkey may have run it; when Valkey stopped answering
before that write, the grant was not asked for and nothing is said of it.

A deployment setting `auth` cannot use (a `PI_GLOBAL_PI_DIR` that does not exist, say) ends it with the same
`error:` line every other `pi-dispatch` command prints for it, exit 2: fix that setting and run the command again.

The worker adapter requests `http://127.0.0.1:1455/auth/callback` and listens on
`127.0.0.1:1455`. When the browser runs on another machine, establish a separate callback tunnel first:

```sh
ssh -L 1455:127.0.0.1:1455 <owner-host>
```

Port 1455 is the provider authorization callback, not the operator console's port. The host terminal may
accept the final callback URL as part of its existing login flow; never paste OAuth tokens, refresh grants or
callback URLs into the browser API-key field. Keep renewal on the declared owner and do not copy its refresh
store to several workers.

**Callback compatibility:** the worker follows pinned pi 1.4.0's upstream direct-auth source and the
[current official registration guide](https://developers.openai.com/siwc/token-sharing-open-source/sign-in):
`http://127.0.0.1:1455/auth/callback`. Use the exact URI returned by the current login flow; do not substitute
`localhost` or edit callback/state fields. Earlier builds used a different loopback hostname, so update the
worker if its generated authorization still requests `localhost`. This path is source-checked and covered by
callback validation tests; this credential-management page does not itself perform a live authenticated login.

See the official [Sign in with ChatGPT overview](https://developers.openai.com/siwc/token-sharing-open-source)
and [self-hosted VM guidance](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)
for current registration, host identity and remote-host requirements. Their protected credential-transfer
procedure is not a generic instruction to clone this worker's owner-managed refresh store.

## Claude community compatibility

Official Claude Code documents `claude setup-token` as a Claude Code authentication flow. It is not an
Anthropic API-key retrieval command for this form. See [Claude Code authentication](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token).
The vendor's [current authentication and credential-use restrictions](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)
distinguish native Claude applications from third-party integrations. Review those restrictions before
choosing a community adapter. The compatibility below records what the pinned packages implement; it is
not a claim that vendor terms permit a particular deployment or that Anthropic endorses the integration.

Supported profiles are `pi-anthropic-oauth@0.3.11`, `pi-anthropic-oauth@0.3.6` and `@gotgenes/pi-anthropic-auth@3.4.3`. These are
operator-selected community extensions, with tested compatibility at their pinned versions. This is not a
claim of vendor endorsement, and trusted extension code still executes inside the existing process boundary.

A Claude connection uses provider `anthropic`, one of those exact adapter identifiers, and the absolute
prepared package `root` and SHA-256 `digest`. The root must be under the global overlay's `packages/` directory.
Declare exactly one selected profile in `pi-packages.json`, for example:

```json
{
  "packages": [
    { "name": "pi-anthropic-oauth", "version": "0.3.11", "dir": "claude-oauth" }
  ]
}
```

```sh
pi-dispatch import-pi --with-packages
```

For each supported exact profile, staging verifies published source bytes, applies the declared compatibility
adaptations and prints `reviewed subscription adapter` followed by the adapter and tree digest. Copy that digest
into the reviewed connection policy. Use the active directory recorded for this package in `pi-global/packages/packages.json`,
including its version and unique suffix. An older prepared directory can still exist without being active. Primary staging overrides its upstream SDK range to exactly
`@anthropic-ai/sdk@0.124.0`. Every runtime dependency is included in the prepared-tree digest. Restaging or
editing the package invalidates its prior digest and requires the policy to be checked again.

The Claude connection row can then be:

```json
{
  "id": "claude-main",
  "provider": "anthropic",
  "adapter": "pi-anthropic-oauth@0.3.11",
  "ownerHost": "worker-one",
  "root": "/absolute/deployment/pi-global/packages/claude-oauth--0.3.11--ACTUAL_SUFFIX",
  "digest": "replace-with-the-64-character-lowercase-digest-printed-by-staging",
  "quotaWindows": ["five-hour", "seven-day"]
}
```

Put the row in `connections`, bind `"anthropic": "claude-main"`, then run `pi-dispatch auth login claude-main`.
The example digest is a placeholder; the policy accepts only the actual lowercase SHA-256 value. Avoid loading
multiple Claude profiles or another extension that replaces the same provider.

The host can identify competing reviewed Claude profiles from the staged manifest without executing them.
It refuses that known conflict as `auth-adapter-conflicting` before quota claims, credential renewal, token mint
or clone. Keep exactly one reviewed Claude profile staged. An arbitrary trusted extension factory can reveal
a conflicting provider registration only when it executes; the runner checks that registration before the
first provider request. The final snapshot validation rechecks the current stage root, digest and known
conflicts. A stage change racing admission prevents container start and retries as infrastructure with the
ordinary reservation refund.

**Every job on the login loads its package, and a job without packages loads that one alone.** That goes for an automation with
`"packages": false` and for pi's own small jobs: a look at the goals, a draft, a council, a review before a merge. The digest
is checked as for any other job. An automation that names the package in `run.excludeExtensions` is refused (`auth-adapter-disabled`). A small job on
any login needs a job image with [`loginAlone`](job-image.md): `pi-dispatch doctor` and Goals say when a machine has an older one.

**A job that also asks a decision model needs an API key for all it asks.** No login offers such a model, and one job never mixes a login with a key. So with a login as
the main model the grouping of questions and a drafted answer are refused, as are a watch rule, a council and a dispatcher that have a decision model of their own
([`auth-mixed-billing`](reasons.md#auth-mixed-billing), or `auth-capability-unsupported` where the decision model is of the login's own provider). A watch rule or a council without one runs on the login.

Primary uses its own OAuth lifecycle and transport. Secondary delegates authentication to pi and shapes its
builtin Anthropic transport. The adaptations preserve final-request model/cost checks, failed-response
observation, cancellation and cache accounting. Unadapted packages, altered dependency trees, conflicting
provider overrides and disabled required packages refuse before provider dispatch.

Claude calls through the admitted root runtime and its shared runtime children retain these guards. An
independent legacy `pi-ai` compatibility call to Anthropic is unsupported and refuses before dispatch; only
the root runtime's own internal reentry is accepted. Creating a fresh runtime without the admitted adapter
also refuses. Loading a supported package does not authorize every independent extension call path.

Claude quota/profile observations use the selected community route's bounded usage interface. Missing,
incomplete or unavailable fields stay unknown. The worker does not scrape `/usage` command output or infer a
physical model from a provider display name.

**A limit stops only the models it is for.** pi-dispatch has one list of the limits that are for a family of models. It has one line:

| Limit | As the reading names it | The models it is for |
|---|---|---|
| Fable, the week | `weekly_scoped`, group `weekly`, model `{ id: null, display_name: "Fable" }`, `surface: null` | every `anthropic/claude-fable-*` |

Anthropic documents that a Fable week is up to half of the plan's week, and that
[you go on with another Claude model](https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan) after it. So a full Fable week stops the
Fable models, and every other Claude model is judged by the 5 hours and the week alone: at a start, for the reserve and in a pool. The limits of the whole plan
stop every model.

**A limit that is not in the list stops the whole login.** So does one with a field that nobody here has reviewed: it may be for any model. It stands under the name its provider gives it, and
Subscriptions says why everything waits. If the provider refuses a model that the list lets go on, the login is read again before the next start.

Every model in the job's finite allowlist is checked separately. Reset times
with up to nine fractional-second digits are retained and rounded up to milliseconds, never released early.

A measured Claude HTTP 429 requires a fresh bounded usage observation before another paid admission. The
worker first invalidates cached availability and paid-overage facts across this connection's models. It does
not label an ordinary provider throttle as plan exhaustion. A failed usage read leaves the fresh observation
required, and an older in-flight response cannot clear a newer invalidation.

### When the usage cannot be read

Before a job starts on a Claude plan, the worker may have to read how much of the plan is used. When the provider does
not answer, answers with an error that passes (429 or 5xx), or answers something unreadable, the job waits. It uses no
attempt and spends nothing. The console says that the plan's usage could not be read, and names the connection.

- The worker asks again after a minute, then less often, at most every five minutes.
- After six hours the job ends with [`subscription-usage-unread`](reasons.md#subscription-usage-unread). Between two
  questions at most ten minutes count, so a worker that was off for a day does not use the hours up, and one that is
  busy and asks late still gets there. The hours start again only when the usage was read.
- A job that goes on from a [checkpoint](durable-runs.md) does not end this way. It keeps waiting, with its checkpoint,
  until the deadline every such job has.
- A job that waits can be cancelled as any other.
- A login that is signed out by then keeps the job waiting for a person's sign-in, for up to seven days.
- A connection that changed, and a refusal of the provider's while the sign-in still stands, do not pass by themselves. For those
  the job is tried again as for any other start that failed, and then ends.

When upgrading an existing connection, upgrade both the worker and job image before selecting 0.3.11,
then stage it and update the connection’s adapter, active root and digest together. The credential store
matches the exact adapter identifier: changing the policy alone requires `pi-dispatch auth login claude-main`
before jobs can use it. Existing 0.3.6 and secondary receipts remain valid; they do not require restaging
merely because the worker now supports another profile.

## Google AI Ultra plan

pi signs in to a Google AI Ultra plan (since 1.9.0): provider `google-ai-ultra`, five Gemini models at pi 1.11.0
(`gemini-helium`, the plan's default in pi since 1.11.0, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon` and
`gemini-3.5-flash-lite`) on one monthly allowance. A connection signs the plan in
on its owner host, and the host renews its access token there when a job needs it. Upgrade every host and the
console before you add the row, and the job image with them before a job uses it
([upgrading](upgrading.md#the-google-ai-ultra-plan-as-a-subscription-connection-1397)).

With your own Google client:

```json
{
  "version": 1,
  "connections": [
    {
      "id": "ultra-main",
      "provider": "google-ai-ultra",
      "adapter": "google-ai-ultra",
      "ownerHost": "worker-one",
      "client": { "id": "<your client id>.apps.googleusercontent.com", "secret": "<your client secret>" },
      "acceptsGoogleUnpaidServicesTerms": true
    }
  ],
  "bindings": { "google-ai-ultra": "ultra-main" }
}
```

With pi's client, the row says `"client": "pi"` instead.

### Jobs and residents on the plan

A job or a resident whose model is `google-ai-ultra/<one of the four>` runs on the connection, as a ChatGPT one does:
it gets the access token alone, in `PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN`, and the host renews it while the job runs
([job limits](job-limits.md#credentials-that-expire-while-a-job-runs)). Unlike a ChatGPT token, the runner reads it
once and takes it out of its environment, so no command or tool the job starts holds it: the plan is reached only
through pi's model calls, under the job's model list and its lease. A trigger names the plan's models in its
`models` list, as any subscription job must:

```json
{ "run": { "provider": "google-ai-ultra", "model": "gemini-4-hydrogen", "models": ["google-ai-ultra/gemini-4-hydrogen", "google-ai-ultra/gemini-3.5-flash-lite"] } }
```

- **The job image** must declare `googleAiUltraAuth`, with `subscriptionLease` and `credentialRefresh`
  ([job image](job-image.md)). Its runner sends the token as the one `Authorization: Bearer` header of each request,
  takes off any Google API key or billing project header (`x-goog-api-key`, `x-goog-user-project`, from `models.json`
  too), refuses a caller's own, and stops before the token or the job's lease runs out. An older image is refused before
  anything is spent (`job-image-subscription-auth-unsupported` for a job, `image-capability` for a resident).
- **Only the plan's models.** Any other model on the connection is refused before it starts,
  `auth-model-not-offered`; `pi-dispatch doctor` names each such model where the triggers file names it, with the ones
  the connection offers. Setup suggests
  `gemini-4-hydrogen` for the strong role and `gemini-3.5-flash-lite` for the cheap one.
- **The subscription allowance counts the plan at the Gemini API list price** (#1397). pi prices the plan's models at
  $0, so pi-dispatch counts each plan call at the Gemini API list price of the same model: a call on
  `google-ai-ultra/gemini-4-hydrogen` costs what `google/gemini-4-hydrogen` would for the tokens it reported, cache
  reads included, at the prices of the pi release in the image. The plan still bills nothing per call, so the cost cap
  and the dollar windows count none of it, but `run.maxSubscriptionUsd` holds a plan job as it holds a ChatGPT or
  Claude one, and a resident's `dayHoldUsd` bounds the plan's calls the same way. A plan model the Gemini API has no
  priced twin for cannot be counted, so under an allowance its call is refused before it is sent rather than counted
  as free (none of the four at the pinned pi). Without an allowance a job on the plan is bounded by the plan's quota and
  its turn and time limits (`run.maxTurns`, `run.maxMinutes`), as any notional job is
  ([below](#the-cost-cap-and-the-dollar-windows), [costs](costs.md#the-google-ai-ultra-plan-at-the-gemini-api-list-price)).
  The run page names the basis: "at the Gemini API list price".
- **No decisions.** A decision role (`models.classify`, a watch, a question group, an answer draft) cannot run on the
  plan, as on ChatGPT.
- **Egress.** Under an egress policy, `egress-allowlist.conf` needs `generativelanguage.googleapis.com`, the plan's
  endpoint ([egress](egress.md)). Google's token endpoint is the owner host's alone; no job reaches it.
- **A pi child** that a job's own tool starts on the plan is refused before it sends anything: unlike a ChatGPT child, it
  holds no sign-in pi can use. A role child (the `subagent` tool) and the Assistant run inside the runner and work.

### Which client signs in

`client` names the Google OAuth client the sign-in uses. It is required, and there is no default: a row without it, or
with anything else, refuses the file as `auth-policy-google-client`.

- **Your own** (`{ "id", "secret" }`): an OAuth client of type Desktop app in a Google Cloud project of yours. The id ends
  in `.apps.googleusercontent.com`; the secret is the one Google shows with it. This is the one to use where you can.
- **pi's** (`"pi"`): the Desktop client pi itself signs in with. pi says Google approved that client for pi only, and
  that other apps must register their own. pi-dispatch runs pi, but whether Google accepts pi's client when pi-dispatch
  signs in is not known, and Google may refuse or end it later
  ([OQ-064](../specs/open-questions.md#oq-064-what-only-a-live-google-ai-ultra-account-shows)).

A Desktop client's secret is not secret by design (Google treats an installed app's secret as public), but it stays on
the owner host all the same: it is never in a status, a log line, Valkey or the console. Keep the connections file
private as for any connection. A grant belongs to the client it was issued to: change `client` on a signed-in connection
and it reads `reauth-required`, nothing is sent to Google, and someone signs in again. A new secret for the same client
id keeps the grant.

### Google's Unpaid Services terms

`acceptsGoogleUnpaidServicesTerms: true` is required. Requests on the plan follow Google's
[Unpaid Services terms](https://ai.google.dev/gemini-api/terms#unpaid-services): Google may log and review prompts and
responses, and on this plan those are what your jobs send, the code and issues they read included. The field says you
accept that for this connection. Without it, or with any value but `true`, the file is refused as
`auth-policy-unpaid-terms`. Every sign-in shows the same notice before Google's link.

A Google row takes no `root`, `digest`, `quotaWindows` or `extraUsageCreditMicros`, and no other row takes `client` or
`acceptsGoogleUnpaidServicesTerms`. A refused row refuses the whole file, so every binding on that host stops until it is
fixed: run `pi-dispatch auth status` after you edit the file.

### Signing in

On the owner host, from the deployment directory:

```sh
./node_modules/.bin/pi-dispatch auth login ultra-main
```

The command prints Google's notice and the terms' link first, then Google's sign-in link, and opens that in a browser on
the host. The sign-in comes back to a free port on 127.0.0.1 there (`http://127.0.0.1:<port>/oauth2callback`), a new
port each time, so no tunnel is set up. With the browser on another computer, the page it ends on does not load: copy
the whole address from its address bar and paste it into the terminal. From the console, **Sign in** on the
connection's card does the same on the owner host: the box shows Google's notice and its link, then Google's sign-in
page, and asks for the address the browser ended on.

The sign-in checks what pi checks: the state, the ID token's issuer, audience, expiry and nonce, and that Google granted
the plan's scope (`auth-permission-missing` otherwise). It keeps no account name or id, only [a mark it can compare](#signing-in-again-before-it-ends).

### The weekly sign-in

Under **Settings > Connections > Subscriptions**, the login's card shows which client the owner
host uses (pi's or your own, never its id or secret), whether the connection accepts Google's terms, and the same notice
and link as sign-in. **Sign-in ends** gives the end that Google named at the sign-in or at the last renewal. Until it named one,
it gives the expected last day: 7 days after the person signed in, not after the last token refresh. [Sign in again before then](#signing-in-again-before-it-ends). An older worker or a missing owner report leaves these facts
unpublished. The console never guesses the date from **Access token expiry**.

The date is a reminder, not a check with Google. Once it has passed, **Sign-in ends** is marked for attention. An end that Google named reads
"Ended at 11:15 UTC", and the host asks Google within a minute or two. An expected one reads "Expected to end 31 Oct, and still works", and the host asks
within the hour, also when no job needs it. The card stays **Signed in** until Google refuses a renewal. A login whose end Google did not name
yet is renewed once by itself when its first access token is over, an hour or two after the sign-in, to learn it. Until the sign-in ends the owner host renews the access token whenever a
job needs a fresh one, signing every renewal with a key made at sign-in that never leaves the host's store (DPoP). The
access token lives an hour, so between jobs the console shows it expired, as expected, and the connection stays signed
in; the token is renewed when a job next needs it. When Google reports that the grant ended, the connection reads
`reauth-required`, and someone signs in again. A renewal Google refuses as
`invalid_client` (a wrong or deleted secret of your own client) is `auth-client-invalid`: the connection keeps its grant,
and the row's `client` is what to fix. A renewal Google refuses for any other reason, or that gets no answer, keeps the
connection, and the next renewal asks again: Google does not replace the refresh token on a renewal, so none is lost. **Sign out** clears the host's store but does
not end the grant at Google, which ends by itself within the week, or at once from your Google account's third-party access
page.

The refresh token, its key and the client secret stay in the owner host's private store and connections file; a job
gets only the access token. What only a live account shows (the exact week, Google's error
answers, its quota answers, whether pi's client is accepted), and what of it is measured so far, is in
[OQ-064](../specs/open-questions.md#oq-064-what-only-a-live-google-ai-ultra-account-shows).

### The plan's monthly allowance

The plan models share a [third-party coding allowance](https://ai.dev/connect) separate from the Gemini app's
usage meters. What makes a job wait, this adapter learns from Google's refusals alone. How much of the month is used is
[read for showing it](#how-full-each-plan-is), from the address Google gives for other apps. A live account confirmed
that read for a month that was used up, and not yet for one in use. An answer in another shape shows as "not known" (one with a field pi-dispatch does not know in place of the share, or with a share above 0 and up to 1, which may
be a fraction), and neither a full month nor a read that fails holds a job. A quota id or the exact monthly
third-party allowance sentence at the start of Google's measured error identifies that limit. A short retry
hint by itself cannot reopen the plan. A zero quota value still takes priority.

- **The allowance is used up.** The job ends with `providerFailure.kind` `quota-exhausted` and the code
  `plan_allowance_exhausted`, and the whole connection waits: every job on any of the four models is held as
  `subscription-quota`. It waits until the reset Google gives with the refusal (a `Retry-After` of five minutes or
  more, up to 32 days). With no reset, one job retests the connection six hours later: if Google refuses it again, the
  next retest is six hours after that; once Google answers it, every job may use the connection again. `auth status`
  shows the retest as `retestAt`, and `pi-dispatch auth trial <connection>` lets one job try sooner.
- **A model your plan does not include.** Google answers a call on it with a quota of 0. That model alone cools down
  for six hours, a fallback runs if the trigger has one, and the connection stays open for the plan's other models.
- **A per-minute limit.** The model waits until Google's retry delay or `Retry-After`, at most six hours; with neither,
  that model cools down for six hours. Nothing else changes.

The pages show the allowance as **Month**, with its reset or its retest, and no 5 hours or week, which the plan does not have. Google calls the
plan in other apps a pilot that runs until 9 January 2027: Home, System and Models say so from two weeks before, and what uses the plan. Which quota names and wait times Google
really sends is not measured
([OQ-064](../specs/open-questions.md#oq-064-what-only-a-live-google-ai-ultra-account-shows)).

## Quota admission

Five-hour and seven-day monitoring preferences default to both and choose which limits [every page shows](#how-full-each-plan-is) (a Google AI
Ultra connection has neither window: its quota is the plan's monthly allowance,
[above](#the-plans-monthly-allowance)).
Available or unknown unselected account windows are left out there. Every known exhausted window, and one at the login's reserve,
remains visible and mandatory at pickup, including windows outside that focus; scoped and other provider
windows remain visible because they are not independently selectable. The preferences do not authorize
spending against any observed exhausted applicable window. The connection, its private stable account group and application bucket
share evidence across jobs and physical models. Independently linked connections are not automatically
deduplicated as the same vendor account.

**A plan without a 5-hour limit.** Some plans have only a weekly or a monthly limit. The worker goes by the limits the plan has:
the console shows no 5-hour bar, and the reserve and the next login look at the others. A limit counts as one the plan does not
have only where the provider's reading names it with nothing in it, beside another limit that was read. Where it is missing or
damaged it says "not known", and such a reading opens nothing that was closed. A limit that was met stays closed until its reset,
whatever a later reading leaves out. One whose reset is not known opens once a reading
shows room in that limit.

Available observations become stale after five minutes. Initial or stale unknown quota can pass ordinary
admission, subject to authentication, paid-overage policy and every other gate. Unknown does not mean remaining
capacity. A known exhausted window blocks through its full observed reset, including a whole week; the separate
six-hour physical model cooldown does not shorten it. All applicable exhausted windows must clear.

An exhausted window without a reset has no guessed timeout. Newer authoritative usage evidence can clear it;
partial, missing or older evidence cannot. When the exhaustion came from a provider's refusal (a ChatGPT usage
limit names no reset, and so may the Google AI Ultra plan's monthly allowance), the connection is retested by one job
six hours after the newest refusal: `auth status`
shows that instant as `retestAt`. Exactly one pickup across the fleet claims the retest. If it meets the limit
again, the next retest is six hours after that refusal; so it is after a rate limit or any other provider's quota
stop, which settle nothing. If the provider answered it (a verified exit 0, 1 or 2 after at least one call on that
provider returned output, and no quota or rate-limit failure ended it, so an overload or a policy stop later in the
run still counts), the refusal is cleared and every job may use the connection again. If the run provably never
called that provider (a policy stop before its first call, say, and an exit line whose usage rules the provider
out), the retest is given back and the next pickup tries again at once, and so it is for a retest whose container
never started or that was refused before its container. Otherwise (calls that returned nothing, a usage record that
cannot rule the provider out) the next retest is six hours after it started. Exhaustion read from a usage window (Claude's) and exhaustion with a known
reset are never retested. Refresh observations on the owner:

```sh
pi-dispatch auth usage claude-main
```

If reset information remains unavailable, a person may authorize one normally budgeted trial:

```sh
pi-dispatch auth trial claude-main
```

The command starts no job and does not clear exhaustion; the job that claims the trial clears a provider's
refusal the same way a retest does, once the provider answered it, and a job that never called the provider (its
container never started, say) leaves the trial for the next pickup. Candidate inspection consumes nothing. Only selected
admission claims the trial atomically for one durable attempt; another attempt cannot use it while that one holds it,
and gets it only when that attempt gave it back unasked. A known reset,
newer evidence or stale state prevents the corresponding stale trial grant. The trial bypasses no model,
credential, replay, recovery, count, token or dollar check.

## A limit while a job runs

A plan can run out while a job works. What happens then depends on what the job did:

- **The job used no tool yet**: it is tried again, and waits for the plan if that is full.
- **The job used its tools, or an agent it started may have**: the job is not started again from
  the beginning, since that could push, comment or deploy twice. That also holds when the plan shows room right after: the
  session has asked again by itself before the job ended. With `run.recover` on its trigger it goes on from its
  last checkpoint, and waits for the plan at no cost ([durable runs](durable-runs.md)). Without it the job ends as
  [`subscription-limit-after-tools`](reasons.md#subscription-limit-after-tools), and its record keeps what it cost.
- **Someone signed in to the connection again meanwhile**: the worker cannot tell whether that is the same account, so the
  new sign-in says nothing of the limit the job met. A job that used its tools ends as above.

Signing in again stops nothing by itself: a job or a resident that runs goes on with the new sign-in. After you signed a login out, another account can take its
place. Where its machine can tell, a job that ran on the first account gets no new token and ends as `credential-expired`. Where it cannot, the rest of the work
counts on the new account's plan.

ChatGPT sometimes says in words alone that a plan is full ("The ChatGPT user has reached their Subscription Sharing usage
limit. ..."). That counts as any other limit. Its model rests until the reset the worker knows, or for an hour. A job with a
pool that had used nothing yet draws another model at once and loses no attempt.

## Quota reserve

One long job can use the rest of an account's seven-day window and stop every job until it resets. A quota reserve
keeps the top of a Claude window for the work you choose. Set it on the host that owns the connection:

```sh
PI_QUOTA_RESERVE_PERCENT=85
```

It is a whole percent from 1 to 99; unset (the default) is off, and any other value stops the worker at boot. It is
read from the environment only, and only by the owner host, so set it on every host that owns a Claude connection.

When a window the job's Claude model is checked against stands at or above the reserve, only jobs whose trigger sets
`run.quotaReserve: true` start ([triggers](triggers.md#using-the-subscription-quota-reserve)). Every other job waits.
It is not refused: it waits, at no cost, with the reason `subscription-reserve` in the System page's In line ("The
subscription account is at or above its quota reserve"), and asks again at the window's reset or after five minutes,
whichever is sooner. When a random pool's or a fallback list's choice of model finds every candidate held, the job
asks again after a minute instead (for a random pool, at a reset that comes sooner). In line names a reset: the
latest reset of the windows holding the job, when every one of them has one; or, when a random pool's or a fallback
list's choice found every candidate held, the earliest reset any blocked candidate knows, while the reason stays the
first blocked candidate's. A job of a trigger you mark in the meantime starts at its next ask.

The owner host's worker reads `run.quotaReserve` from its own triggers file (`PI_TRIGGERS_FILE`, else
`./triggers.json` where the worker runs), when the reserve would hold a job. So that host needs the file: where it is
missing, does not load or was written by a newer pi-dispatch, no trigger can use the reserve and every job waits above
it. A job with no trigger never passes the reserve either: an ad hoc `pi-dispatch run` job, a job a run chains through
its outbox, a watch investigation and an answer draft always wait above it.

- A reading counts only with a measured percentage. Usage only grows inside a window until it resets, so a reading at or
  above the reserve counts until its reset even when it is older than five minutes. A reading with no reset time counts
  only while it is fresh; an older one is read again before a job starts.
- Unknown usage never holds a job. Neither does a ChatGPT connection: it publishes no percentages, so the reserve does
  not apply to it.
- A window at 100% is exhausted, and its own wait applies first ([quota admission](#quota-admission)), marked trigger or
  not. The one exception is a connection authorized for [paid extra usage](#paid-extra-usage) whose extra usage is
  enabled: where neither a credit nor a next login can carry the job, admission lets it past an exhausted window to spend that money, and the reserve then
  holds every unmarked job, so only jobs of marked triggers start on it.
- The windows are the ones admission counts for the job's model: a Fable week that reached the reserve holds the Fable models, and
  [no other](#claude-community-compatibility).
- In a random model pool, the first draw passes over a Claude candidate the reserve holds, as it passes over an
  exhausted one, and may draw another candidate. A job that has already drawn its model waits.
- An auxiliary Claude model the reserve holds holds the whole job, as an exhausted one does, unless the job may
  [go without it](#a-helper-whose-plan-is-full).

`pi-dispatch doctor` names the triggers file the worker reads the flag from and how many triggers set it, and warns
when the file cannot be used. It then prints a line for each connection the host owns, comparing its windows with the
reserve. `pi-dispatch auth status` prints the reserve as `reservePercent` on each Claude connection the host owns. The
Models page shows it, marks each window that holds jobs, and says so in the connection's badge and Pickup line. A host
from before this release publishes no reserve and holds no job on one.

## A helper whose plan is full

A job can have helpers: the models in its `run.auxiliaryModels`. By default one helper without room holds the whole job,
though the job's own model has room. Name the helpers your jobs can do without, for a whole machine:

```sh
PI_OPTIONAL_MODELS=openai/gpt-5.5,google-ai-ultra/gemini-4-neon
```

or for one automation with [`run.optionalModels`](triggers.md#a-helper-a-job-may-go-without), which counts instead of the
machine's list where it is set. The list is exact `provider/model` names without spaces, read from the environment only,
by the host that owns the login. A bad list stops the worker at boot, and doctor names it.

- **Before a job starts**, a named helper whose plan is used up, at its reserve, or signed out is left out of that
  attempt. The container does not get the model or its sign-in. The next attempt asks again, so a helper with room is back.
- It is left out before a credit or paid extra usage is spent on it, also where the job's own model goes on with one of them.
- **While a job runs**, a named helper's sign-in that ends and cannot be renewed no longer stops the job. A
  sign-in that the job's own model, or a helper you did not name, also uses still stops it.
- **A call to a helper the run goes without** is refused with the reason, and the job goes on. This needs a job image of
  5.10.0 or later: an older one ends the run as `model-not-allowed`.
- Never left out: the job's own model, its fallbacks, what a pool can draw, and the model for its decisions and answers. A
  council never goes without one of its models.
- A login that is missing, unknown or wrongly set up still refuses the job: that is a mistake to repair.
- A job started by hand without an automation, and one that a run chains, have no list of their own, so the machine's counts.
- An always-on automation has no helpers, so nothing changes for it.
- The run page says which helper a run went without and why, and the preview on an automation's page says it before a start.
  The worker logs `auxiliary_model_omitted`, and `helper_login_ended` for one that ended during the run.

## Paid extra usage

Claude `extra_usage` that is enabled or unknown refuses by default. To authorize paid overage explicitly, put a
positive safe-integer `extraUsageCreditMicros` on that connection and set a per-job dollar cap no larger than
it. For example, `250000` is a conservative model-cost ceiling of 0.25 USD per job, not 250000 provider credits.
Deployment and scoped dollar windows still apply. Authorization never silently changes the bound account.
A job starts on it last: only when its plan is full, no included credit can carry it and no next login has room
([what goes first](#the-credit-that-comes-with-a-plan)).

On Subscriptions, **Set paid extra usage** on the login's card takes the dollars a job may cost and your word that this can be on your bill. On its
machine that is `pi-dispatch auth extra CONNECTION --usd <amount> --on-my-bill`, and `auth extra-stop` turns it off. A Google login has none. The preview says:

- every call on the login then counts for a job's dollar limit and for the deployment's, also the calls inside the plan;
- a job with no dollar limit, or a higher one, does not start on it. It names the automations that this stops, watch rules that investigate and learning automations too;
- a run at work goes on, but its sign-in is not renewed after the change. A long one can end early, and one that is tried again can be refused
  ([`auth-binding-changed`](reasons.md#auth-binding-changed)). The same is so when you turn it off. Best is a moment when none is at work.

The same field declares ChatGPT purchased credits. A ChatGPT account with purchased credits can be billed for calls
past its plan, and a connection without the field counts none of its calls ([below](#the-cost-cap-and-the-dollar-windows)).
Put `extraUsageCreditMicros` on the `openai-chatgpt` connection, with a per-job dollar cap no larger than it, and
every call on it counts against the job's cost cap and the dollar windows, as on a Claude connection with paid extra
usage; a job whose cap is above the credit, or that runs with no cap, is refused before it spends
(`auth-credit-cap-required`). The field does not let a job past a used-up window: ChatGPT publishes no extra-usage
state, so a job waits for the reset of a window the provider reported used up, with the field or without it.
`pi-dispatch doctor` prints a line for each ChatGPT connection the host owns without the field, saying its calls are
notional and how to keep purchased credits counted.

## The cost cap and the dollar windows

A connection without `extraUsageCreditMicros` (no Claude paid extra usage, no ChatGPT purchased credits declared) is
taken to bill nothing per call, so its calls are notional: the per-job cost cap (`maxCostUsd`) does not count them, and they leave every dollar window, a
`model:<provider>/<model>` row of `scoped-limits.json` included. The run record still prices them at list price, in
`tokens.cost`, with that part as `tokens.costNotional`, and `notionalProviders` names the providers. What bounds such
a job is the account's quota, checked before the job starts, the job's turn and time limits (`run.maxTurns`,
`run.maxMinutes`) and, when its trigger sets one, a list-price allowance (below). A job whose every model is on such a
connection reserves nothing in the dollar windows and `pi-dispatch doctor` warns when a trigger's own
`run.maxCostUsd` bounds nothing on that host.

**A list-price allowance.** A trigger's `run.maxSubscriptionUsd` limits the list price of a job's notional calls,
on every subscription connection alike, whatever its adapter: the runner checks the `tokens.costNotional` the calls so far settled at
before each subscription call and refuses the call once it is at or above the allowance, which stops the run as
`subscription-allowance`. It holds nothing for a call still running, so the calls in flight when it is reached finish
and count, and a job can end above it by what they cost. It never counts a call that can be billed, which the cap
still bounds. Without it a subscription job has no dollar limit; there is no deployment-wide allowance. A job with one
needs a job image that declares `subscriptionAllowance`, or it is refused before it spends
(`job-image-subscription-allowance-unsupported`). A subscription call whose cost cannot be read stops the run at the
next one; a model priced at zero is not bounded by it. A Google AI Ultra plan call is counted at the Gemini API list
price of the same model, since pi prices the plan at $0 ([above](#jobs-and-residents-on-the-plan)). It is a budget at list price for each attempt (a recovery or a
retry starts again at 0, as the cap does), not a share of the account's
quota: the five-hour and seven-day windows are the account's, shared by every job on it. See
[triggers.md](triggers.md#a-subscription-allowance-per-job).

A connection WITH paid extra usage, or with ChatGPT purchased credits declared, keeps counting every call against the
cap and the windows: any of its calls may be billed, and nothing tells which, so the case in issue #1008 (a long
subscription job stopped at the cap over list prices) can still happen there. A ChatGPT account with purchased
credits whose connection does not declare them is notional like any other connection without the field, so its calls
past the plan are billed while the cap and the dollar windows count none of them: declare them
([paid extra usage](#paid-extra-usage)). One residual is
known, where a call can be billed with no dollar bound that before this release was capped at list price: a Claude
connection is admitted only while extra usage is known to be off, so if extra usage is turned on at the provider while
a job runs, with no `extraUsageCreditMicros` edit, that job's calls past the quota are billed as extra usage and
nothing caps them.

The job image decides whether a call is counted, and it trusts the worker's mark only with the subscription's
adapter admitted and a model list in force. A pi child process that holds an admission of its own (below) has its calls
on that subscription counted the same way, by the job's runner, from its own verified entries. An image from before this release counts every
subscription call against the cap, as before, and a worker from before it never marks a connection, so its jobs count
every call too. See [the upgrade guide](upgrading.md) and [what the cap counts](costs.md#what-the-cap-counts).

Provider `used_credits` and `monthly_limit` retain their own currency and decimal scale; missing units are
unknown. Quota percentages, vendor credit counters, API-equivalent model costs and flat subscription prices
are separate observations. `subscriptions.json` remains analytics-only and changes no authentication or
routing. See [Spend accounting](costs.md) and [model failover](model-failover.md).

## Supported jobs and visibility

Subscription jobs require a finite reviewed `models` list. Community Claude requires its verified staged
package to remain enabled. Compaction and child sessions sharing the admitted root runtime retain its
provider/model/account policy. The job's `subagent` tool ([model roles](model-roles.md#on-a-subscription)) is such a
child: on a subscription, a role child whose model is on the subscription runs inside the runner, on the admitted
runtime, with pi's built-in tools and the job's skills but no extension tools, and its calls are checked and counted
as the job's own. A separate pi process that the job starts, a staged package's own child among them, holds an
admission of its own: the child meter, which the job image loads first in every pi child, verifies the subscription's
entries and the approved adapter's content, loads that adapter right after itself, refuses any other registration of
the provider and seals it once the child's session exists, as the job's runner does. Its calls then reach the
subscription with the access token, pass the job's model list, and count as the job's own subscription calls: notional
with no paid extra usage, against the subscription allowance, and never against the cost cap. A child whose admission
cannot be established (the adapter missing or not the approved one, a second registration of the provider) has every
subscription call refused before it is sent, and the job stops as `model-not-allowed`, as before. A Node process that
loads pi as a library, with no pi session of its own, holds no admission and is refused. A fresh runtime without the
admitted adapter also refuses. An image from before this release (no `subscriptionChildren`) refuses every such
child's subscription call, as before; nothing is spent on it. An image from before this release starts every role child as a separate process,
so a subscription job with a role map is refused on it before it spends (`job-image-subscription-roles-unsupported`).
A Google AI Ultra plan's child process holds no sign-in pi can use, so its calls are refused before they are sent
([above](#jobs-and-residents-on-the-plan)).
Unsupported endpoint/API combinations, OpenAI and Google AI Ultra classifier roles, OpenShell venues and subscription
canaries refuse before spending. A resurrected sandbox remains credential-free.
Recovery retains its checkpoint's physical model and rechecks current authentication and policy.

Connections shows the configured owner, selected profile, compatibility, credential state and expiry.
Models shows typed quota windows, observation age, exhausted/unknown state, paid-overage facts and a published
quota reserve. Both say what the paid overage credit bounds (issue #1008): with none, the connection's calls bill
nothing and the job cap and the dollar windows do not count them; with one, every call counts against both and the job's
cap may not exceed it. Operator terminal commands are offered where applicable; viewers receive no credential management
controls. Missing host publication remains unknown. Raw credentials, account/profile identities and provider errors are absent
from both browser and machine projections.

The behavioral contracts are `REQ-SUBSCRIPTION-AUTHENTICATION`, `DES-HOST-OWNED-SUBSCRIPTION-AUTH`,
`INT-AUTH-CONNECTIONS-FILE-CONTRACT`, `INT-SUBSCRIPTION-CREDENTIAL-STORE` and `INT-SUBSCRIPTION-QUOTA-KEY`.
