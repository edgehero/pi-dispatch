# The old layout, kept out of the design

The owner decided on 9 Dec (#1352): **one layout, no legacy view.** These cards drew the console's old layout: the pill bar of #1257 and its pages. None is published, and none is a design to build. Each is replaced by a Work first card in `design/system/components`.

They stay here only because the built console's tests still read them (the element ledgers in `admin/test/fixtures/console-ledger` and a few page tests). **Each build issue of #1352 that replaces a page deletes that page's old cards below, and their ledgers, in the same pull request.** When the last one goes, this folder goes.

Nothing here is regenerated: `design/tools/build.py` deletes any of these a generator writes into `design/system/components`.

## Old card, and what replaces it

<!-- legacy:start -->
| Old card | Replaced by | What of it |
|---|---|---|
| AccessStates | WorkSignIn | access pages |
| ApprovalRequest | WorkTask | yours to decide |
| ArtifactButtonPreview | WorkKeptPage | a button's ask |
| ArtifactPage | WorkKeptPage | the whole page |
| ArtifactStates | WorkKeptPage | around a kept page |
| AuditScreen | WorkSecurity | Audit log |
| AutomationScreen | WorkAutomations | the whole page |
| ConfigScreen | WorkSettingsEdit | the whole page |
| ConnectionsScreen | WorkConnectionsEdit | the whole page |
| ConsoleMap | WorkMap | where every page goes |
| ConsoleNav | WorkShell | the sidebar |
| CouncilRun | WorkCouncil | the whole page |
| DevicesScreen | WorkSignIn | Remembered browsers |
| DispatcherScreen | WorkWatchLearn | a learning automation |
| DispatcherShadow | WorkWatchLearn | in shadow |
| DispatcherWorkflow | WorkWatchLearn | what it may start |
| DispatchersScreen | WorkWatchLearn | a learning automation |
| ErrorPage | WorkSignIn | error pages |
| FleetChat | WorkAssistant | the whole page |
| FleetChatConfirm | WorkAssistant | a write's preview and Confirm |
| FleetChatEngine | WorkAssistant | what it may do |
| FleetChatOverlay | WorkAssistant | Ask pi, ⌘K |
| FleetChatSidebar | WorkAssistant | the panel beside a page |
| FleetChatStates | WorkAssistant | its states |
| FleetPartPaused | WorkJobs | part paused |
| FleetPhone | none | the phone is not designed now (#1352) |
| FleetScreen | WorkJobs | jobs, queues, schedules; machines on WorkFleet |
| FleetViewer | WorkFleet | as a viewer |
| ForkRun | WorkRunActions | Fork |
| Glossary | WorkMap | Fewer words |
| HostDetail | WorkHost | the whole page |
| JourneyAnswer | WorkTask | answering a question |
| JourneyFailure | WorkRunLive | could not start, and recovering |
| JourneySetup | WorkFirstRun | three steps |
| LoadedStates | WorkRun | What it loaded |
| ModelPoolChecks | WorkModelsEdit | Random pools |
| ModelsScreen | WorkModels | the whole page |
| OverviewAllClear | WorkHome | nothing needs you |
| OverviewPhone | none | the phone is not designed now (#1352) |
| OverviewPins | WorkHome | Pinned |
| OverviewResidents | WorkHome | always-on automations in What pi did |
| OverviewScreen | WorkHome | the whole page |
| ParkedAnswerer | WorkTask | pi's suggestion and the answer rule |
| ParkedDraftPhone | none | the phone is not designed now (#1352) |
| ParkedDraftViewer | WorkTask | as a viewer |
| ParkedPhone | none | the phone is not designed now (#1352) |
| ParkedRequests | WorkRequests | the whole page |
| ParkedRequestsPhone | none | the phone is not designed now (#1352) |
| ProjectCouncil | WorkProjectSettings | Council |
| ProjectDetail | WorkProjectSettings | the whole page |
| ProjectHome | WorkProject | the whole page |
| ProjectLoads | WorkProjectSettings | What its runs load |
| ProjectsScreen | WorkProjects | the whole page |
| ProjectsTimeline | WorkTimeline | the whole page |
| RequestAnatomy | WorkRequests | Checked by pi-dispatch; the question in full on WorkTask |
| RequestElsewhere | WorkHome | Needs you |
| RequestStates | WorkRequests | every state |
| RequestTool | WorkTask | the fields a question carries |
| ResidentDetail | WorkResident | the whole page |
| ResidentPage | WorkResident | its page |
| ResidentPageFlow | WorkResident | its page and inbox |
| ResidentPageStates | WorkResident | its status line |
| ResidentsCompact | WorkAutomations | always on |
| ResidentsPhone | none | the phone is not designed now (#1352) |
| ResidentsScreen | WorkResidentEdit | the summary, Needs a look, Resume, every state |
| ResidentsViewer | WorkAutomations | as a viewer |
| RoadmapContract | WorkRoadmapRun | what it read, and the checks |
| RoadmapElsewhere | WorkHome | Coming up |
| RoadmapGantt | WorkRoadmap | the timeline |
| RoadmapLists | WorkLists | the whole page |
| RoadmapPage | WorkRoadmap | the lanes; an item and Not on the roadmap on WorkRoadmapItem |
| RoadmapPhone | none | the phone is not designed now (#1352) |
| RoadmapSettings | WorkRoadmap | how it is kept |
| RoadmapStates | WorkRoadmapRun | the roadmap in its other states |
| RoadmapUpdate | WorkRoadmapRun | the whole page |
| RunChatStates | WorkRunActions | Message pi, Inbox, when not offered |
| RunEnded | WorkRun | the outcome |
| RunLive | WorkRunLive | the whole page |
| RunLivePhone | none | the phone is not designed now (#1352) |
| RunLoaded | WorkRun | What it loaded |
| RunMergeGate | WorkRunLive | at the merge gate |
| RunParked | WorkRunLive | needs you |
| RunRecovered | WorkRunLive | recovering |
| RunRefused | WorkRunLive | could not start |
| RunSandboxed | WorkRunLive | in a sandbox |
| RunViewer | WorkRunLive | as a viewer |
| RunWorkspace | WorkRunLive | ended, workspace kept |
| RunWorkspaceStates | WorkRunLive | ended, workspace kept |
| RunsPhone | none | the phone is not designed now (#1352) |
| RunsScreen | WorkRuns | the whole page |
| SandboxesScreen | WorkSandboxes | the whole page |
| SecretsScreen | WorkSecurity | Secrets |
| SetupChat | WorkFirstRun | Ask pi beside the steps |
| SetupLogin | WorkSetup | Sign in to a model |
| SetupQuestions | WorkFirstRun | step 2 |
| SetupReady | WorkFirstRun | step 3 |
| SetupScreen | WorkSetup | the whole page |
| Shell | WorkShell | the whole card |
| SignIn | WorkSignIn | the whole page |
| SpendBreakdown | WorkSpendViews | Breakdown |
| SpendBudgetSplit | WorkSpendViews | Budget split |
| SpendCapacity | WorkSpendViews | Capacity |
| SpendPhone | none | the phone is not designed now (#1352) |
| SpendScreen | WorkSpend | the whole page |
| StarterApply | WorkAutomationEdit | from a template |
| StarterGallery | WorkAutomations | templates |
| TopologyScreen | WorkFlowsMap | the whole page |
| TriggerDetail | WorkAutomationHistory | Fire now, its runs, other kinds |
| TriggerEditor | WorkAutomationEdit | the whole page |
| TriggerEnvironment | WorkAutomationHistory | What its jobs get, on each machine |
| TriggerEnvironmentChange | WorkAutomationEdit | the change and what it refuses |
| TriggerMergeGrant | WorkAutomationHistory | Merging, by what a change touches |
| TriggersPhone | none | the phone is not designed now (#1352) |
| TriggersScreen | WorkAutomations | the list; Which rule would run on WorkEventCheck |
| TriggersViewer | WorkAutomations | as a viewer |
| UpdatesScreen | WorkSecurity | Updates |
| VenueDetail | WorkHost | where jobs run here |
| WatchBoard | WorkWatchLearn | findings and its board |
| WatchScreen | WorkWatchLearn | a watch |
| ZeroTouchPhone | none | the phone is not designed now (#1352) |
| ZeroTouchScreen | WorkZeroTouch | the whole page |
| ZeroTouchViewer | WorkZeroTouch | as a viewer |
<!-- legacy:end -->

## The old design notes

Kept as they were, for the pages still built in the old layout until their build issues land.

The pi-dispatch console in the Pulse style. Bold numbers come first, then pill navigation and filters, rounded cards, and a timeline where each project is a row and waiting jobs sit after the now line, next to what they wait for. A person opens the console to do one of seven things, in this order of urgency:
1. Answer a parked run or an approval.
2. Recover a run that failed or was refused.
3. See what is in line and why.
4. Watch what is running.
5. Know what starts work: the triggers.
6. Check the fleet.
7. Check spend.

Every page leads with whichever applies, offers one clear action for it, and folds away what is fine.


## Workflows

| A person wants to | They see first | The one action |
|---|---|---|
| Answer a parked run | The question, its project and target, how long it has waited | **Answer**, then Confirm |
| Decide an approval | The action, its arguments, the risk, who asked | **Approve**, or **Decline** with a reason |
| Recover a failed run | "Failed:" sentence plus the next step | **Re-run** (paid, previews the cost) |
| Understand a refusal | "Refused:" sentence plus the rule that said no; "Nothing was spent" | **Open Fleet** or **Open run** |
| See why work is waiting | In line by reason: a free slot, another run, a time or check, retry backoff | **Free slot**, **Edit**, **Cancel** |
| Watch a run | Phases with item ticks, the running tool and its timer, the live transcript | **Steer** or **Follow up** |
| Know what starts work | Each rule as a sentence: the event and who may cause it, the flow it runs, what it adds (costs more, reaches, writes, asks, narrows), its last run and next fire | **Check** an event against the rules, **Add a trigger** |
| Fix the fleet | The host, what is wrong, how stale the doctor result is, the fix | **Open Fleet**, **Pause** |
| Check spend | Today against its cap, the soft hold, cost by flow, model and project | **Spend**, the what-if |
| Look inside a run's workspace | What opens, where, and until when it is kept | **Open in Terminal** (or copy the command) |
| Make a project zero touch | Its touch rate against the goal, the causes, the questions it keeps asking | **Add to the trigger's instructions** or **Save as a standing answer** |
| Use a drafted answer | The draft on the run page, the sources it cites, why it may draft | **Preview answer**, then Confirm, as for any answer |
| Keep a resident healthy | Its state, its heartbeat's age, its restarts in the window, and its spend against its day hold | **Pause**, or **Resume** with Confirm (paid: it admits from the entry as it reads now) |

## Coverage of the console in the repo

Every page, panel, state and write of the console has a place here.

| In the repo | Where it is designed |
|---|---|
| `/`: fleet state, spend against caps, hosts online, parked, failures in 24 hours, active jobs | Overview, Overview all clear, Overview on a phone |
| First run: no worker, no egress proxy, no provider key, no triggers, `/dispatch setup`, `pi-dispatch setup github` | First run setup, every step from the browser |
| `/runs`: filters, outcome words, reason sentences, "no explanation yet", mirror and 2,000-run notes, pager | Runs, Runs on a phone |
| `/run`: outcome, progress and phases, live transcript, chat, inbox, steer and follow-up, re-run with its reserve, sandbox command | Run live, Run ended, Run refused, Run parked, Run chat states, Run workspace and The workspace run by run (proposed) |
| `/run`: what the run loaded, from its record: pi and its image, the model, extensions, skills and where each came from, MCP servers, tools, and what failed to load (#800) | Run loaded, Loaded states |
| `/run`: the files a forge job kept in `/artifacts`, served to an operator or a viewer, what was not kept and why, expired and kept-elsewhere states (#920) | Run ended |
| `/run` for durable runs: continues as, recovery facts, checkpoints, replayed, interrupted and not started calls, earlier attempts, replicas, stalled re-pick | Run recovered |
| `/run` on OpenShell: sandbox policy, rule hosts, secret bundle variables, shadowed names, bundle skipped, cost floor and settled basis, per-model usage, resources, chain | Run in a sandbox |
| `/run` for a viewer: numbers, tool names, and what the run loaded (package names, versions and the image), with the operator-only sentences held back | Run as a viewer, Access states |
| `/parked`: waiting, being answered, unknown, the answer and its reserve | Run parked, Parked on a phone, Approval request, Parked with an answer rule |
| `/runs/sandboxes` (#771, #754): operator-only kept workspaces and live shells, native terminal handoff, fresh preparation, pin and End with preview/Confirm, Fleet target settings, and separately enrolled browser attachment | Sandboxes |
| Separate gateway `/s/<intent>` and console `/sandbox/gateway/authorize` (#754): fresh same-session sign-in, existing-container attachment, phone/no-script fallback and exceptional states | Sandbox terminal, Sandbox gateway sign-in, Sandbox gateway states, Sandbox terminal for a run (proposed) |
| `pi-dispatch sandbox`: kept runs and their deadline, `--list`, `--pin`, the `--publish` refusal, one sandbox per run, venues that cannot reopen | Sandboxes |
| `/runs/zero-touch` (#770, #753): ended workload records, fleet-wide human causes, deduplicated sent-draft source runs, partial windows, private question groups and cause-linked fixes | Zero touch, Zero touch as a viewer, Zero touch on a phone |
| `/insights`: windows, tiles, budget and soft hold, job sizes, what-if | Spend |
| `/insights`: envelope, plan, allocation against spend, floors, history and revert, priorities, refusal counts | Budget split |
| `/insights`: capacity per host, busy, idle and no data, peak and slots, waits, coverage | Capacity |
| `/insights`: daily and cumulative spend, by flow, trigger, repository and model, plan verdicts, money legend, provenance, what-if answers | Breakdown |
| `/insights`: topology of triggers, flows, groups, wires, flags and the legend | Flows map |
| `/fleet`: kill switch, queues, active, held, failed, schedules, hosts, doctor, venues | Fleet |
| `/fleet`: partly paused, two Valkeys that disagree, resume and its reserve, bulk retry and remove, cancel every held job, the delayed split | Fleet part paused |
| Host registry row, host budget, waiters, orphans, the doctor result in full | Host detail |
| The 14 venue properties, serves, custody, floors, OpenShell engine, mode and gateway | Venue detail |
| `/config`: settings, triggers, pause windows, scoped limits, projects, MCP servers, packages | Configuration |
| Every trigger rule: kind, selectors, forge, flow, options, last run, next fire, one-shot state, pause windows | Triggers |
| A trigger's fields, trust model, cron health, one-shots, edit and delete | Trigger detail |
| What a trigger's jobs get on each host (model, flow and skills, extensions, MCP servers, tools), changed in place with one preview and Confirm (#800) | Trigger environment, Trigger environment change |
| `trigger-add` for all five kinds, with the fields only the file can set | Add a trigger |
| Secret profiles and bundles, resolver roots, add and remove | Secrets |
| Forges, egress per host, model endpoints, provider keys by name, notifications, MCP, staged packages | Connections |
| Pinned pi, staged extensions and each host's pi: what is newer, its checks, a canary and Adopt | Updates |
| Projects: members, spend, limits, allocation, size suggestions with the exact call | Project detail |
| Projects: what their runs load, and where runs differ by host (#800) | Project loads |
| `/audit`: rows, roles, digests, reserve, bulk count, damaged rows | Audit |
| `/login`, `/login/code`, session ends, roles, read-only console | Sign-in, Access states |
| HTML error pages: 404, 421 | Error |
| Every write: preview, reserve sentences, ticket expiry, refusals, bulk results, audit row, undo | Actions and confirm, Confirm states |
| Live updates: the live pill, panels kept still while in use, read failures, stale data, the transcript stream, stream limits | Live states |
| `/fleet/residents` and `/fleet/resident` (#1136): each resident's state, segment, heartbeat, restarts, spend or credential and partner; what needs a look; its segments and how each settled; its lifecycle feed copy and audit rows on its own host; its entry as read-only text; pause, and resume with Confirm; a crash-looping resident in Overview's needs you, the reservation on Fleet and Host detail, the kill switch covering residents, and their share of memory on Spend capacity | Residents, Resident detail, Residents as a viewer, Residents on a phone, Overview, Fleet, Host detail, Capacity |
| A resident's living page: what it did and what it asks, answered into its inbox; a Residents card on Overview (proposed, #1160) | Resident page, Resident page states, Residents calmer, Overview residents, How a resident's page fits |

What this design asks the repo for, because the repo cannot do it yet:
- why a session ended on `/login` (#711);
- setup from the browser after one command (`up --console`): a supervisor limited to starting, stopping and restarting pi-dispatch's own services, doctor runs, write-only `.env` fields for a closed list of key names, viewer tokens, and GitHub's app-manifest flow;
- tabs and sub-routes for the Spend views;
- a list view of the flows map;
- "Fire now" for a cron trigger in the console (today: `pi-dispatch run --trigger`);
- a read-only check that matches a described event against the triggers file, as the receiver would;
- Jev or another decision model as a `decide` tool in watch jobs, and in shadow at the gate, its record shown beside what happened (#743);
- board proposals from watch jobs that a person adopts as reviewed config, drawn by the console's own blocks, never agent HTML (#743);
- per-run spend rate and cap projection, context use and mid-run proposals, so long jobs read the same as short ones;
- dispatchers: a trigger whose job reads git changes and infra streams and may only start listed jobs and propose triggers, with wider outbox chaining than today (other folders and repositories, more than 2 requests) and a Jev loop engine that runs like the GitHub poller;
- Triggers as a page of its own, with Watch as its second tab;
- delivery health for webhooks, which the receiver does not publish;
- what a trigger's jobs get, resolved per host, and a person-only edit of it from the trigger page, with `run.excludeExtensions` and `run.excludeExtensionTools` (#800);
- a resident's living page: `page.json` in the `/pages` folder of #1162, checked and published to every console (#1164); a `choice` answer option (#1165); its questions in the question store, answered into a read-only `/inbox` as a steer message reaches a job (#1166); calmer Residents pages (#1167); a Residents card on Overview (#1168). Tracking: #1160;

The original #753 proposals are implemented by #770 (Zero touch), #771 (native sandbox handoff and preparation) and #772 (cited answer drafts a person sends). Their integration counts a confirmed draft, including an edited one, once on its source workload run in the selected covered interval. Unsent drafts and helper runs add none.

#754 resolves `OQ-050` by admitting a separate gateway, off by default and enrolled by hand, with its own hostname and tab. It attaches only to an existing registered shell after the same operator signs in again. The console keeps its current CSP and gains no PTY or WebSocket. The gateway's maintained xterm and community Dockview assets stay on its own origin. Four drive or watch tabs share one original operator session; layout changes keep the same DOM and socket, and reload never restores a connection. Its generated-style allowance is explained and pinned to those releases; no browser library or runtime credential enters the console.

## Sample data

- Every card draws one deployment: Thursday 8 October 2026 at 15:39 UTC, three hosts, five projects, seven triggers. `tools/fixture.py` holds it, and the *sample deployment* card draws it.
- `tools/check_fixture.py` reads every built card and names any run drawn with another target, host or venue than the fixture's, or a venue its host does not run. Run it after the generators; it is 0 today.
- GitLab merge requests are written project!iid, as the run record writes them. build3 runs podman only; mini2 runs local, openshell and openshell-bind.

## Projects

- Every run, waiting job and needs-you row shows its project as a `ptag`: the name written out ("web", "api", "billing", "ops"). Colour stays reserved for status.
- Timelines group rows by project by default, with the repositories under the name; Host is the other grouping.
- The project filter is a row of chips with run counts.

## Waiting

- *In line* means a job that has not started. Every waiting job says what it waits for, in one of these reasons:
  - **a free slot**: names the host, and what holds the slot if something does;
  - **another run to finish**: a chained job, named after its parent;
  - **a time or a check**: a held job, such as "after 07:00 UTC, then CI green";
  - **retry backoff**: the attempt and when it is due;
  - **a pause window** or **the soft hold on a cap**, when one applies.
- On a timeline, waiting jobs sit right of the now line as dashed pills on the row of what blocks them:
  - an arrow means "after this run" or "needs this slot";
  - a dotted gap means a delay.
- The Waitlists card counts them by reason and by queue (the shared `pi-jobs`, then each host's queue).
- Parked runs and approvals are not in line. They wait for a person, so they live in *Needs you* and on the Parked page. On a timeline they show as a violet dotted "waiting for you" tail.

## Zero touch and sandboxes

- Runs has *All runs*, *Zero touch* and the operator-only *Sandboxes* tabs.
- **Zero touch.** A project's touch rate is the share of its ended runs that needed a person:
  - a person answered a question, decided an approval, re-ran after a failure or a refusal, changed config because of a refusal, steered, or cancelled;
  - a run counts once, however often a person stepped in;
  - merging a pull request is always the person's and never counts, and neither does reading a run or starting one by label.
- The goal is under 5%, drawn as a tick on every meter. A rate above it says *Above goal*, and 30% or more says *High*, so the word carries it and not only the colour.
- Each cause links to the fix that removes it: a sentence in a trigger's instructions, a standing answer, or a config fix. *Fixes that worked* shows the before and after, so the person sees which fixes paid off.
- A parked question, and a draft, are the run's own text, so they show on the run page and nowhere else, as the shipped Parked page already does. Zero touch groups questions by meaning, a person names each group, and the page links to the runs.
- **Answer rules.** When a run of a listed project parks, a draft job classifies the question and drafts an answer from cited sources, only in the categories the person allowed. The person sends it through the usual preview and Confirm, edits it, or answers otherwise. Product decisions, security, money, scope and approvals are never drafted.
- A draft the person sends is still a touch, shown apart as a quicker one. Nothing answers a run without a person: the repo's constitution has no door for that, so it is an open question (`OQ-051`), not a design.
- **Sandboxes.** Open a run's kept workspace, or prepare a fresh one with no run, in the person's own terminal. The command is always there to copy. An enrolled separate gateway can attach to an already-open shell in its own browser tab after fresh operator sign-in, with one writing driver and at most three consented read-only watches per sandbox incarnation. It never starts a container. Phone, no-script and unavailable-browser states retain the native route.
- **A run's workspace on its page** (#793). One line and one button on each run page: where the workspace is kept, who has a shell open in it, and the one thing to do (*Try it before you merge*, *Reproduce it*, *Look before you answer*, *Prepare from this run*, or steer a running run). *Found something?* opens the trigger chooser and a fork with a message, preserving each preview and confirmation. A historical trigger index never silently selects a current rule. Preparation starts from verified repository facts and HEAD, with an explicit compatible trigger and host choice. Each gateway terminal shows its own run context and returns through the console's Strict-cookie bridge. Missing or unreadable run facts use a generic shell label. Nothing starts a shell from the browser (#793). **Observer mode** (#792): the person typing can let other operators watch, read only; a persistent roster lists every watcher with Remove, including watchers of inactive tabs. Watches retain the driver's cell dimensions and scroll inside the terminal at smaller desktop widths. A watch has no input, activity or PTY-resize transport.

## Triggers

- A trigger reads as a rule: **when** something happens (the event first, then who may cause it and where), it **runs** a flow (a dark pill, with the model and venue under it).
- Chips say what a rule adds, each with a glyph and a word: *costs more*, *reaches* and *writes* in yellow, *asks* in violet, *narrows* in blue, and *spent* in grey for a one-shot that fired.
- The forge rules that surprise people get a "good to know" line under the rule:
  - GitHub fires a label rule again on a re-label or a reopen;
  - a comment can pick another rule's flow;
  - on GitLab, adding a label is an update.
- Every rule has one number, the same in the list, the editor, previews and the audit log.
- Triggers is its own page in the nav, with three tabs: Rules, Watch and Dispatchers. Watch rules and dispatchers are triggers too.
- Many dispatchers can run at once, each with its own purpose, inputs, list and caps. The Dispatchers tab leads with each one's purpose, shows one lane per dispatcher for today, a table of which dispatcher reads which input, and the rules that bound them as a group.
- A dispatcher is proposed in #776, specs only. It has two powers: start a listed local read-only job, and propose a trigger that a person adopts. A deterministic service starts fresh Jev decision containers, each seeing only its current event's structured fields, or ordinary LLM jobs of at most 30 minutes. Resident decision loops for dispatchers and forge starts are rejected; a resident service for an operator's own code is a separate kind (#1136). New input adapters and long runs remain proposed or deferred. No hand-written switch enables adoption without a person.
- A watch rule has a board page:
  - the chain from stream to rules to job to outcome, so every finding says why;
  - a log of every query and decision, kept as records so long runs keep their start;
  - a board that jobs propose changes to and a person adopts. Only adopted blocks carry over, and agent text never does.
  - Decision models such as Jev act inside the read-only job and run in shadow at the gate until their record earns more. They show the state they saw, the question and options, and the probabilities, because they give no reasons.

