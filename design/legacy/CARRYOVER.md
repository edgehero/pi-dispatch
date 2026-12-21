# Carry over from the old layout

The owner decided on 9 Dec (#1352) that no feature is removed. Each item below exists today in an old card, the built console or an open issue, and its Work card draws it only in a line or not at all. The build issue that replaces the page builds it in the layout of its Work card and ticks it; an item under Feature issues is built and ticked by that issue.

The eight largest items got their own cards on 9 Dec and left this list: WorkConfirm, WorkLive, WorkRunTimeline, WorkRunActions, WorkSettingsEdit, WorkModelsEdit, WorkResidentEdit and WorkSetup. A second audit the same day checked hosts, every action, every command, the docs and recent pull requests; WorkHostAdd, WorkHostSettings, WorkHostRetire, WorkUpgrade and WorkConnectionsEdit draw the largest of those, and the rest is below. On 10 Dec WorkMerging (#1315) and WorkLocks (#1394) took the merge items.

Since 13 Dec the cards draw every item under #1357 and #1358 below, #1239's Council fold, #1242's two items, #1309's Follow-up settings and #1355's Possible calls; each card's README says what was added and which old words a newer decision changed. Their boxes stay open until their pages are built.

Since 15 Dec WorkAutomations, WorkEventCheck, WorkFlowsMap and WorkWatchLearn draw every item under #1359 below that names one of them, with #1324's items (but for its Updates row, which is WorkSecurity's) and, of #1325, the status slot on the rows of Automations, What it would meet now and Never takes effect. "Apply a starter" moved from WorkAutomationEdit to WorkAutomations, which has the starter's own page. "Check a whole triggers file" moved from WorkAutomations to WorkEventCheck, so the list stays calm. Of "Dispatcher journal and engine" the uptime is not drawn: no code reports one, and each decision is a container of its own. "Automations as a viewer" and "Learning and watch as forms" name more cards than one: these four draw their own share, the links to the forms among it. Two parts need something first. The issue a finding keeps is drawn with its number and link, which the watch store holds and gives to no page yet: the page's pull request reads them; nothing keeps that issue's history, so it is not drawn. What a source refused is a tile, since nothing counts it: the receiver must first count it for each source. Their boxes stay open too.

## #1356: Shell, Home and the map

- [x] **Shell marks and controls.** WorkShell: draw the viewer shell (no Audit log, no actions), the read-only and remembered marks in the top bar, Sign out and the theme switch. Source: Shell, `shell.mjs`, AccessStates, DevicesScreen.
- [ ] **Filter row.** WorkShell: the title bar's filter row (project chips with run counts, an outcome select) is not in the kit. Source: Shell.
- [x] **Always on, on Home.** WorkHome: draw resident chips (state, question count, one line, host), ordered waiting, then problems, then name, at most 6 then +N, hidden when none is declared, Not known when Valkey does not answer. Source: OverviewResidents, OverviewScreen.
- [ ] **Always-on activity in What pi did.** WorkHome: What pi did shows no always-on activity; it lists today's ended runs until the lifecycle feed is read as sentences. Source: OverviewScreen.
- [x] **Resident problems and questions in Needs you.** WorkHome: a crash loop, exit 2, lost egress, a shared worker name and a resident's question are absent from Needs you, with no Resume or Open. Source: OverviewResidents, ResidentPage.
- [x] **Retry from Needs you.** WorkHome: a failed job in Needs you offers no Retry with its reserve. Source: `panels/overview.mjs` p-needs.
- [x] **Agent writes today.** WorkHome: confirmed agent writes per host, a link to the agent audit, partial or unavailable never shown as zero. Source: `panels/agent-writes.mjs`, `panels/overview.mjs` p-agent-writes, OverviewScreen.
- [x] **Spend per hour and filters.** WorkHome: the spend-per-hour chart and the project, window and host filters. Source: OverviewScreen.
- [x] **All clear.** WorkHome: no state for when nothing needs you: the headline, the empty Needs you, the panels kept in place. Source: OverviewAllClear.
- [x] **Pins.** WorkHome: pins are name rows with Open. Draw the 150px sealed live frame for HTML and text, a small image, a download for other kinds, Unpin per pin (operator only) with its preview, and a resident's page following its latest copy. Source: OverviewPins, `panels/pins.mjs`.
- [ ] **A pin whose file is gone.** WorkHome: "No longer kept" on a pin whose host no longer keeps its file. The pins read holds no file's state, so each pin's manifest must be read first (a live tick asks no other host). Source: OverviewPins.
- [x] **Each project's Now.** WorkHome: Coming up shows next items. Draw each project's Now with status and a roadmap link. Source: RoadmapElsewhere.
- [x] **Home as a viewer.** WorkHome: Needs you as priority and counts; resident chips without page words; pins without Unpin; roadmap refs and statuses. Source: OverviewResidents, OverviewPins, RequestElsewhere, RoadmapElsewhere, #1239.
- [x] **The council's outcome in a viewer's Needs you.** WorkHome: a viewer's item says how the council decided once #1240 gives its count. Source: RequestElsewhere, #1240.
- [x] **Old addresses.** WorkMap: no old-to-new address table and no rule that every old address redirects. Source: ConsoleMap.
- [x] **Every page in Where every page goes.** WorkMap: add Jobs, Venues, Budget split, Capacity, Breakdown, Flows map, Check an event, Always on, Watch and learning, Starters, Sandboxes, Kept pages, Timeline, Lists, Council, a project's Settings, Connections, Updates, Audit log, Remembered browsers and Setup. Source: ConsoleMap.
- [x] **Glossary.** WorkMap: Fewer words maps 7 words with no definitions, no grouping and no planned or proposed marks. Source: Glossary.
- [x] **Waits only a person can clear.** WorkHome: Needs you rows for a used-up subscription past its retest, a sign-in to renew, and a wait check unreadable three times, each with how many jobs wait and a link; the All clear headline says what still waits ("8 wait on a time or a check, the longest 8h 24m"). Source: PR #1306, PR #1345.

## #1357: Tasks, Needs you and the council

- [x] **Resident questions in Needs you.** WorkRequests, WorkBoard: a resident's question is neither a row nor a card, with Answer and a link to its page. Source: the Parked page, ResidentPage.
- [x] **How a request reaches you.** WorkRequests: the explainer is not drawn. Source: the Parked page's planned card.
- [x] **Approval request.** WorkTask: there is no approval version. Draw the gate action and its arguments; the preview of what Approve approves, the cap the run resumes with, what it reserves and that it counts in the shadow record; Decline with an optional reason; a question back, which resumes the run without approving; and what cannot be approved (a raise stays inside scoped limits, external actions are advisory, default-branch pushes and PR-open gates are refused). The council's shadow record joins with #1240. Source: #649, RequestElsewhere, #1239.
- [x] **Answer preview and Confirm.** WorkTask, WorkRunLive: Send answer goes straight through. Draw the preview (posted to the issue as a reply, the session continues, the reserve taken before the first token), Post answer and resume, the undo line, and the terminal route `pi-dispatch chat <id>`. Source: RunParked, #1239.
- [x] **Cannot be answered here.** WorkTask: draw "This question cannot be answered here" with its reasons (pull request park, expired data, no comment route, newer release, the queue lost the job's data), "being answered by run X", the resume count, where to read the question, and the transcript tail. Source: `panels/parked.mjs` p-questions, RunParked.
- [x] **Answer drafts.** WorkTask: draw the draft with its cited sources, Jev's class and probabilities against the 0.80 bar, "Not answered for you: <reason>", and Open the draft, which fills the answer box. Add Drop the draft, Answer myself, Don't draft these (proposes a narrower allow), the "keep as a standing answer" tick and the "Sent from a draft today" row. Source: `panels/run.mjs` p-answer-draft, `panels/answerer.mjs`, #753.
- [x] **Answer rule.** WorkTask: the answer rules page has no home. Draw the rule's card (the draft job's flow, model, tools and $0.05 cap; 30-day sent, edited, dropped and passed-on counts and cost), how much it may do (Classify only, Draft for me, Send without me locked by OQ-051), the allowed and never-drafted categories, and the triggers.json rows read-only. Source: `/parked/rules`, #753, ConsoleNav.
- [x] **Request parts on the task.** WorkTask: links show no host and no new-tab mark, and there is no numbered legend saying who sees each part. Source: #1239.
- [x] **Request author contract.** WorkTask: the call's fields, bounds and refusal sentences, where each part goes, the older-runner fallback, and that extra choices carry no authority. Source: #1238.
- [x] **Task and board as a viewer.** WorkTask, WorkBoard: waiting, draft exists and answered, without any text; board cards with references and lanes, no titles or check names. Source: #772, #1239, #1309.
- [x] **Answering journey.** WorkTask: the journey strip (its steps, and who moves each on) is gone. Source: the old journey card.
- [x] **The count and what it knew.** WorkCouncil: the count lacks "not flagged" and "not on the floor". What it knew lacks earlier decisions and the person's earlier choices. Source: CouncilRun.
- [x] **What a council records.** WorkCouncil: draw What a council can record with its outcome and reason words (thin context among them), a flagged member, and the job's facts: read-only, no forge token. Source: CouncilRun, #1240.
- [x] **Council as a viewer.** WorkCouncil: votes shown as choice keys. Source: CouncilRun.
- [x] **Roadmap requests in Needs you.** WorkRequests, WorkHome: the projects whose roadmap waits for a person, with the request and Decide. Source: PR #1277.
- [x] **Answered through the fleet chat.** WorkTask: an answer sent through the fleet chat says so, to operators only. Source: PR #1343.
- [x] **Waits a person can clear, listed.** WorkRequests: the same subscription, sign-in and unreadable-check waits as Home, as rows. Source: PR #1306, PR #1345.

## #1358: New task

No report found a gap on WorkNewTask.
- [x] **Run options.** WorkNewTask: the draft offers the model, turn limit, image and skill for this one task, and running on a folder with uncommitted work. Source: `pi-dispatch run <folder>` with --provider, --model, --max-turns, --image, --force; `/dispatch run`.

## #1359: Automations

- [x] **Every kind in one list.** WorkAutomations: watch rules, dispatchers and merge grants are not rows. Draw each row's last start and state word (on, shadow, waiting, paused), the By kind counts and the "in shadow or paused" summary. Source: AutomationScreen. Built: the Automations list, `/automation` (#1359).
- [x] **Rule rows.** WorkAutomations: draw the rule number used everywhere, the chips (costs more, reaches, writes, asks, narrows, spent), model and venue under the flow, last run outcome and time, next fire, runs in 30 days, Good to know lines, spent one-shots struck through with how to re-arm, the header numbers, and one group per forge. Source: TriggersScreen, `panels/triggers.mjs` p-tr-next. Built: the Automations list's rows, each opened in place (#1359).
- [x] **Schedule strip.** WorkAutomations: the 7-day schedule strip with quiet hours. Source: `panels/triggers.mjs` p-tr-week, TriggersScreen. Built: The next 7 days on the Automations list (#1359).
- [x] **Starter gallery.** WorkAutomations: 6 of 9 starters, with cost only. Draw each starter's day cap, roles, and repo, folder or both; Applied here (state, when, from where) with Undo; a starter from a folder or a GitHub repo at a full commit, with every file previewed; and the fleet chat proposing a starter as a card. Source: StarterGallery, `panels/starters.mjs` (starter-undo). Built: Starters, `/automation/starters`, and the list's Start from a template (#1359, #1324).
- [x] **Automations as a viewer.** WorkAutomations, WorkAutomation, WorkEventCheck, WorkWatchLearn, WorkResident: draw the line saying what is the operator's, what is held back (purpose, keys, reason codes, page words, samples, query text, log text, decision state) and what stays (the event check, counts, probabilities, fixed question words). Source: TriggersViewer, ResidentsViewer, WatchBoard, DispatcherScreen. Built: the viewer's line on the Automations list and its starters, an automation's page, Check an event, Watch and Learning, and an always-on automation's page (#1359).
- [x] **Agent tokens on automations.** WorkAutomationHistory, WorkAutomationEdit, WorkResident: an agent reads a merge grant but cannot set it; the 9 person-only trigger fields are out of every `dispatch_*` tool's reach; an agent may pause a resident (`dispatch_resident_pause`) but not resume it; agents get ids and counts only. Source: TriggerMergeGrant, TriggerEnvironment, ResidentsScreen, ResidentPage. Built: an automation's Merging, History and Edit tabs, and an always-on automation's page and its list (#1359).
- [x] **Run fields and file-only settings.** WorkAutomation: every `run` field split into Edit here and By hand with the deployment's defaults, the quoted instructions, `run.privateEndpoints`, `run.mayMerge` with its trust-model and queued-job sentences, and local event commands (debounce, review-author allowlist, owning worker, pending follow-up). Source: TriggerDetail. Built: an automation's Edit tab, its parts and at its foot Every field (#1359).
- [x] **Trust model.** WorkAutomation: the checks on every delivery (HMAC, bot-loop guard, permission, dedupe for 31 days, quiet hours, branch protection, caps), the 14-day session, renumbering, and the file-trouble line quoting doctor. Source: TriggerDetail. Built: an automation's Edit tab, Who and what it trusts (#1359).
- [x] **What its jobs get, the rest.** WorkAutomationHistory: add pi per machine; flow and skills with doctor's answer per machine and a warning when the flow is found nowhere; the pool kind (Fixed, Ordered, Random of 1 to 16) and job cap; the subscription allowance; the per-machine marks (same, unknown, only here); the last run's record under each row; and the 10 other states. Source: TriggerEnvironment, `panels/trigger-gets.mjs` p-trigger-gets, p-trigger-gets-how. Built: an automation's History tab, What its jobs get on each machine (#1359).
- [x] **Refusal kinds before a change.** WorkAutomationHistory: Before you change it names one job. Name each refusal kind too: trigger-skew, wait-skew, model-selection-policy-changed. Source: TriggerDetail. Built: an automation's History tab, When a change would refuse a job in line (#1359).
- [x] **Merge grant detail.** WorkAutomationHistory: draw the danger preview of Turn shadow off (what the worker will do, the file diff, doctor's merge-identity check per worker), the audit words merge-grant-on and merge-grant-shadow, file and line limits, manifests and lockfiles, the second agent's review, and the branch rules merging stands on. Draw Resume merging and the banner naming who stopped it. Source: TriggerMergeGrant, `panels/trigger.mjs` p-trigger-merge (merge-gate-resume). Built: an automation's Merging tab (#1359).
- [x] **Edit an existing automation.** WorkAutomationEdit: only adding is drawn. Draw the edit diff and its Confirm text (each change in words, widenings on their own line, when it takes effect, what a host's own copy keeps), Undo "as it was", the stale-page digest refusal, and the refuse-or-warn rules (a cap above the deployment's, first-call bound, mcp-excluded, mcp-server-unknown, loadExclusions). Source: TriggerDetail, TriggerEnvironmentChange. Built: an automation's Edit tab, one preview and one Confirm (#1359, #1456).
- [x] **Change what its jobs get.** WorkAutomationEdit: switches for extensions (packages off, excludeExtensions), MCP servers per machine and tool chips (excludeTools, excludeExtensionTools), with the "N changes, not written yet" bar, Preview and Discard. Source: TriggerEnvironment, TriggerEnvironmentChange, `panels/trigger-gets.mjs` p-trigger-change. Built: the Edit tab's Its jobs get (#1359).
- [x] **Trigger kinds and fields.** WorkAutomationEdit: only "an issue gets a label" is drawn. Draw cron (id, 5 or 6 field pattern, folder, task), the comment phrase (one per forge), PR actions in each forge's words with review states, issue close, a one-shot `once` with its number, run options (progress, statusComment, steer, recover, maxTurns), venue limited to blessed ones, the per-run reserve and undo in the Confirm, paste as JSON, refusals under their field ending "Nothing was changed.", and the restart-the-receiver note. Source: TriggerEditor. Built: New automation, a page for each kind (#1359).
- [x] **Apply a starter.** WorkAutomationEdit: draw the starter's page: its README, what it sets up (parts, flow, role, cap per run, desk with day hold), the apply form (forge and repo, folder, or both; parts to leave out or add; a lower day cap), the preview diff of every file with a clash refused, the files list, and several starters applied in one Confirm. Source: StarterApply, `panels/starters.mjs` (starter-apply). Built: a starter's own page, `/automation/starters/<name>` (#1359, #1324).
- [x] **Its page in full.** WorkResident: draw table, list and text blocks; the answered state (who answered what and when, in /inbox or waiting); and the page states: not switched on, none yet, refused with its reason and the last good page, stale, stopped, not known. Source: ResidentPage, ResidentPageStates. Built: an always-on automation's Overview, Its page in every state (#1359).
- [x] **Folds.** WorkResident: the lifecycle feed (closed codes, /feed), the entry as text with secret markers (only a path is shown), the host's resident audit file, and folds naming the host that holds them, with a link. Source: ResidentDetail. Built: an always-on automation's History, More (#1359).
- [x] **What a resident gets.** WorkResident: image, lease and its holder, each model's input rate and keys by name (folded past two), reach with a grant not holding, what it reads, and its exchange partner. Source: ResidentPage. Built: an always-on automation's Overview, What it gets (#1359).
- [x] **Segments.** WorkResident: only totals. Draw the segment table (started, lasted, why it ended, settled) and the settle rule (ends by 00:00 UTC, reserves the day hold first, settles at a verified exit line or at its reservation). Source: ResidentPage, ResidentsScreen. Built: an always-on automation's History, Segments, the settle rule in its ? (#1359).
- [x] **page.json and how its page works.** WorkResident: the v1 file spec (size limits, the 5 block types and their caps, choice options, link rules), the refusals (page-too-big, page-invalid, page-question-unsupported, page-questions-too-many), and the 7-step flow with its rules (only a person switches it on, an answer is the one way in, free, fails loudly). Source: ResidentPage, ResidentPageFlow. Built: an always-on automation's Overview, folded at the foot of Its page (#1359).
- [x] **Watch sources and rules.** WorkWatchLearn: findings for one rule only. Draw the sources (signature, latest delivery, refusal counters, credential health shown as unknown), the rules (source, reviewed flow, mode, daily cap, cooldown left, suppressed and capped counts), Reload, and the screen before the first finding. Source: WatchScreen, `watch.mjs` p-watch. Built: Watch, `/automation/watch` (#1359).
- [x] **Finding and board.** WorkWatchLearn: an opened finding is described, not drawn. Draw board blocks (number, line, table, note, hypotheses, timeline) and the adopted version; Unfreeze, Revert to a version and Clear; the adoption preview with version check and audit; classifier totals (decisions, known spend, missing costs, the 1,000-finding floor); operator evidence (redacted samples, query text) and the JSON download. Source: WatchBoard, `watch.mjs` (board-unfreeze, board-revert, board-clear). Built: a rule's board, `/automation/watch/board` (#1359).
- [x] **Dispatchers overview.** WorkWatchLearn: one dispatcher is drawn. Draw the numbers (by engine; running, idle, paused; jobs and spend against own caps and the deployment's $25; proposals waiting), Today lanes per dispatcher, one card each with Pause and a paid Resume, How to add one, and Where they meet (inputs table, events several acted on, merged duplicate proposals). Source: DispatchersScreen, `panels/dispatchers.mjs` p-de-*. Built: Learning, every dispatcher, `/automation/dispatchers` (#1359).
- [x] **Dispatcher journal and engine.** WorkWatchLearn: draw the per-event feed (input, Jev questions, answers, probabilities, cost, the one action) with proof words (answered with response id, or uncertain); decisions and dollars against day caps, with events capped before any call; the decision model and thresholds; the Engine panel (Jev service or LLM flow, uptime); jobs started with outcomes and refusals; Pause and Resume; the shadow banner and links to the other dispatchers. Source: DispatcherScreen, DispatcherShadow, `panels/dispatchers.mjs` p-de-*. Built: Learning, one dispatcher in shadow, but for its uptime, which no code reports (#1359).
- [x] **Workflow mode.** WorkWatchLearn: missing entirely. Draw the workflows list, steps as fresh jobs, waits and wake conditions, totals against limits (steps, age, spend, wakes, checkpoint size), waiting events, the checkpoint's provenance (never its text), previewed Pause, Resume and Cancel, and the 7 workflow states. Source: DispatcherWorkflow, `panels/dispatchers.mjs` (workflow-pause, workflow-resume, workflow-cancel). Built: Learning, one dispatcher in steps and one workflow (#1359).
- [x] **Flows map detail.** WorkFlowsMap: draw observed chain wires (count, last), mention wires and the cron re-arm loop; risk badges (unread, injected ai-trigger, PR spend loop) and the chainable ring; the side card for a selected chip (schedule, next fire, last outcome, can chain, chains to, loops); the spent one-shot; unverified and not-at-HEAD drawn; Map and List view, zoom, pan and keyboard; the key; Not on the map counts; the banner for a missing or invalid triggers file; the full-paths opt-in. Source: TopologyScreen. Built: Automations > Map, `/automation/map` (#1359).
- [x] **A model a sign-in does not offer.** WorkAutomationEdit, WorkResidentEdit, WorkModelsEdit: the preview says the ChatGPT sign-in does not offer the chosen model, and the run's refusal names it. Source: PR #1272. Built: an automation's Edit tab and New automation, and an always-on automation's Edit tab (#1359). Moved: its WorkModelsEdit part, to #1361's section below.
- [x] **Check a whole triggers file.** WorkAutomations: paste or upload a triggers file (from git, or edited by hand) and check it before it replaces the live one; writes nothing. Source: `pi-dispatch triggers check`. Built: Check an event, `/automation/check` (#1359).
- [x] **Its log.** WorkResident: the end of the current log and each segment's log (up to 16 MiB), operators only. Source: `pi-dispatch resident logs`, docs/residents.md. Built: an always-on automation's History, Its log, from its own machine (#1359).
- [x] **The fleet chat acted.** WorkResident: a pause made by the fleet chat says so ("the fleet chat's pause, for rob"). Source: PR #1272, PR #1343. Built: an always-on automation's status line (#1359).
- [x] **Learning and watch as forms.** WorkAutomationEdit, WorkWatchLearn: New automation gains the learning kind; add or change a dispatcher, a watch source and a pull source. Source: docs/dispatchers.md, docs/watch.md. Built: New automation's Watch something and Learning forms (`?starts=watch`, `?starts=learning`), with a source's pull block, a watch rule's Edit tab, and Change and Add on Watch and Learning (#1359).
- [x] **A finding's issue.** WorkWatchLearn: the issue a finding keeps, its updated count and severity, closing after quiet (closeAfter), and reopening. Source: docs/watch.md. Built: a rule's board, the issue a finding keeps (#1359).
- [x] **Schedules held by a disagreement.** WorkJobs, WorkAutomation: when machines have different triggers files or time zones every schedule install stops (cron_divergence_refused); name the machine that differs and offer Copy the triggers file. Source: docs/multi-host.md trap 2, worker/src/cron.mjs. Built: an automation's Overview, with Copy the triggers file and Put back, and Fleet's schedules (#1359).
- [x] **A schedule no machine serves.** WorkJobs, WorkAutomation: a schedule whose folder is on no live machine never fires; say so. Source: docs/multi-host.md, specs/requirements.md. Built: an automation's Overview (#1359).
- [x] **Start now on another machine's schedule.** WorkJobs: Start now on a schedule another machine serves goes to that machine's worker, and says so. Source: admin/src/trigger-fire.mjs, #1293. Built: an automation's History, Fire now of the machine that serves it (#1359).

## #1360: System, runs and run pages

- [ ] **Caps and the soft hold.** WorkSystem: Limits draws today's and this week's dollars. Draw job-count caps (day, week, month), token caps, deployment, project and model caps against the 80% line, scoped caps, and "the soft hold refused N today". Source: `panels/overview.mjs` p-caps, OverviewScreen.
- [ ] **Scheduled next.** WorkSystem: In line lacks the next pause window and the next three cron fires. Source: `panels/overview.mjs` p-waitlists, OverviewScreen.
- [ ] **Runs filters and search.** WorkRuns: only All, Needs you and Failed. Draw search by target or job id; project chips with counts; filters for outcome, reason, flow, trigger, host, venue, forge, model and repo; removable chips and Clear; the window. Source: `panels/runs.mjs` p-filters, RunsScreen.
- [ ] **The runs list.** WorkRuns: draw the 24-hour counts by outcome as links with settled spend, Only problems, a reason sentence per row, day headings, tokens and job-cap columns, Older and Newest paging by time, and outcome words such as "Completed, without its flow". Source: `panels/runs.mjs` p-summary, p-runs, RunsScreen, RunLoaded.
- [ ] **Runs source notes.** WorkRuns: mirror off, other hosts unreadable, host coverage, the 2,000-run stop, history unreadable, no match, and an unknown reason token as "no explanation yet". Source: `panels/runs.mjs` p-runs, RunsScreen.
- [ ] **Usage and ended facts.** WorkRun: only the total cost. Draw per-model calls, tokens and cache with the credential source; the token split; exit code; the job-cap bar with the soft-hold line; the ≥$ cost floor with its settled basis; resources (peak memory against size, memory pressure, swap, what the host offered); session continuity and plan. Source: `panels/run.mjs` p-cost, p-models, p-resources, p-session, RunEnded, RunSandboxed.
- [ ] **Lineage.** WorkRun: parent and child runs, depth and refused children, replicas and siblings. Source: `panels/run.mjs` p-chain, RunSandboxed, RunRecovered.
- [ ] **Sandbox facts.** WorkRun, WorkRunLive: one sentence is drawn. Draw the OpenShell policy (mode, providers, placeholders), rule hosts and custody; profile and bundle variables marked placeholder or value; the shadowed name; bundle, live and steer skipped reasons; private endpoints. Source: `panels/run.mjs` p-sandbox, RunSandboxed.
- [ ] **Failed tool calls and the chat command.** WorkRun: failed tool calls kept after the transcript, and the `pi-dispatch chat <job id>` command for a finished run with the reasons when there is none. Source: `panels/run.mjs` p-tail, p-chat, p-terminal.
- [ ] **What it loaded, in full.** WorkRun: only Under the hood. Draw the top line (everything loaded, left out on purpose, a problem), prompt-addition hashes, tool count and removed tools, Used skills, and the fold table with versions and sources; the states (ran without its flow, extension failed, MCP refused or not answering, a host differs with Open <host>, record cut, stopped, no record, refused); the sandbox and trigger rows; the viewer version with no buttons. Source: RunLoaded, LoadedStates.
- [ ] **Kept files.** WorkRun: no Artifacts panel (#920). Draw image thumbnails, text with the secrets-cleaned note, downloads, files not kept with reasons, the retention note, files kept on another host and why that host cannot be asked now, and viewer access. Source: RunEnded.
- [ ] **No-chat status words.** WorkRunLive: queued, recovery queued, answered, being answered, unknowns, queue unreadable, PR park answered on the forge. Source: RunChatStates.
- [ ] **Recovery.** WorkRunLive: one sentence is drawn. Draw the recovery track (attempts, checkpoint markers, slot wait); checkpoints written, failed and skipped; resumed-from; recovery n of 2; replayed, interrupted and not-started calls; the "continues as" id; queued time; stalled re-pick; earlier attempts with their cost; and the ten recovery-* outcome sentences. Source: `panels/run.mjs` p-recovery, RunRecovered.
- [ ] **Merge gate.** WorkRunLive: one line is drawn. Draw each condition (grant, who started it, clean finish, PR, files against paths and floor, second-agent review, checks, switch, merge identity, GitHub's answer), "merged by the gate" against "would merge, left for a person" in shadow with whether a person merged, the left-for-person reasons, and the person's verdict. Source: `panels/run.mjs` p-run-merge, RunMergeGate.
- [ ] **Refused run.** WorkRunLive: draw re-run disabled with its reason, the rule that said no and the venue floor, the count of the same reason in 24 hours, a docs link, the host's beat, doctor summary and queue, and "no workspace to open". Source: `panels/run.mjs` p-why, p-host, RunRefused, JourneyFailure.
- [ ] **Live progress.** WorkRunLive: draw turn n of maxTurns, the step count with failed, the running tool with its timer, phase ticks, the run's note, transcript kind filters with folded args and results (a failed one opens), and the short link `/run/<repo>/<n>`. Source: RunLive.
- [ ] **Workspace row.** WorkRunLive: one "Open a shell" state. Draw who has a shell open, Open in browser, Watch (observer mode), End and the copy command; Found something? (add to trigger instructions, or fork with a message); the per-outcome lines (Try it before you merge, Reproduce it, Look before you answer, Prepare from this run, Opens when it ends plus Steer, nothing to open); operator only. Source: RunWorkspace, RunWorkspaceStates.
- [ ] **Run as a viewer.** WorkRunLive: one sentence is drawn. Draw the viewer banner, chat replaced by "for operators", the inbox without Withdraw, no Cancel, re-run or commands, stale progress, a failed run with no reason, an unknown reason token with "no explanation yet", and the merge gate as a viewer reads it. Source: RunViewer, RunMergeGate.
- [ ] **Failure journey.** WorkRunLive: the journey strip (its steps, and who moves each on) is gone. Source: JourneyFailure.
- [ ] **Unpin preview.** WorkKeptPage: draw it: leaves Home everywhere, the file is untouched, a resident-pinned page is held unpinned for 7 days, audited as artifact-unpin. Source: ArtifactStates.
- [ ] **Render settings.** WorkKeptPage: three settings are collapsed into one. Draw scripts on, scripts off but HTML, and HTML off as text. Source: ArtifactPage, ArtifactStates.
- [ ] **What a button may send.** WorkKeptPage: five navigations and any action's preview except a setup one, the rest dropped; one ask at a time, the others dropped and counted. Source: ArtifactButtonPreview.
- [ ] **Frame and access.** WorkKeptPage: the frame-allows list with what no policy closes, and who sees what (an agent token cannot open the file; residents pin only their own pages). Source: ArtifactPage.
- [ ] **Pin and End.** WorkSandboxes: named in a sentence only. Draw their previews: the pin window, and End of the exact shell. Source: SandboxesScreen.
- [ ] **Open now.** WorkSandboxes: no Attach or End, no host or opening time, no copy command, and nothing on when Open in browser is offered (enrolled host, writable session, wider than a phone). Draw the driver's Let operators watch toggle. Source: `panels/sandboxes.mjs` p-sb-browser, p-sb-run, SandboxesScreen.
- [ ] **Fresh sandbox.** WorkSandboxes: draw Review settings with the trigger to prepare it as, a ref (branch, tag, SHA or `pr:42`), retention and pin window, and what pi can load in the shell. Source: `panels/sandboxes.mjs` p-sb-new, SandboxesScreen.
- [ ] **Opener and publication states.** WorkSandboxes: opener install and import, the host SSH settings, and the stale, missing, unreadable and truncated publication states. Source: SandboxesScreen.
- [ ] **Zero touch numbers.** WorkZeroTouch: draw the 7, 30 and 90 day window; the touch rate against the 5% goal with Under, Above and High words and a sparkline; the zero-touch streak and 30-day badge; waiting for a person (hours, median, now); the answered-from-a-draft tile. Source: `panels/zero-touch.mjs` p-zt-streak, p-zt-wait, ZeroTouchScreen.
- [ ] **Zero touch by project.** WorkZeroTouch: meters with the goal tick, change against the prior 30 days, days since the last touch, opens to repositories, Open as runs. Source: ZeroTouchScreen.
- [ ] **Causes.** WorkZeroTouch: What needed a person, as stacked bars of six causes across the fleet, each linked to its fix. Source: `panels/zero-touch.mjs` p-zt-causes, ZeroTouchScreen.
- [ ] **Grouping and settling.** WorkZeroTouch: the paid grouping job, Name this group, fixed groups listed with "none since", the triggers.json diff behind Add to instructions, Preview settling for unfinished accounting, the touched-runs list, and partial-coverage notes. Source: `panels/zero-touch.mjs` p-zt-questions (zero-touch-group, zero-touch-name, zero-touch-settle), ZeroTouchScreen.
- [ ] **Zero touch as a viewer.** WorkZeroTouch: no question groups, no person on a fix, no instruction text, the Sandboxes tab hidden. Source: ZeroTouchViewer.
- [ ] **A job still in line.** WorkRunLive, WorkTask: the run page of a queued job says what holds it and what a person can do. Source: PR #1305.
- [ ] **Model roles row.** WorkRun: the job's model and billing class, the candidate each role took, and the roles left out. Source: PR #1272.
- [ ] **Raw log.** WorkRun, under Under the hood: the run's captured log, operators only, never sent to a model. Source: `/dispatch logs <jobId>`.
- [ ] **Limits it ran under.** WorkRun: the three limits with their basis, the last step and last activity, and whether the 70% cost, turn and time warnings went out. Source: docs/job-limits.md, REQ-JOB-ACTIVITY-LIMITS.
- [ ] **Publish a port.** WorkSandboxes: open a kept workspace with a port published to 127.0.0.1 (refused while egress is on), to reach a dev server from your browser. Source: `pi-dispatch sandbox <id> --publish`, docs/sandbox.md.

## #1361: Fleet, jobs, spend and models

- [ ] **Cancel a waiting job.** WorkFleet: In line rows offer Start now, Open or Upgrade. A job waiting for a slot has no Cancel. Source: `panels/overview.mjs` p-waitlists (cancel-queued).
- [ ] **Doctor counts and the stale host.** WorkFleet: failing, warning and passing counts per host; the stale-host card with Pause pi-jobs@build3; mini2's memory and CPU reserved for always-on automations. Source: FleetScreen.
- [ ] **Venues tab.** WorkFleet: the tab and Compare all venues point to nothing. Draw the four-venue matrix with blessed and default hosts, properties, what each serves, who holds credentials, and build3's floor. Source: `panels/fleet.mjs` p-venues, FleetScreen, VenueDetail.
- [ ] **Fleet and host as a viewer.** WorkFleet, WorkHost, WorkJobs: every action hidden; "Valkey answers" in place of the address; "Failure reasons are shown to operators only."; held check names hidden; doctor commands as a placeholder; the line saying what is the operator's; doctor visible to both roles. Source: FleetViewer, FleetPartPaused, HostDetail.
- [ ] **Bulk retry and remove.** WorkJobs: Retry all and Remove all have no filter by queue or repository. Draw the preview listing each job's reserve and the total (an unknown reserve included), Why each failed in the queue's own text, and the per-job results with Reload. Source: `panels/fleet.mjs` p-failed, FleetScreen, FleetPartPaused.
- [ ] **Held and delayed detail.** WorkJobs: draw the worker label (`after … + ci-green`), time waited and checks used of 96, Edit for a held job's time or check, retry backoff as "attempt 2 of 3 in 4m", the delayed split into cron, held and other, and the folded list of deferrals. Source: FleetScreen, FleetPartPaused, OverviewScreen.
- [ ] **Queue errors and resume previews.** WorkJobs: queue error rows, and the paid Resume of one queue or of everything, whose preview says how many jobs wait and why no single reserve applies. Source: `panels/fleet.mjs` p-queues, p-fleetbar, FleetScreen, FleetPartPaused.
- [ ] **More fleet states.** WorkJobs: a pause that did not reach every queue, an unreadable host registry, a held set too large to read, and, with two Valkeys, "pause reaches both" and the refused resume with its command. Source: FleetPartPaused.
- [ ] **Job rows and action previews.** WorkHost: no Cancel on its job rows, and the Pause its own queue and Run the doctor previews are not drawn. Source: HostDetail, FleetScreen.
- [ ] **Consumers and heartbeat.** WorkHost: each queue consumer (responding, stopped, stalled, unknown) with last fetch and last job, heartbeat age with "late" past 1 minute, routes, and the rule that a fresh heartbeat cannot override a stopped consumer. Source: `panels/host.mjs` p-hostjobs, FleetScreen, HostDetail.
- [ ] **Registry row.** WorkHost: start, pid, concurrency, image digest, time zone, queues, venues and floor, the secret profiles that route jobs here, the fleet fingerprints, the last beat, expiry and clock skew. Source: `panels/host.mjs` p-hostrow, HostDetail.
- [ ] **Doctor in full.** WorkHost: the stale-result warning, the 33 section chips, each check's fix and command, and the other states (replaced by a hand run, more than 8, all passing, unreadable, never published with "run pi-dispatch doctor"). Source: FleetScreen, HostDetail.
- [ ] **Host budget.** WorkHost: Room shows slots, memory and disk. Draw CPU; memory and CPU as promised, held by an orphan and free; how the budget was set and its alternative words; waiters and the room kept for the oldest; hostShare and minJobs; the CPU reserve; whether old containers were listed; memory and CPU reserved for always-on automations outside the slots. Source: `panels/host.mjs` p-hostcap, HostDetail.
- [ ] **Last 7 days.** WorkHost: four numbers only. Draw busy, idle and no-history shares; average and peak slots; time full; wait p95; the 6-hour bar chart (peak tick, slot line, hatched no history); promised and used shares; projects by run time; the "Jobs only" caveat; truncation. Source: HostDetail.
- [ ] **Retained workspaces and terminal target.** WorkHost: retained workspaces, and the terminal target setting (SSH target, paths, shell). Source: `panels/host.mjs` p-hostsandboxes (sandbox-host-set).
- [ ] **A venue in full.** WorkHost: one phrase per venue. Draw the 14 properties, each with its question, key and word (enforced, asserted, absent), who asserts it, armedBy (PI_EGRESS) and observedBy, whether a host floor asks for it and whether the venue meets it; and live transcript, steering, recovery and sandbox shell as yes, no or with the image. Fix "checked, not promised": an asserted property cannot be checked. Source: `panels/venue.mjs` p-venue-*, VenueDetail.
- [ ] **Venue switch and OpenShell.** WorkHost: a page and switch per venue (local, podman, openshell, openshell-bind); OpenShell engine, mode and gateway word per host (not local, refusing jobs as `openshell-gateway-not-local`; unread; not published) with the loopback gateway fix; a line for workers that published nothing. Source: VenueDetail.
- [ ] **Spend range and filters.** WorkSpend: fixed to this week. Draw the range picker (24h, 7d, 30d, 90d, month to date) and the project chips that scope the page. Source: `panels/spend.mjs` p-week, SpendScreen.
- [ ] **Today, tokens and job sizes.** WorkSpend: today split into metered and held, the daily cap line and the held dashed top on today's bar; tokens today against the token cap; average cost per run; by flow and by model; the job-size histogram against the $2.00 job cap; metered against plan (plan:kimi); `?paths=full`. Source: `panels/spend.mjs`, `panels/insights.mjs`, SpendScreen.
- [ ] **Caps panel.** WorkSpend: every cap window, with the 80% tick on job windows. Source: SpendScreen.
- [ ] **What if.** WorkSpend, WorkSpendViews: on Spend and on Breakdown, the same runs on another model and per flow, with coverage, the rates version, the closest priced ids for an unknown model, the seeded band, and the note on outcome uncertainty. Source: `panels/spend.mjs` p-whatif, `panels/insights.mjs`, SpendScreen, SpendBreakdown.
- [ ] **Budget split writes.** WorkSpendViews: History and Set priorities are bare buttons. Draw history rows (writer kind, outcome, refusal reason, plan) with Revert and its confirm, the priorities form (weight 0 to 1000, days) with its preview, the "over" glyph on a row, and Edit envelope. Source: `panels/insights.mjs` p-envelope, p-priorities, p-split-history (envelope-set, priorities-set, allocation-revert), SpendBudgetSplit.
- [ ] **Budget split detail.** WorkSpendViews: the Envelope card (window, floors, default weights, step, interval, plan length, file, digest per host); Why the plan says so (escaped agent text, operators only); allocation-cap and dollar-cap refusal counts; the states (changed outside, host differs, no envelope, no split, newer writer, queue silent, expected-key mismatch); the viewer rule. Source: `panels/insights.mjs` p-plan-reasons, p-split-counts, p-split-states, SpendBudgetSplit.
- [ ] **Capacity per host.** WorkSpendViews: the hourly chart per host (bar, peak tick, slot line, hatched no data); average and peak slots, how often full, promised memory and CPU, CPU used, wait, projects by run time; the "Jobs only" banner; truncated history; Coverage counts; other states. Source: SpendCapacity.
- [ ] **Breakdown in full.** WorkSpendViews: only the top row per dimension. Draw the four numbers; daily spend with money marks and the cumulative line; daily by flow (top four, one scale); full tables by trigger, repository (no-project bucket, last folder) and model; plan rows with the dashed API-rate bar and plan verdicts; the provenance line (unmetered, unledgered, drifted rates, truncated ledgers); the money classes named (plan:id, $0 unrated, a dash for unknown, ~~ seeded); the Last folder or Full paths switch; the viewer rule; other states. Source: SpendBreakdown.
- [ ] **Models in use.** WorkModels: per model the provider, failover price status, dollar windows, model-window spend, cap and state (a trigger-policy refusal among them). Source: ModelsScreen.
- [ ] **Model and subscription waits.** WorkFleet, WorkJobs, WorkModels: a model wait naming each candidate tried, what holds it and when it frees; a role or pool giving way to the next model of the same billing class; the wait words for a paused dispatcher, a chained child and a recovery retry. Source: PR #1302, PR #1304, PR #1305.
- [ ] **Machine list states and filters.** WorkFleet: late beat, row not read, read in part ("at least N beating"), no machine registered, consumer failed, shared jobs only, own queue paused; filters by label, venue, state and version. Source: admin/src/console/panels/fleet.mjs.
- [ ] **A worker with no name.** WorkFleet, WorkHost: doctor warns routing is off and a recovery can land on a machine without its checkpoint; offer to set the name. Source: worker/src/doctor.mjs.
- [ ] **Description is a new field.** WorkHostSettings draws a machine's description; the registry has none yet, so it is added. Source: worker/src/host-registry.mjs.
- [ ] **The console's own machine.** WorkHost, WorkSetup: the console service (state, version, restart), its --host-setup grant, the folder it reads, and a console on a machine with no worker. Source: docs/service.md, docs/console.md.
- [ ] **Window counter repair.** WorkSystem, WorkSpend: when doctor reports dollars.window-reset (a flushed Valkey reopens a cap), a button restores the counter instead of a valkey-cli command. Source: docs/costs.md.
- [ ] **Subscription plans.** WorkSpendViews (Breakdown): a form for subscriptions.json: price, counterfactual model, quota windows, plans only being considered. Source: docs/costs.md.
- [ ] **Portfolio manager setup.** WorkSpendViews (Budget split): set it up (folder, floor, priorities, report channel) and turn it off (stop the manager, stop every plan, remove the split). Source: docs/portfolio-manager.md.
- [ ] **Model lifecycle checks.** WorkModelsEdit: a form for model-proposals.json (providers to check, notice days, replacements) and declared cheaper routes. Source: docs/model-proposals.md.
- [ ] **Canary as a button.** WorkModelsEdit draws the canary form; today a canary runs only on the host because a worker restart would cut it off. Build the button once a canary survives a worker restart. Source: docs/canary.md, owner 9 Dec (buttons).
- [ ] **A model a sign-in does not offer, on Models.** WorkModelsEdit: a role or pool's preview says the ChatGPT sign-in does not offer the chosen model, and the run's refusal names it, as an automation's and an always-on automation's Edit tabs say it since #1359. Source: PR #1272, moved from #1359's section.

## #1362: Settings, security and sign-in

- [ ] **Forges and receivers.** WorkSettings: each forge is one line with Manage. Draw the triggers that arm it, auth source and per-job token, delivery verification and de-duplication, `GITHUB_INGEST` (webhook, poll, both) and polling, who may fire, the 404 for an unconfigured forge, live receivers (host, port, beat), taken and refused counts by outcome over 24 hours, and the warnings (no receiver, only unauthorized traffic, 503s, restart needed). Source: `panels/connections.mjs` p-forges, ConnectionsScreen.
- [ ] **Egress and endpoints.** WorkSettings: egress posture, allowlist and each host's proxy check; model endpoints with slots, leases and capacity; the private endpoints table. Source: `panels/connections.mjs` p-egress, p-endpoints, p-private-endpoints, ConnectionsScreen.
- [ ] **Provider keys.** WorkSettings: Add or Replace with a write-only value and preview, the default badge, Get API key, and the official guides. Source: `panels/provider-keys.mjs` p-provider-keys, ConnectionsScreen.
- [ ] **Subscription sign-in.** WorkSettings: adapter, owner host, health and expiry; Google AI Ultra client kind, terms, notice and expected weekly sign-in end (#1397); sign in, sign out, usage and trial; the guides. Source: `panels/subscription-auth.mjs` p-subscription-auth, ConnectionsScreen, #1293.
- [ ] **Environment, packages and forge comments.** WorkSettings: the deployment environment (.env keys, where the shell and .env disagree), staged packages, and forge comments as a notice route. Source: `panels/connections.mjs` p-env, p-packages, p-notify, ConnectionsScreen.
- [ ] **Connections rules.** WorkSettings: the viewer, read-only and no-JS rules. Source: ConnectionsScreen.
- [ ] **Secrets writes.** WorkSecurity: a list only. Draw Remove (confirm with diff, "refused before spend", Undo) and Declare a resolver (profile or bundle, dotenv or json, inside the resolver roots, a relative path refused). Source: `panels/secrets.mjs` p-secret-add (secret-profile-add, secret-profile-remove, secret-bundle-add, secret-bundle-remove), SecretsScreen, #1293.
- [ ] **Secrets detail.** WorkSecurity: profile source and ambiguity, the resolver roots check, the live hosts that serve each profile, each bundle's endpoint hosts, What a run gets (the five bundle exclusions included), and the viewer rule. Source: `panels/secrets.mjs` p-secret-profiles, p-secret-bundles, p-secret-help, SecretsScreen.
- [ ] **Updates states.** WorkSecurity: the Run a canary form (pick a trigger, see the reserve); Adopt per host with pending, overdue and partial; Undo; a stale look; How it keeps up (canary trigger and cap); Recently adopted; the viewer rule. Source: `panels/updates.mjs` p-up-*, UpdatesScreen.
- [ ] **Audit log.** WorkSecurity: search and filters for who, role, action and outcome (agent; none written as anonymous); Seq, Outcome and Reason columns; the damaged row with what to do and the not-verified rows after it; 50 a page; About this log; operators only, with no Audit log for viewers. Source: `panels/audit.mjs` p-audit-filter, p-audit-chain, p-audit-about, AuditScreen.
- [ ] **Why a session ended.** WorkSignIn: 60 minutes idle, 12 hours max, revoked, role changed, all ended, signed out elsewhere, restart, device removed. Source: SignIn.
- [ ] **Why a sign-in was refused.** WorkSignIn: wrong token, bad code, used or expired link, 5 a minute, tokens file, audit log; why "this computer" failed; "Console not reachable, retrying". Source: SignIn.
- [ ] **Sign-in flow.** WorkSignIn: the 4-character match code with its waiting, Allow, Deny and 1-minute states; the button hidden where no window can show; Remember hidden on a Windows host or plain HTTP; return to the requested page; the pi-dispatch.localhost footer; the LAN variant (PI_CONSOLE_LAN=1, Ask the host to let me in, device address); the full No code yet commands with copy; the token disclosure. Source: SignIn.
- [ ] **One-time link states.** WorkSignIn: used, expired or unknown (with the new-link command and Sign in with a token instead), already signed in, no code, no JavaScript. Source: AccessStates.
- [ ] **Read-only console.** WorkSignIn: the PI_CONSOLE_READ_ONLY=1 mode (top-bar chip, banner, no forms, the terminal for talking to a run). The card draws a different "host files read-only" state. Source: AccessStates.
- [ ] **Restart banner.** WorkSignIn: the banner on every page for every role, with the .env-missing and Valkey-refused cases. Source: AccessStates.
- [ ] **Error pages.** WorkSignIn: a 404 naming the requested id with the search pre-filled; the short-link 404 (`/run/acme/web/999` searches acme/web#999, two forges with the same path open the search); the short-link 503 "cannot tell whether it has a run"; 421 with the refused Host and the SSH tunnel command; 400 naming the field. Source: ErrorPage.
- [ ] **Remembered browsers.** WorkSignIn: the one-time Remember this browser or Not now after a token sign-in (never for an agent token or a viewer invitation); the remembered-when column; a viewer sees only their own browsers; the Sign everyone out preview (sessions end, browsers forgotten, unopened links stop, tokens keep working). Source: DevicesScreen, `panels/devices.mjs`.
- [ ] **Agent run grants.** WorkSecurity (What agent tokens may do): PI_DISPATCH_RUN_ROOTS, PI_DISPATCH_RUN_PER_HOUR and PI_DISPATCH_AGENT_WRITES become a person's controls (owner, 10 Dec), never an agent token's. The build first amends the requirements that keep them in the process environment. Source: docs/console.md Delegated agent control, specs/requirements.md.
- [ ] **Global persona, skills and providers.** WorkSettings, WorkSkills: show and edit the global persona, the global skills and the custom providers in the overlay models.json. Source: docs/global-pi-overlay.md.
- [ ] **Wait profiles.** WorkSettingsEdit: declare PI_WAIT_PROFILES; it needs a roots variable first, as secret resolvers have, so the .env editor must not just write it. Source: docs/wait-for.md.
- [ ] **Folders on every machine.** WorkSettings (Connections): folders on each machine, and adding one that machine's worker checks. Source: docs/multi-host.md.
- [ ] **Look for updates now.** WorkSecurity (Updates): Look now, beside the daily look. Source: `pi-dispatch updates look`.
- [ ] **Secrets on each machine.** WorkSecurity (Secrets): resolve each bundle on a machine and show the names it gives, never values. Source: `pi-dispatch doctor --secrets`.

## #1363: Projects, roadmap, timeline and lists

- [ ] **Project list facts.** WorkProjects: each project's roadmap mode and blocked count, and the "parked requests hold up N items" summary. Source: ProjectsScreen.
- [ ] **New project.** WorkProjects: no create flow behind New project. Source: ProjectDetail, `panels/config.mjs` cf-projects (project-add).
- [ ] **Project Runs tab.** WorkProject: the project's Runs tab is gone. Source: `panels/project.mjs` p-proj-*.
- [ ] **Project overview facts.** WorkProject: Recent runs (council runs and roadmap updates included), a settings summary (members, loads, bundle), and the spend floor and weight. Source: ProjectHome.
- [ ] **Job size chart and call.** WorkProjectSettings: the chart of peak memory per run with OOM marked, its verdicts, and the exact `dispatch_limit_edit` call with Copy. Source: `panels/project.mjs` p-proj-*, ProjectDetail.
- [ ] **Member edit diff.** WorkProjectSettings: the projects-file diff in the member Edit preview. Source: ProjectDetail.
- [ ] **Runs and triggers here.** WorkProjectSettings: the triggers that ran here, and the 24-hour runs card naming the worst run. Source: `panels/project.mjs` p-proj-*, ProjectDetail.
- [ ] **Loads in full.** WorkProjectSettings: Used skills over 7 days, Open build3 on the line where hosts differ, and the incomplete, same and none states. Source: ProjectLoads.
- [ ] **Council notes, shadow record, Back to shadow.** WorkProjectSettings: the decision notes editor with preview and Draft them with the fleet chat; the full shadow record (what it would have settled against what the person chose, misses, sent on anyway, council cost); the danger preview of Let the council decide, closed below the bar with how far to go; Back to shadow as its undo. Built by #1242: the editor, its draft, the shadow record and how far there is to go; the danger preview and Back to shadow wait for #1241. Source: #1241, #1242.
- [ ] **Roadmap settings as controls.** WorkRoadmap: How it is kept is sentences. Draw the "may change alone" checkboxes (reorder, move between Next and Later, add to Later, into or out of Now, drop to Not planned); Drive gated by its shadow bar (4 of 10; 10 starts with at least 9 the same); the flow's folder and model and the trigger drive starts runs with; the goals editor with Save and Draft with the fleet chat; Preview changes (narrowing at once, widening with Confirm); the fleet chat panel; the Never, in any mode list. Source: RoadmapSettings.
- [ ] **Lanes and controls.** WorkRoadmap: the folded Not planned lane, drag and the Move menu on a project roadmap, the drive stop and resume controls, and the repository filter. Source: `panels/roadmap.mjs` p-roadmap-lanes (roadmap-move, roadmap-drive-*), RoadmapPage.
- [ ] **Item marks and facts.** WorkRoadmap, WorkRoadmapItem: the three authorship marks (issue, flow, pi-dispatch), an item's spend so far, and the roadmap requests the council settled when roadmap is in its mandate. Source: RoadmapPage.
- [ ] **Done and person waits.** WorkRoadmap, WorkTimeline: items closed in the last 14 days as done bars (a check, or a cross for not planned), and waits for a person (a resident's question naming an item, the flow's waitsFor such as a PR awaiting review) drawn from when the wait began. Source: RoadmapGantt, ProjectsTimeline.
- [ ] **Projects as a viewer.** WorkRoadmap, WorkLists, WorkProject, WorkProjectSettings: viewers see refs, lanes, statuses and facts, not titles, reasons or goals; council notes hidden; project settings with no forms or Delete; no Open build3. Source: RoadmapPage, RoadmapGantt, RoadmapSettings, RoadmapLists, ProjectDetail, ProjectLoads.
- [ ] **Roadmap states and Update now.** WorkRoadmapRun: draw first update running, advise's Review and apply (audited roadmap-apply), clamped, stale plan (plan-stale), no plan (plan-absent), drive holding on a spent allocation, item closed on the forge, as a viewer, and the paid preview of Update now. Source: RoadmapStates, RoadmapPage.
- [ ] **Roadmap checks.** WorkRoadmapRun: "pinned items stay" and "what happened since the last update". Source: RoadmapUpdate.
- [ ] **Roadmap flow contract.** WorkRoadmapRun: the snapshot `/job/roadmap.json` and the plan `/outbox/roadmap.json` (lanes as refs, reasons, forecasts, proposed dependencies, basis, goals proposal), the refusal rules (unknown keys, stale basis), and the outcome words. Source: RoadmapContract.
- [ ] **Timeline controls.** WorkTimeline: the project filter and Only what is blocked or parked; central lists' header rows with their table; Parked with Decide, the on-goal-path flag and most-impact-first order; Blocked for how long; goal diamonds. Source: ProjectsTimeline.
- [ ] **List management.** WorkLists: the Add a list form (id, name, up to 10 projects, goals, Now limit, the move-and-pin switch) with its preview; About this list with Change the list and Delete the list; Not on the list with Add to Now, Next or Later; Pin and Unpin with Confirm, and the preview when a move passes the Now limit; item marks (PR, pinned, blocked on the forge); the No list yet state; `?id=` addressing. Source: RoadmapLists, `panels/lists.mjs`, `panels/roadmap.mjs` (roadmap-pin, roadmap-unpin).
- [ ] **Agent tokens on lists.** WorkLists: an agent reads a list by id and reference only, with no name or goals. Source: RoadmapLists.
- [ ] **Adding and making items.** WorkRoadmapItem, WorkRoadmap: being added, being made, made with Undo (the issue stays open), no machine took it, not known whether it was made, which repository for a bare #n, and the refusal on Azure DevOps. Source: PR #1330.
- [ ] **Who put it there.** WorkRoadmap: lane marks for put here by an agent, a job or a resident; pinned by you; blocked; the open pull request chip. Source: PR #1281, PR #1282, PR #1303.
- [ ] **Why drive started nothing.** WorkRoadmap: Now empty, Now full, nothing to start, no trigger, queue unread, nothing a person put in Now. Source: PR #1279, PR #1281.
- [ ] **Keep as is, lanes or timeline, drive off.** WorkRoadmap, WorkRoadmapRun: Keep as is on a waiting request or a whole proposal (roadmap-dismiss); which view the tab opens on (roadmap-view); turning one project's drive off (roadmap-drive-off). Source: admin/src/action-policy.mjs.
- [ ] **Project name.** WorkProjectSettings: set or clear a project's display name. Source: docs/projects.md.

## #1364: The assistant

- [ ] **Write marks.** WorkAssistant: only an automation preview is drawn. Draw the four marks (does it alone, you confirm, you confirm on a card, person only), each described and linked, and the rule that outside text turns "alone" into "confirm". Source: FleetChatConfirm.
- [ ] **Approvals in the chat.** WorkAssistant: the console preview inline, headed "Asked by the fleet chat" and using the person's own ticket, with Cancel; the audit row naming the person and the chat; an answer or decision drafted as a card in its choice, written, sent and changed-so-refused forms. Source: FleetChatConfirm.
- [ ] **Message parts.** WorkAssistant: folded thought; tool-call rows (tool name; done, running or waiting for approval; a link to what it read), with reads that held outside text marked "Text from the run, not an instruction"; the safe markdown subset; tool-call count and time per answer; ask tools as buttons and forms (`dispatch_ask_choice`, `dispatch_ask_roles`); the triggers-file diff inside an approval; streaming with Stop. Source: FleetChat, `panels/chat.mjs`.
- [ ] **Modes and conversations.** WorkAssistant: only the side panel is drawn. Draw the full page; the ⌘K overlay (page dimmed, Escape closes); the Sidebar, Overlay and Page switch; the closed rail with its count of waiting approvals; open or closed remembered per person; the conversation list; the removable "About: <page>" context that moves with the page; the This conversation panel (spent, tool calls, write mode and since when, what it did alone). Source: `panels/chat.mjs` p-chat-list, p-chat-about, FleetChat, FleetChatSidebar, FleetChatOverlay.
- [ ] **As an always-on automation.** WorkAssistant: the status line (state, model, where its login came from, today's spend against its day hold); its states (fleet paused, day hold spent, stopped, starting, entry refused, no model login yet, login expired); switching it on (choose the model, $2 day hold); the line under Settings that links its resident page. Source: `panels/chat.mjs` p-chat-resident, fleet-chat-declare, FleetChatStates.
- [ ] **Its rules and engine.** WorkAssistant: What it never does; who may chat (a viewer reads "for operators", an agent token is refused); the console-side credential rules; the engine's five layers, each tool with its approval, pinned versions, libraries checked, readable by viewers. Source: FleetChatStates, FleetChatEngine.
- [ ] **Roadmaps and requests in the chat.** WorkAssistant: reading a roadmap and moving, pinning, unpinning or applying it, turning drive on when its bar is met (the chat's dispatch_roadmap_drive_on runs without asking then), and reading a request and its council when asked why a task waits. Source: RoadmapElsewhere, RequestElsewhere.
- [ ] **A proposal card for every chat tool.** WorkAssistant: trigger_edit, trigger_delete, trigger_fire, starter_undo; resume, cancel, merge_stop; pause_add, pause_edit, pause_delete, limit_add, limit_delete; project_add, project_edit, project_delete; resident_add, resident_edit, resident_delete, resident_resume, resident_restart; artifact_pin, artifact_unpin; roadmap_add, roadmap_make, roadmap_dismiss, roadmap_view, roadmap_drive_on, roadmap_drive_off, roadmap_drive_stop; list_move, list_pin, list_unpin. Source: admin/src/chat-service.mjs.
- [ ] **The same powers as the console.** WorkAssistant, WorkMap: nine tools exist only in the operator's pi extension (dispatch_set, dispatch_run, dispatch_rerun, dispatch_retry_failed, dispatch_remove_failed, dispatch_wait_cancel, dispatch_envelope_set, dispatch_priorities_set, dispatch_allocation_revert). The chat gains them as proposals a person confirms, as the owner decided on 10 Dec. Source: admin/src/index.ts.

## #1365: First run

- [ ] **First automations.** WorkFirstRun: the first-trigger recipes with the planner's diff and Start from scratch, the Connect GitHub terminal path, and In a terminal instead. Source: `panels/setup.mjs` p-setup-way, SetupScreen.
- [ ] **Setup chat and forms.** WorkFirstRun: "Rather talk it through?" is only an input box. Draw the chat asking use, forge and models one at a time with ask cards; the combined starters preview with Show every file; per-step progress; switching to forms with answers kept; and the forms (multi-select starters, a model for the strong and the cheap role). Source: SetupChat, SetupQuestions, #1267.
- [ ] **Ready.** WorkFirstRun: the ready list; the one terminal step, why it needs a terminal and what runs until then (`setup github --no-webhook`); What happens next with the starters' next fires and how to start a run now; a message that looks like a key held back as Not sent. Source: `panels/setup.mjs` p-setup-ready, SetupReady, #1267.
- [ ] **Who sees setup.** WorkFirstRun: the viewer, agent and read-only operator rules. Source: SetupScreen.
- [ ] **Setup journey.** WorkFirstRun: the journey strip (its steps, and who moves each on) is gone. Source: JourneySetup.
- [ ] **More services.** WorkSetup: Valkey, the network keeper, the console service, the GitHub poller and the watch collector as rows; Uninstall; the unit preview. Source: worker/src/setup-actions.mjs, `pi-dispatch service uninstall`, `pi-dispatch-receiver poll` and `watch`.
- [ ] **No host setup, and refusals.** WorkSetup: a console started without --host-setup (service buttons and browser sign-in off, and why the browser cannot turn them on), a stale setup lock, Windows or system units, and the refusals unsafe-entry, foreign-service, manager-unavailable and unsafe-dependencies; root steps such as loginctl enable-linger shown as steps on the host. Source: worker/src/setup-contract.mjs, docs/console.md, #1354.

## Feature issues

### #1239: the whole request

- [x] **The Council fold.** WorkTask: a Council fold with each member's vote and reason, beside the split. In short and the Details sections are drawn (WorkTask, WorkNeedsYou). Source: #1239.

### #1242: council settings

- [x] **Mandate changes from the chat.** WorkAssistant: a chat card where narrowing the council's mandate applies at once with Undo and widening waits for a Confirm. Source: #1242.
- [x] **Council off for one automation.** WorkAutomationEdit: the switch that turns the project's council off for this automation's runs. Source: #1242.

### #1263: a desk's read-only forge view

- [ ] **Issue text through the worker.** WorkResident: issue text fetched through the worker and marked as text from outside. What it gets lists Forge read, and no forge write for a model side. Source: #1263.

### #1264: OAuth-only MCP servers

- [ ] **OAuth through the host's broker.** WorkSettings: HubSpot is one line with Add. Draw the OAuth sign-in, the grant's state and refresh, which automation's runs get a short token, and Revoke. Source: #1264.

### #1265: the GitHub App from the browser

- [ ] **Create the GitHub App.** WorkFirstRun, WorkSettings: only named. Draw Create the GitHub App, the trip to GitHub and back, "key written on the host", and the merge identity's second App. Source: #1265.

### #1266: talk to a resident

- [ ] **Talk to a resident.** WorkResident: a message box, its thread and answers on the resident's page, resident-to-resident messages, and the audit trail. Source: #1266.

### #1268: workflow dispatchers' child jobs

- [ ] **Child jobs and wake matching.** WorkWatchLearn, WorkAutomations: the child jobs a learning automation started, each with its step and task, and wake matching (`wake.sameFields`). Source: #1268.

### #1271: the Kept pages tab

- [ ] **Kept pages tab.** WorkRuns: the tab name only. Draw the list (newest first: run or resident, host, size, kept when, until when, Open), the hosts it could not read, and the viewer rule. Source: #1271.

### #1293: everything in the browser

- [ ] **Host controls.** WorkHost: an egress switch, a concurrency field with its fix button, workspace retention with idle minutes, an overlay-extensions switch, the opener setting, leftover containers with Remove and Remove all, and Resume when two Valkeys disagree. Source: #1293.
- [ ] **Browser terminal.** WorkHost, WorkRunLive, WorkSandboxes: a per-host browser-terminal switch, and the ssh line folded as a fallback only. Source: #1293.
- [ ] **Secret values and bindings.** WorkSecurity, WorkIntegrations, WorkProjectSettings: a write-only secret value form, and binding a bundle on the project page. Source: #1293.
- [ ] **General and connections controls.** WorkSettings: a Run progress switch; kept-page switches (render HTML, scripts behind a danger confirm, max files); editable .env declarations with what each does; Generate secret for the receiver; Import pi packages. Source: #1293.
- [ ] **Triggers-file fields.** WorkAutomationEdit, WorkModels, WorkWatchLearn, WorkTask, WorkSpendViews, WorkProjectSettings: image and skills-folder fields, pool weights, watch-rule add, change and delete, the person-only answer-rule form, Re-base, and the project-limits form behind Change. Source: #1293.
- [ ] **Buttons that act on another machine.** WorkHost, WorkHostSettings, WorkFleet: decided 10 Dec: amend (g10). #1293's host requests already built host-doctor, host-restart, receiver-restart and egress-start; WorkHostSettings' other requests (slots, budget, labels, image pull, proxy rules, leftover containers) follow the same path. Source: docs/multi-host.md, docs/console.md, REQ (g10).

### #1308: run outcomes

- [ ] **Outcome card parts.** WorkRun, WorkOutcomes, WorkAutomation: WorkRun lacks the After the merge row, a mark that the change touched CI or review files (`checksEditable`), and "Completed, no change". WorkOutcomes lacks notional subscription cost apart and the outcomes-off state; WorkAutomation lacks its spend beside its counts. Source: #1308.

### #1309: work items

- [x] **This work panel.** WorkRun, WorkTask: every run on the item with its cause (start, answer, comment, follow-up, review, drive), the pull request's review and mergeability (clean, conflict, unknown), and the item's total spend. Source: #1309.
- [x] **Follow-up settings.** WorkAutomation, WorkAutomationEdit: only Turn on and a switch. Draw causes (checks, conflict), maxTries, maxCostUsd, maxItemUsd, the preview, and the stop reasons (cap, repeat, item spend, head taken). Source: #1309.

### #1310: delivery chain

- [x] **Review findings.** WorkRun, WorkBoard: the reviewer's findings (up to 10, key plus one line) on the attempt and the card, a reject sending a `review` follow-up, and the same keys twice going to a person. Source: #1310. Built: the run page's attempt and the board's card with what the review found, a rejection's one `review` follow-up, and the same findings twice going to a person (#1310).
- [x] **Plan details.** WorkGoal, WorkRoadmap: each task's issue body to read before Create, Now and Next placement under the Now limit, the plan record (open, done, closed) with Close plan, Keep the goal moving, and a "from a plan" mark on the roadmap. Source: #1310. Built: New task's goal and its plan's page, with Close plan, and the plan on the Roadmap (#1310).
- [x] **A stage that is not set.** WorkAutomation: a chain stage that is not set is muted, with the field that would set it. Source: #1310. Built: an automation's Overview, its chain (#1359, #1310).

### #1311: credentials

- [ ] **Relay mode and counts.** WorkCredentials, WorkHost, WorkRun: a per-host off, count or enforce control; relay totals beside the meter's, with unmetered calls; per provider, through the relay or in the box, and why. Source: #1311.
- [ ] **Token states.** WorkCredentials, WorkRun, WorkFleet: rejected and revoke-failed tokens on a run (only a revoke-failed count is drawn), Fleet's warning for the `gh` source, and forwarded env names. Source: #1311.

### #1312: metrics for outside dashboards

- [ ] **Dashboards export.** WorkSpend: one sentence and Copy the address. Draw the routes and ranges, the viewer's copy, the metric list, the evidence-complete rule, and the metrics file switch's states (written, last written, could not write). Source: #1312.

### #1313: compare models

- [ ] **Comparison groups.** WorkModels: one flat table. Draw a table per random pool and per role and flow, marked randomized or not, with completed share, reverted, checks failed after merge, median cost per run, turns, run time, touched share and sample counts; the 30 or 90 day window; partial and unreadable states. Source: #1313.
- [ ] **Advice actions.** WorkModels: advice text only. Draw Adopt, which opens the role editor with the comparison's digest (a stale one asks to reload), pool weights to copy, and the bar. Source: #1313.

### #1314: zero touch fixes

- [ ] **Worse and unknown verdicts.** WorkZeroTouch: verdicts stop at no change. Draw worse and unknown, with Undo on worse showing both rates and spans. Source: #1314.
- [ ] **Draft preview and unusable drafts.** WorkZeroTouch, WorkRuns: the paid draft preview (model, cap, inputs) before it runs, and the states where a draft is not usable. Source: #1314.
- [ ] **Question capture settings.** WorkZeroTouch: a form for the zeroTouch section: capture on or off, the classifier model, its cap, its confidence and its own keys. Source: docs/zero-touch.md, docs/triggers.md.

### #1315: merge grants

- [ ] **Reviewer's person verdict.** WorkRun: on an attempt's merge gate card, its class, the reviewer's `person` verdict with its reason (operators only), `review-skipped-low` and `class-person`; WorkMerging draws them in its decisions. Source: #1315.

### #1316: health targets

- [ ] **Unknown measurements and probes.** WorkProject, WorkProjectSettings: `unknown` with its reason word (forge-unreadable, probe-timeout, probe-invalid, probe-unknown) and since when; the probe target (such as coverage); viewers see probe names, no paths. Source: #1316.
- [ ] **Repair record and Home line.** WorkProject, WorkHome: the repair shadow record (last 10, how many matched), and a Home line when a target is off. Source: #1316.
- [ ] **Targets as a form.** WorkProjectSettings, WorkHost: Change targets opens the four measures, max or min, the interval, issue mode with closeAfter, and declaring a probe script on a machine. Source: #1316, #1293.
- [ ] **Repair opt-in.** WorkAutomationEdit: mark an automation as a target's repair (run.healthRepair). Source: #1316.

### #1317: project knowledge

- [ ] **Adoption details.** WorkKnowledge: when, by whom and from which run an answer was adopted; up to 4 file sources with sha; Adopt's preview (editable text, sources filled, `adopted.from` set to the run, Confirm) and its audit. Source: #1317.
- [ ] **Knowledge line on a run.** WorkRun, WorkRunLive: a Knowledge line under What it loaded: answers given, left out as stale, did not fit. Source: #1317.
- [ ] **Roles, opt-ins and notes.** WorkKnowledge, WorkAutomationEdit: counts only for viewers and agent tokens; `run.knowledge` and `run.proposeNotes` on the automation; the council's decision notes inside Knowledge; proposal expiry (30 days, 100 open). Source: #1317.
- [ ] **Add an answer.** WorkKnowledge: the form behind Add an answer: the answer, its source files and its review age (reviewAfterDays). Source: #1317, #1293.

### #1318: portfolio manager

- [ ] **Budget split columns.** WorkSpendViews: the table has Allocated, Spent and Floor. Add merged in 30 days, cost per merged pull request, Now and Next, and measured item cost. Source: #1318.

### #1319: changes across repositories

- [ ] **Held-together merging.** WorkAutomationHistory, WorkBoard: the `together` switch on a merge grant; `parts-not-ready`; the shadow record "the set would merge, in this order"; `set-partly-merged` in Needs you naming what merged; "every part is ready; merge them in this order" for a GitLab or no-grant set; an `unknown` part blocking the set. Source: #1319.
- [ ] **An opened set.** WorkBoard, WorkProjects: one line per part (repository, pull request, checks, lane), the set's total spend, and the set in Needs you when any part needs a person. Source: #1319.

### #1320: agents other than pi

- [ ] **Try an agent.** WorkSecurity: Try an agent next to the package canary, the trial on a free stand-in model, the probe results (cap, loaded, exclusion, question, steer, recovery, transcript), and the measured row beside pi's with each word linked to its probe. Source: #1320.
- [ ] **Guarantees per agent.** WorkFleet, WorkAutomation, WorkRunLive: an Agents section beside Venues with the 11 guarantees as enforced, asserted or absent; the automation page drawing them instead of "every guarantee"; the `agent-guarantee-missing` refusal naming the guarantee. Source: #1320.

### #1321: routing by venue and labels

- [ ] **Routing.** WorkAutomation, WorkHost, WorkRun: the "no live host can run this" warning, doctor's warning for a `run.requires` or `run.backend` that no live host serves, the needs a run was routed on, and the label form (8 at most, `arch:` automatic and locked). Source: #1321.

### #1322: backup and restore

- [ ] **Backup card.** WorkSettings: "checked on 7 Dec" has no source the console reads. Say what `restore --check` does and lists instead. Source: #1322.
- [ ] **Backup and restore previews.** WorkSettings: Back up now lists running jobs with a wait or drain choice, an include-sessions tick, which entries are secret and stay encrypted, and that each machine backs up its own files (full on the Valkey machine); Restore refuses a backup from a newer release. Source: #1322.

### #1323: integrations

- [ ] **MCP switch per automation.** WorkAutomationHistory, WorkAutomationEdit: an automation cannot pick `sentry` or `sentry-write`. Source: #1323.
- [ ] **Catalog rows.** WorkSettings: rows lack egress hosts, the tokens to make with their read and write scopes, and the vendor docs link. Jira and SonarQube are absent. Source: #1323.
- [ ] **Vendor alerts on Watch.** WorkWatchLearn: a source's `format` (alertmanager, sentry), its `verify` mechanism (bearer, with its weaker wording), and the `capped` count for alerts over 100 in one delivery. Source: #1323.

### #1324: upgrade and roll back starters

- [x] **Upgrade preview.** WorkAutomations: only See the change and Upgrade. Draw per-file diffs; edited files kept and named unless "replace my edit" is ticked; changed triggers and desks kept with the new version beside them; parts the new version adds (required) or offers (optional); parts it drops; each widening (cap, schedule, egress host, role) on its own line. Source: #1324. Built: a starter's own page, its upgrade file by file and part by part (#1324).
- [x] **Roll back one step.** WorkAutomations: a Roll back action with a preview restoring `.previous/`. Source: #1324. Built: a starter's own page, Roll back (#1324).
- [x] **Applied-starter states.** WorkAutomations, WorkSecurity: Up to date, Edited here, Differs on build3 (from doctor's `filesDigest`), Not known (version 1 ledger), and an Updates row for starters with a newer copy. Source: #1324. Built: Starters' Applied here, and a row on Settings, Updates (#1324).
- [x] **Outside starters.** WorkAutomationEdit: the `filesDigest` in an outside preview, refusing a `#sha256:` pin mismatch, and typing a new commit (never a branch or tag) to upgrade. Source: #1324. Built: Starters, a starter from a folder or a repository at one commit, and its upgrade to a newer commit (#1324).

### #1325: show less until needed

- [x] **What applies, complete.** WorkAutomation: add rows for week and month windows, repository and folder caps, job counts per window, model dollar windows, the subscription allowance, `run.waitFor`, gates and questions, venue and egress, and the state with the first holding row marked. Source: #1325. Built: an automation's Overview, What applies (#1359).
- [ ] **The ? popover.** WorkShell, WorkHome, WorkAutomation: the open popover (definition and docs link) is never drawn. Move paragraphs over 160 characters behind ? (WorkAutomation's chain note, WorkSkills, WorkOutcomes). Source: #1325. Built: the part itself, and WorkHome's, WorkRequests', WorkSkills' and an automation's page's (#1359). Left: WorkOutcomes with its own (#1308).
- [ ] **Status slot everywhere.** WorkHome, WorkFleet, WorkAutomations, WorkProjects, WorkShell: the slot on Home's "pi is working on" rows, Fleet's In line rows (in place of reason icons), Automations rows, project cards and card heads. Source: #1325. Built: WorkShell's part and WorkHome's rows, and on today's pages Fleet's In line, held and failed jobs, the runs, the projects, a project's recent runs and the triggers lists and a project's What waits for you, and WorkAutomations' rows on the Automations list (#1359). Left, with the pages that draw their cards: WorkFleet's In line rows, whose card still draws the reason's icon where the slot goes (#1361); WorkRuns (#1360) and WorkProjects (#1363).

### #1328: project views

- [ ] **Timeline and matrix.** WorkViews: a timeline and a matrix view drawn with the kit, and the status slot on view rows. Source: #1328.
- [ ] **Default and authorship.** WorkViews: an agent-made mark on the author line, choosing another default, and "the default cannot be deleted". Source: #1328.
- [ ] **Proposed views list.** WorkViews: one proposal is drawn. Draw the list, from `view_propose`, an agent token, a resident or a fleet-chat card. Source: #1328.
- [ ] **Views from a repository.** WorkViews: views kept in a repository (.pi/views/) with the commit they came from; a resident's blocks drawn inside a frame saying they are its own words. Source: #1328, #1329.

### #1329: custom views

- [ ] **Custom view tab.** WorkProject: a custom view as its own tab, with the console's header outside the frame ("Custom view: drawn by <author>, numbers from pi-dispatch at <time>"), the visible border, Back to the default view, and the page-set height (80 to 2,000 px). Source: #1329.
- [ ] **Gates.** WorkProject, WorkViews: the project's `customViews` switch, and the state with the two host settings off (says how to turn scripts on, draws nothing). Source: #1329.
- [ ] **Adoption and counts.** WorkViews: adopting a resident's page or a run's kept file as a view, with the real snapshot shown before Adopt and the lookalike-button lint (Approve, Confirm, Merge, Allow) in the preview; open counts per custom view. Source: #1329.
- [ ] **A machine opts out of snapshots.** WorkHostSettings: a machine turns off custom view snapshots, which are on by default. Source: #1329, owner 9 Dec.

### #1336: Start now on a held job

- [ ] **Start now on a check hold.** WorkJobs, WorkFleet, WorkBoard: only the dated job has Start now. Draw it on a `wait-hold`, `wait-throttled` or `wait-unclear` job (skips the check and its profile). The board's cards have it on both; Fleet's jobs wait for WorkJobs. Source: #1336.
- [ ] **Start now preview.** WorkJobs, WorkRunLive: the preview of what is skipped and what still applies (slots, limits, budget, model limits), Start now on the queued job's run page, and the story or audit line naming who started it. Source: #1336.

### #1337: clear a model's cooldown

- [ ] **Clear cooldown.** WorkFleet, WorkModels: no `model-cooldown` wait row with Clear cooldown, its preview (model, when it would have ended, jobs waiting) and its audit. Source: #1337.

### #1338: size-never-fits

- [ ] **Size levers.** WorkFleet: only Open build3. Add the project's size and the host's `limit-edit` share. Source: #1338.

### #1339: newer-release

- [ ] **What is newer.** WorkFleet: the kind that is newer (job field, settings overlay, trigger, approval) and the "version not known" case. Source: #1339.

### #1355: steps a skill declares

- [x] **Possible calls.** WorkFlowsMap, WorkRun: calls guessed from a skill's text, for skills that declare no steps, kept and marked as possible. Source: #1355.
- [x] **Notes under steps.** WorkRun: pi's own notes under steps marked operators only. Source: #1355.
