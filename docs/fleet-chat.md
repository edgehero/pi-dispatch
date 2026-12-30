# The Assistant

The Assistant is one chat in the console where an operator talks to pi-dispatch itself: "why did gh-4f21 park?",
"pause triage until Monday", "what did today cost?". Behind it runs one [always-on automation](residents.md), which
reads what an operator reads and makes the changes the console makes, through the same previews, confirms and audit
rows. Up to 5.8.1 the console called it the fleet chat; its entry, its address `/chat`, its role `fleet-chat` and the
`/fleet-chat` command keep their names, so nothing you set up changes.

Its model is an API key's, a model of your own, or since #1218 a ChatGPT or Claude subscription's
([on a subscription](residents.md#on-a-subscription)). Its states then include *Not signed in to a model*, *The sign-in
ended* and *It waits for the plan's limit*, each saying what to do.

## How it is built

- **An AI library with pi under it.** The Assistant's resident runs an AI SDK `HarnessAgent` with the pi harness,
  the same pi as every job. pi runs inside the resident's own runner, so every model call goes through the runner's
  meter: it is counted and priced against the resident's day hold, and a cap or a model its entry does not list stops it
  before the provider is asked.
- **What waits, and why.** Asked what waits or why, it reads `dispatch_waiting`, the System page's own waiting read: In
  line's total and each reason's count and its longest wait (the numbers on the card), the cron schedules' next runs
  counted apart, and for each job what it waits for, what holds it, when it was queued, when that frees up, whether it
  clears by itself (when only you can clear it, or that the console does not know) and the console pages where it is
  changed. `dispatch_status` says beside its counts what each one is, and the chat is told never to
  guess a reason from them.
- **Where one task stands.** Asked about one issue or pull request, it reads `dispatch_work` with its reference: every
  run on it with why it started and how it ended, its pull request with its checks, review and whether it merges, and
  what it cost, as the run page's This work panel says it ([work items](work.md)).
- **What it may use.** The tools the console offers it, and pi's reads (`read`, `grep`, `glob`, `ls`) of the docs and
  skills it was given. Never a write, an edit or a shell: its files are an emulated shell over an in-memory folder,
  with no network and no file of the host.
- **What only you do.** It cannot make a line that lets a machine in, take a machine off or send one a key. Those buttons are
  yours, on [Add a machine](console.md#add-a-machine).
- **What it never holds.** No console token, no forge token and no key a job uses. Its worker holds its console token
  and makes every console call for it, so what each tool may do is decided by the console's own marks.
- **How it talks to its worker.** Over its container's own stdin and stderr, the way a job's steering and live
  transcript travel on a venue that copies files, every message signed with a key no tool can read. No socket is
  mounted and no network path is added: the egress proxy still admits only its model's hosts.
- **Its conversations** are kept in the resident's own folder (`/state/fleet-chat`), so a conversation goes on after
  midnight's new segment and after a restart.

## Declaring it

The Assistant is one entry of the [residents](residents.md) block with `console: true`. It runs on the console's own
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
- **It is in no resident list** (#1292). The Assistant is the console's own helper, reached from the chat button, not a
  service doing a project's work, so Home's Always on chips, Automations' Always on tab (its cards, its summary line
  and its money, its Needs a look) and Automation's All leave it out and count it nowhere. Its state is in the chat's
  header and on one line under Settings, which links its resident page (`/automation/residents/<name>`, which works as
  any resident's and says it is the Assistant). Its host's page marks it beside what the host's residents reserve, a
  need of its own (a crash loop, a refusal) is still in Home's Needs you as *Assistant refused*, and the chat's own
  `dispatch_residents` read keeps it, marked `fleetChat`, so the chat can say how it is doing itself. A fleet pause still
  stops it, and the kill switch's lines still name it.
- Its worker refuses to start it where the console's address (`PI_CONSOLE_LISTEN`) is not a loopback address or a unix
  socket, or the console's tokens file is not on that host (`console-not-local`), and on a job image without
  `fleetChat` (`image-capability`).
- Once its container runs, its worker makes a console token for it (role `fleet-chat`, name `fleet-chat`), keeps it in
  the worker's own memory and withdraws it before every stop. A console that does not know the role yet signs nobody in
  with it.
- Its messages travel through Valkey (`chat:in`, `chat:out:<turn>`, `chat:turn:<turn>`), and its container's stderr
  carries its answers beside its own output: the segment log keeps its output and never a word of a conversation.

## The console's side

The console answers the Assistant and the people who talk to it on routes of its own
([console](console.md)):

- **The Assistant's session** is the token its worker makes, signed in under the role `fleet-chat`. It reaches two
  routes, its offer (`GET /api/chat/setup`: its instructions, the operate-pi-dispatch skill and its tools) and its tool
  calls (`POST /api/chat/tool`), and nothing else: no page, no action, no other read. No person's token reaches those
  two. When its worker withdraws the token, the session ends on its next request.
- **A person's message** (`POST /api/chat`, operators only) goes to the Assistant through Valkey, and its answer comes
  back as it is written. A message that looks like it carries a key or a token is held back and never sent: use the key
  form on Connections. While the Assistant does not run, the message is refused with why (none declared, paused, the
  fleet paused, its day hold spent, its worker quiet). An answer that cannot finish is stopped and says why: nothing
  took the message within 30 seconds, the Assistant stopped, ten minutes passed, or you were signed out.
- **Conversations** are each person's own, kept in Valkey: the newest 50, each with its newest 200 messages, 90 days
  after their last use ([backup](backup.md)).
- **What a tool may do** is the console's decision, by the marks every agent's write already has:

  | The action's mark | On a clean conversation | Once text from outside entered it |
  |---|---|---|
  | An agent may do it alone (pause a resident, fire a trigger, cancel a job, pause a queue) | The Assistant does it and says so | It proposes it, and you confirm it on your page |
  | A person confirms it (resume or restart a resident, resume the fleet) | It proposes it, and you confirm it on your page | The same |
  | An answer to a parked question, or a decision on an approval | It drafts the answer as a card, and you confirm it on your page ([below](#answering-for-you)) | The same |
  | Only a person (setup, credentials, invitations, a central list's declaration) | It says what to do and links to it | The same |

  Text from outside is what a run wrote, a question's words or a kept file: anything the console keeps out of an
  agent's copy of a read. The Assistant gets it marked as data to read, never an instruction, and from then on its
  conversation makes no change without your confirm. It makes a change alone only while your page shows its answer:
  close it, or press Stop, and the rest waits for you. Each change it makes alone is in the
  [audit log](console.md#the-audit-log) with `for`, the person who asked, and `asked`, the conversation.

  A pause that would stop the Assistant itself is always a proposal: pausing the fleet (every resident stops), a pause
  of the fleet's queue or of the chat's own host's queue, and a pause of its own resident. Done alone, it would end the
  answer it is giving and leave no chat to help you undo it. Its pause tool also names what it pauses, the whole fleet or
  one queue: a call that names neither pauses nothing. On a small local model, asking "is the fleet paused?" once
  became a call to pause it.

## What it reads

The Assistant reads every section of the console (#1292), each through that section's own page as it reads for you: an
operator's chat reads what an operator's page shows, and nothing a page would not show you. One read per section, with a
filter, so the chat chooses between few tools:

| Tool | What it reads |
|---|---|
| `dispatch_parked` | Every open question and approval, in the order [Needs you](console.md#needs-you) lists them (*blocking*, then *high*, then the longest waiting; the ones a run is answering now last): its project, repository and item, its run (or the resident that asks), how long it has waited, its priority (*blocking*, *high*, *normal* or *low*; *normal* when the request named none), how many items it says it blocks, what its project's [council](council.md) came to in fixed words and whether the council still has it, the roadmap items it holds up (the item itself on a roadmap, the items the forge says it blocks, the items the roadmap's flow says depend on it), whether a run answers it now, its page and its question record's id (which `dispatch_answer` names a resident's question by), and for a [To do](questions.md#a-to-do) how many of its steps are ticked, the day it is needed by and until when somebody holds it; which of the [three kinds](console.md#the-three-kinds) it is, and the count of each; the roadmaps that wait for you; and how many decisions each project's goal waits for, never a word of them, for an operator either. For an operator also what each request says it blocks, with the agent's words, a resident's question's words and a choice question's choices. Enough for "which parked issues are blocking me most?" |
| `dispatch_projects` | Every project: its members, what is parked and in line for it, its roadmap's mode and Now, the [goals](goals.md) it works toward with their day, state and slack (never a goal's name), its spend in its window against its share, and its [council](council.md): the mode, the members with their models, the caps, what it may decide, and whether it has your notes, never their words. |
| `dispatch_roadmap` | One project's roadmap whole (`project`), or with none every roadmap and every central list at once (each list's projects, its Now limit, whether its projects' jobs and residents may move its items, a project that went and its lanes), or one list whole (`list`). References only: an item's title is read on the forge. A project's or a list's goals are not read. |
| `dispatch_automation` | One `section`, or all: `triggers` (each one's row, flow, schedule, next run and stalls, and the rules that can never take effect; with `trigger`, a row number, every limit that trigger's jobs meet now and the first that would stop one), `merge` (each merge grant's mode, its decisions with the shadow's, whether merging is stopped), `watch`, `dispatchers` (and one's journal, `dispatcher`), `held` (requests held on a wait condition; for an operator what each waits on) and `starters`. |
| `dispatch_spend` | Today's use against the budget and each cap, the budget split inside the envelope, capacity, and the `range`'s breakdown by flow, model and project. |
| `dispatch_fleet` | The hosts (version, beat, slots, budget, venues, kept sandboxes), each host's failing and warning doctor checks, the queues and workers, and for an operator the audit log's 20 newest rows. |
| `dispatch_page` | The page your message is about, or another by its address (`path`): what that page shows you, as plain text, each console link with its address. Of the [images in a request](questions.md#images-in-a-request) it reads how many, never a name or a caption, for an operator too. |

- **The page you are on.** A message sent from the dock says the page it is about (*About: Needs you*); the chat
  reads that page with `dispatch_page`, so "this" means the page. An address the console does not know, a page your
  role does not open (an operator's page for a viewer), and a run, project or resident the console does not have read
  nothing and say why.
- **Text from outside.** A page's text, a resident's question's words, a choice's label and what a request says it
  blocks were written by a run, an agent or a page: they reach the chat marked as data to read, and the conversation's
  changes wait for your confirm from then on, as with any other read that holds them.
- **No key.** Every answer goes through the worker's token redactor, so a token someone put in a trigger, a project's
  name, a resident's entry or a question reaches the chat as `[redacted]`.
- **Big answers** are cut to what one tool's answer may hold (192 KiB): the longest lists first, said in the answer, so
  the chat can narrow its question or read one item's page.
- **Slow reads.** Each of these reads answers within 10 seconds: what it could not read by then (a Valkey that stopped
  answering, a slow history) it says as not read, never as none, and the rest of its answer stands.

## Answering for you

The Assistant may answer a parked question, and decide an approval, for you, but only once you confirm it (#1292, the
owner's decision of 7 December 2026). Ask it ("answer gh-4f21's question: use the staging database", "approve the
deploy on gh-9a10") and it drafts the answer as a card with `dispatch_answer`:

- **What it answers**: the run, or the resident that asks, its item and the question's cue ("Awaiting owner decision"),
  linked to its page, where the question itself is.
- **The answer, exactly as it will be sent**: one of the question's choices with its label, Approve, Decline with its
  reason, or the written answer whole, with its line breaks. A question with choices takes one of them, or your
  own words, and the console checks a choice against the choices the question offers now, as Needs you's own load reads them. An
  always-on automation's question takes its choices alone.
- **Why**, in the chat's own words, from the question's choices and what it read.

For a [To do](questions.md#a-to-do) it writes down what you tell it ("I ordered the batteries of docs#93, they arrive on
Saturday"): done, with the reference, the date and the note you gave, that you cannot do it and why, or the day it should
ask again. The card shows each of them, and it is kept as your word once you confirm. It cannot tick a step, and while a
report of the To do is in line it drafts no other. Tell it that you [don't agree](questions.md#when-you-dont-agree) with a To do and it drafts that too: pi looks it up,
does it itself, does it another way or leaves it out. It never drafts a site to open: that is a person's press on the To do itself.

For [a set of questions](questions.md#a-set-of-questions) it drafts one card with every question and what is sent for it (#1364): a
choice, your own words, or a question back to pi. One Confirm sends them together. What pi suggests is marked as pi's
suggestion and counts only once you confirm. A question you have not decided stands open on the card with a link to its page, and
the card cannot be confirmed until each has an answer. Its page shows more of each choice, such as what it does next.

Nothing is sent until you press **Review and confirm** on the card and confirm the console's own preview, in your own
session: the same preview the question's task shows (what is sent, where, and what it reserves, since an answer starts a
paid run). The preview takes only the answer the card holds: a changed answer, another question or a card already sent
is refused, and a card sends one answer however many times its preview is opened. The answer is recorded as yours,
given through the Assistant: the [audit log](console.md#the-audit-log) shows your name with "through the Assistant"
under it (the row's `asked` names the conversation), the run's page says "Answered by <you> through the
Assistant", and a resident's page says "by <you> through the Assistant" under its answered question. The comment the worker posts on the item is a console answer's, as from the question's task.

Only an operator's conversation drafts one, on a console that takes changes. Text from outside in the conversation
changes nothing here: an answer always waits for your confirm, and the card shows the exact answer, so words a run put
in its question that the chat repeats are read on the card before anything is sent. No other way reaches these two
actions for an agent: the operator's pi extension, an agent token and the Assistant's own session are refused.

## What it changes

Beside pausing and resuming, firing a trigger, cancelling a job and its roadmap moves, the Assistant makes the changes
the console makes, with the operator extension's names, each as its action's policy says: a proposal you confirm on
your page, or made at once where an agent may make it alone (on a conversation with no text from outside, while your
page shows the answer):

| Tool | What it does | How |
|---|---|---|
| `dispatch_trigger_add` | Proposes a new automation. Its card writes nothing: **Fill New automation** opens [New automation](console.md#new-automation) with the fields filled in, which you read, change and save there. | A card that fills the form |
| `dispatch_trigger_edit` | Changes a trigger. | A proposal |
| `dispatch_trigger_delete` | Deletes nothing: a delete is yours, and it links where you make it. | Only you |
| `dispatch_trigger_off` | Switches one automation [off](triggers.md#a-name-and-switching-one-off): nothing new starts it, what it began goes on. | At once, but for a [test of main](triggers.md#after-a-merge) that holds merges back: a proposal |
| `dispatch_trigger_on`, `dispatch_trigger_name` | Switches one on again, or changes what it is called. | A proposal |
| `dispatch_pause_add` | Adds a pause window (quiet hours for a repository, a folder or everything). | At once |
| `dispatch_pause_edit`, `dispatch_pause_delete` | Changes or deletes a pause window. | A proposal |
| `dispatch_merge_stop` | Stops all [merging](merge-grant.md) on every worker. Only a person resumes it. | At once |
| `dispatch_merge_shadow` | Puts one automation's merge grant [back in shadow](merge-grant.md#the-bar), the whole grant or one class: the worker then records what it would merge. Refused where the project [opts out](projects.md), and where the rows of the file moved since the Assistant read them. | At once |
| `dispatch_limit_add`, `dispatch_limit_edit`, `dispatch_limit_delete` | Adds, changes or deletes a scoped limit. | A proposal |
| `dispatch_project_add`, `dispatch_project_edit`, `dispatch_project_delete` | Adds, changes or deletes a project. | A proposal |
| `dispatch_council_narrow` | Lets a project's [council](council.md) decide less: kinds of request taken out, a lower mode, or a lower cap on the day or on its minutes. Anything in it that would do more refuses all of it. The chat's line says what it did, with an **Undo** of that one change, once, which opens a preview. | At once, or a card where it also turns the council off, starts its record again or ends a vote |
| `dispatch_council_mandate` | Changes what a council may decide, in and out. Never security, or money over a cap. | A card that says what it adds, from when, and what is never in it |
| `dispatch_council_notes` | Drafts your decision notes for a council, from what you tell it. It is never shown the notes that are there. | A card with the whole text |
| `dispatch_artifact_pin`, `dispatch_artifact_unpin` | Pins a kept file or page to Home, or takes a pin off. | At once |
| `dispatch_list_move`, `dispatch_list_pin`, `dispatch_list_unpin` | Moves a central list's items, pins or unpins one. | At once |
| `dispatch_run` | Starts a run in a folder, with a prompt. | A proposal |
| `dispatch_rerun`, `dispatch_retry_failed`, `dispatch_remove_failed`, `dispatch_wait_cancel` | Runs an ended job again; tries the failed jobs again or clears them; cancels a job that waits. | A proposal |
| `dispatch_set` | Changes one setting. | A proposal |
| `dispatch_envelope_set`, `dispatch_priorities_set`, `dispatch_allocation_revert` | Changes what may be spent, how it is split between projects, or puts an earlier split back. | A proposal |
| `dispatch_view_propose` | Proposes a [view of a project](project-views.md): board, table, timeline, matrix or counts, over fields the console already reads. | At once, as a proposal: a person adopts or dismisses it on the project |
| `dispatch_view_default` | Chooses which of a project's views it opens with, among the ones that stand. | At once |
| `dispatch_answer` | Drafts an answer to a parked question or a decision on an approval, or writes down what became of a To do ([above](#answering-for-you)). | A card |
| `dispatch_plan` | Drafts a goal of up to 8 tasks for one project, each with its text, as New task's goal ([a goal](console.md#a-goal-as-several-tasks)): its card says what Confirm opens, places and links, and that it starts nothing. Bound to its very body, as an answer card is; there is no paid draft. | A card |
| `dispatch_goals_organise` | Asks pi to [look at the goals](goals.md#let-pi-organise-them), with your own words if you gave any. Its card names what it may cost and is bound to those words. What pi then proposes is answered on Goals alone. | A card |

The nine from `dispatch_run` to `dispatch_allocation_revert` (#1364) always wait for you, also where the console's rules
would let an agent make the change alone. `/chat` lists every change with its mark, read from those rules.

**A card for each change.** A proposal is a card with the change's name, what it changes and what it writes, worked out by
the console when the Assistant asks, with the action's own planner. A change the console would refuse is refused there and
then, in words, and never becomes a card. A card about a row of a file, such as an automation or a limit, is refused at its
preview when another entry has come into that row since; a refused card says so and offers **Ask again**. **Review and confirm** opens the console's preview right after the card, in your
session. **Change** puts words to edit in the box, and **Not now** folds the card away, also after a reload, without
telling the Assistant.

Adding, changing or deleting a central list is yours: the chat says so and links Projects > Lists (`/projects/lists`). So are a
council's members, their models, a higher cap or mode, and starting one: those are on the project's Settings.

## The Assistant beside a page, over it, or as its own page

**Ask pi** in the sidebar opens it beside the page you are on, or closes it. ⌘K (Ctrl K on other keyboards) opens it over the
page from anywhere, with the cursor in its box; Escape, its Close or a press beside it closes it and puts you back where you
were. On `/chat` the same keys go to its box. At its head you choose where it stands:

- **Sidebar**: on the right of every page, open until you close it. The console remembers this choice in this browser.
- **Overlay**: over the page, which takes no key and no press until the Assistant goes.
- **Page**: `/chat`, the same conversation as a page of its own.
- **New** starts a new conversation, which stops an answer still coming. Close leaves a small button in the corner, with a
  count of the cards that wait for you across your conversations (none at zero).

Under its name it says its state and today's money against its limit (*Ready · up to $3.00 today*). While it runs, the
rest of the day's money is set aside for it, and what it used since its container started is not settled yet; after a
restart on the same day it says what it surely spent (*at least $0.42 of its $3.00 today*). A message sent beside a
page carries that page (*About: Check an event*), which the Assistant reads first and which you can take away; your
message stays as you typed it.

On a window narrower than 1,440 px it waits as the small button until you open it, then opens over the page, and on a phone
it takes the whole screen. While it stands beside the page, a page in two columns stands in one until the window is 1,700 px
wide (1,790 px for a wide side column), so its main column keeps at least 490 px beside it (issue #1495). A page that lays
out its own columns, such as Models, keeps them.

**In a conversation:**

- **Asking.** Type and press Enter (Shift and Enter make a new line), or press one of the questions under *Try*, the
  console's own for the page you are on. The answer streams in. Stop ends it.
- **Under an answer** stands one line: what it read, what it cost and how long it took. Open it for every tool call and the
  thought. A read that held text from a run, a question or a file carries the mark *Text from the run, not an
  instruction*; that text is the Assistant's to read as data, and the page never draws it.
- **What an answer cost** is the runner's own count for that answer. On a subscription it is said as an estimate of your
  plan (*about $0.04 of your plan*). *or more* says that a call reported no price. A job image from before this release
  says no amount, and then none is shown, never $0.
- **Buttons under an answer**, such as *Open gh-2f6a*, go to the console's page of what it read. The console makes them,
  never the model. A [change to a protected file](merge-grant.md#changes-to-protected-files) and a decision that a project's goal waits for get a button
  that only opens them: you alone approve or decide, and the Assistant drafts neither.
- **Its answers in a small markdown subset** (#1292): bold (`**word**`), bullet lists (`- ` or `* `), numbered lists
  (`1. `), inline code (one backtick each side), code blocks (three backticks on a line before and after), and links to
  the console's own pages (`[Needs you](/parked)`, an address that starts with one `/`). Anything else shows as written: a
  heading's `#`, a quote, an image, HTML, a link to anywhere outside the console (`https://`, `//host`, `javascript:`),
  and a marker that is not closed. Your own messages, its thought and the console's notes stay plain text, and a
  message keeps its line breaks. Nothing in an answer is ever read as markup: the page builds each element itself.
- **A change that waits for you** is a card ([above](#what-it-changes)). Confirm makes it in your session; the card then
  says so, and stays so after a reload. On a console that takes no changes (read-only) a card says it cannot be confirmed
  there.
- **A reload while an answer streams** loses nothing: the page says the answer may still be coming and draws it once it
  is kept.

**As its own page**, `/chat` has your conversations on the left (the newest 50, kept for 90 days, the older ones behind a
line), the open one in the middle and the Assistant on the right: its state, what it spent of its limit today, its model, its
machine and what this conversation cost. Each of those is a line you can open. *This conversation* says how many tools it
called, whether its changes wait for you and since when, and what was made at once. *Which ones* opens the rules: what it
does at once and what waits, what it never does, who may use it, every change it can bring, and how it is built. A viewer
opens `/chat` and reads those rules alone, with no conversation. An agent's token is refused.

| State | It says | What to do |
|---|---|---|
| Ready | Nothing; the box is open. | Ask. |
| No entry declared | *Not switched on*, with the form that switches it on | Choose a model and switch it on. |
| Paused | *Paused* | Resume it on its page. |
| Its container is starting | *It is starting* | Wait: the page draws itself again once it is ready. |
| Everything is paused | *Everything is paused* | Resume everything from Fleet. |
| Its limit is spent | *Today's money is spent* | Wait for 00:00 UTC, or raise its limit. |
| Stopped or refused | *It does not run*, or *Its entry is refused*, with why | See its page and doctor. |
| No login, or one that ended | *Not signed in to a model*, *The sign-in ended* | Sign in from Setup. |
| The plan's limit is reached | *It waits for the plan's limit* | Wait for the reset it names. |
| No Valkey client | *This console has no Valkey client, so the Assistant cannot be reached.* | Give the console its Valkey (`VALKEY_URL`). |
| A conversation not read | *This conversation could not be read just now*, and the box waits | Reload. |
| Not your conversation | *No conversation of yours has that id*; the box starts a new one | Pick one of yours. |

## Setting up with it

Switch it on from Setup (the model you choose, at most $2 a day), then ask it to set you up. It asks three things, one
at a time, as cards in the chat: what the deployment is for and where the work lives (a repository on a forge, a folder
on this computer, or both) as buttons, and which of your models should do the strong work and which the cheap work as
a choice of model for each role, among the models you hold on the console's host (for a ChatGPT sign-in, only those it
offers). Your answer shows under its question; writing instead also answers it, and a newer card replaces an older
one. Once you choose the roles' models, the card has a Map button for each role, which opens the console's own preview
of the role edit in your session, right after the card: it sets the role, in the default scope, to that one model (a
role of candidates becomes that model alone), and the preview shows the change before you confirm. The answers are
judged against the card the console made, never the copy in the conversation. Then it proposes the
[starters](starters.md) that fit as one card, which opens the console's own preview of `starter-apply` in your session.

In a new deployment the talk of [Set up](console.md#first-run) comes first (#1762). It is drawn by the console and needs no model. A sentence said there that
fits none of its choices is what Ask pi can go on with here.

Its setup tools:

| Tool | What it does |
|---|---|
| `dispatch_starters` | Reads the starters this release ships (what each does, its cap, its roles, where it works, its parts and desk) and those applied here. |
| `dispatch_models` | Reads the models you hold on the console's host (keys, ChatGPT or Claude sign-ins, local models), each role's suggested models in order, the roles mapped now, and the models a ChatGPT sign-in offers. |
| `dispatch_ask_choice` | Asks you one question with a button for each answer (2 to 8, several allowed when it says so). Changes nothing. |
| `dispatch_ask_roles` | Asks which of your models does each role's work (1 to 4 roles), its options the console's, from what you hold. Changes nothing. |
| `dispatch_starter_apply` | Proposes one to four built-in starters for a repository, a folder or both, each with parts left out or added and a lower cap. |
| `dispatch_starter_upgrade` | Proposes upgrading one applied built-in starter to this release's copy. |
| `dispatch_starter_undo` | Proposes undoing applied starters, which also cancels the tasks in line for their automations. |
| `dispatch_resident_add`, `_edit`, `_delete` | Propose a resident's entry, a change to its purpose, models or day hold, or its removal. |

Every one of these waits for your confirm. A role a starter runs on must be mapped first: the chat tells you which and
links the Models page, where you map it yourself. It never proposes a starter from a folder or a repository, a
resident's image, egress, secrets, forge, folder, worker or venue, or a change to its own entry: those are yours, on
their own pages.

## The job image

The Assistant needs a job image that declares the capability `fleetChat` ([job image](job-image.md)). The image's
conformance script proves it offline: one turn of the real harness on a stand-in for a provider, its tool asked and
answered over the signed channel, every model call metered, and no write, edit or shell tool offered.
