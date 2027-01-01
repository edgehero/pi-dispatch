The pi-dispatch console in one layout, decided by the owner on 9 Dec (#1352): a sidebar, one New task button, every piece of work as a task in six lanes, the Assistant beside you, and the machinery under System. A person opens the console to do one of five things, in this order:

1. Answer what needs them: a question, an approval, a merge.
2. Add a task in a sentence, or a goal as several tasks.
3. See where the work is and what pi is doing.
4. Let work start on its own: automations.
5. Check the machinery when something is wrong: runs, machines, spend, settings.

Every page leads with whichever applies, offers one clear action for it, and folds away what is fine.

## Screens in this system

Every screen card opens with a dashed **design status** ribbon. It is a note on the card, not part of the console:
- **Built**: the screen is in main, with the pull request that shipped it.
- **Planned**: an open issue will build it, named on the ribbon.
- **Proposed**: drawn so it can be discussed, with its issue if there is one. Nothing is decided.
- **Needs a decision**: it reverses or extends a recorded decision, and waits for that issue first.

A card shows the page as it will be built, in the one layout. There is no legacy in this design: the old layout's cards (the pill bar of #1257 and its pages) are gone since #1366, and git's history before it has them, with the card that replaced each. Why a page works the way it does is in its card's README, under *Why it works this way*, not in the page. Component cards carry no ribbon.

Start with **Start here**: the map shows the loop, the lanes and where every page went; the shell card holds the parts and the rules for building a page; the concept map shows how the services connect; the sample story is the one deployment every card draws.

<!-- groups:start (written by design/tools/fix_markers.py) -->
| Group | Answers | Built | Planned, proposed or waiting on a decision |
|---|---|---|---|
| Start here | How does it fit together, and what is every page built from? | Work first; The one shell; Before anything changes, calm; Live and outage states; Needs you; How pi-dispatch fits together; The sample deployment | The steps of a To do (#1872); Every open issue (#1352) |
| Work | What needs me, and how do I add work? | Home, calm; Tasks, calm; Export limit, Tasks; Answer rules, calm; A To do you don’t agree with, calm; Set up; Set up, the talk; Home’s timeline, calm; Where a task is; Several questions at once, calm; A change to a protected file, calm; One fault, calm; A goal as several tasks, calm; Spend, calm; Breakdown, calm; Budget split, calm; Check an event, calm; Map, calm; Edit an always-on automation, calm; A council’s run, calm; Rename or retire a machine, calm; Jobs, calm; Locks, calm; Venues, calm; Sandboxes, calm; Connections, calm; Ask pi, calm; Add a machine, calm; Upgrade, calm; A machine’s Settings, calm; Always-on automation, calm; Always-on automation, Messages, calm; Always-on automation, History, calm; System, calm; Settings, calm; Fleet, calm; Runs, calm; A run at work, calm; An automation’s History, calm; What a project knows, calm; Zero touch, calm; Network, calm; Watch, calm; Ask pi; What the Assistant can change | New task, calm (#1693) |
| Projects | What does each project work toward, and how does it run? | Goals; Exports are stable, Goals; The API is safe to build on, Goals; Projects, calm; Project api, calm; Project api, Roadmap by goal; Progress, calm; main after a merge, calm; A roadmap item, calm; A roadmap update, calm; Timeline, calm; Lists, calm; A project’s view, calm; Skills, calm; api, Settings, calm; api, Council, calm; A project’s Runs, calm; A project’s Timeline, calm | none |
| Automations | What starts work on its own? | Automations, calm; Fix frontend issues, calm; Fix frontend issues, Edit, calm; Merging, calm; New automation, calm; Starters, calm; A starter, calm; Always on, calm; New always-on automation, calm | Quiet hours (#1693) |
| System | What ran, where, and what did it cost? | Sort exports by date, a run; Outcomes, calm; Kept pages, calm; A kept page, calm; A machine, calm; Disk, calm; Spend, included credit; Capacity, calm; Pool mix; Models with shared pools; A shared pool; Choosing a pool; Models; Change models, calm | Models, calm (#1675) |
| Settings | How is the console set up, and who may do what? | Defaults for every job, calm; Subscriptions, calm; Only this login; How full each plan is; Signing in again; MCP servers, calm; Secrets, calm; Access, calm; What someone who looks along sees, calm; Updates, calm; Audit log, calm; What jobs hold, calm; Notifications, calm; Backup, calm; Integrations, calm; Sign in | Which agent runs a model (#1778); An agent on a task (#1778) |
| Sandbox gateway | The separate gateway for a terminal on a kept workspace (#754) | Sandbox workspace; Sandbox terminal; Sandbox terminal for gh-9575; Watching gh-9575; Sign in again; Sandbox terminal states | none |
| Components | The parts in bundle.css every page is built from | Status; Actions and confirm; Cards, banners and empty states; Data table; Facts and levels; Timeline and waitlists; Transcript; Fields, diff and command; Confirm states; Live states | none |
<!-- groups:end -->

Each screen is built only from `components/bundle.css`, the page kit's helpers and a small page style. Its README says how a person uses it, which panels it has, what the server provides, what a viewer sees, and which data is sample.

## Workflows

| A person wants to | They see first | The one action |
|---|---|---|
| Answer what pi asks | The question on Home's Needs you, pi's suggestion, what it blocks | **The answer**, then Confirm |
| Decide an approval or a merge | What it costs or changes, and what it blocks | **Approve**, **Merge**, or **Decline** |
| Add a task | New task: a sentence, pi's draft, where it will be kept | **Create task** |
| Turn a goal into tasks | Its tasks in order for one project, each with its text, and where each goes on the roadmap | **Create 4 issues**: a person or the project's drive starts each |
| See where the work is | Home's strip of six lanes, then Tasks | Open a lane |
| Follow one task | Its page: now, its steps, its story | **Message pi** |
| Let work start on its own | New automation from a sentence, and the change | **Save automation** |
| Fix what stops work | The problem in one sentence on Needs you, with its fix | The fix, e.g. **Check again** on a machine |

## Building a page from its card

A page is done when it looks like its card. A change that only adds data, or draws the page in another style, does not close its issue.

1. **The card is the contract**: the same panels in the same order, the same words, marks and states. Where the issue and the card disagree, ask in the issue; do not pick.
2. **Only `components/bundle.css` and the shell's parts** (WorkShell). No inline styles, no new colours, no one-off sizes. A part a card needs that bundle.css lacks moves into bundle.css first, and the console pastes it.
3. **Every page in the one shell**, sign-in excepted. A 404 keeps the sidebar; 421, 500 and 503 show no navigation.
4. **Light and dark** from the same tokens. 1440 first; the phone is not required now.
5. **Proof in the pull request**: screenshots of the built page at 1440, light and dark, beside the card's, under `launch/evidence/issue-<n>/`.
6. **A ledger** (`admin/test/fixtures/console-ledger/<Card>.json`) for the new card, its disposition removed from `OUTSIDE_LEDGERS`, and the card's status moved to Built in `design/tools/fix_markers.py`.
7. **No feature lost**: what a page has today is built in its new card's layout, or the pull request says what is left and which open issue holds it.
8. **The old page goes**: its route redirects to the new one, and its card, ledger, styles and generator are deleted in the same pull request.

## A calm page

Planned by #1675, for every page a person opens to see how things are. WorkGoals, WorkGoalPage, WorkGoalDone, WorkHomeCalm, WorkTasksCalm, WorkTaskCalm, WorkProjectsCalm, WorkProjectCalm, WorkRoadmapCalm, WorkAutomationsCalm, WorkAutomationCalm, WorkAutomationEditCalm, WorkRunCalm, WorkProjectSettingsCalm, WorkProjectCouncilCalm, WorkModelsCalm, WorkHostCalm, WorkOutcomesCalm, WorkNewTaskCalm, WorkGoalTasksCalm, WorkResidentCalm, WorkSystemCalm, WorkSettingsCalm, WorkFleetCalm, WorkRunsCalm, WorkRunLiveCalm, WorkAutomationHistoryCalm, WorkKnowledgeCalm, WorkZeroTouchCalm, WorkNetworkCalm, WorkWatchCalm, WorkJobsCalm, WorkLocksCalm, WorkVenuesCalm, WorkSandboxesCalm, WorkConnectionsCalm, WorkAssistantCalm, WorkHostAddCalm, WorkUpgradeCalm, WorkHostSettingsCalm, WorkSpendCalm, WorkSpendBreakdownCalm, WorkSpendSplitCalm, WorkEventCheckCalm, WorkFlowsMapCalm, WorkResidentEditCalm, WorkCouncilCalm, WorkHostRetireCalm, WorkLoginsCalm, WorkMcpSignInCalm, WorkProgressCalm, WorkModelsEditCalm, WorkCredentialsCalm, WorkMergingCalm, WorkResidentMessagesCalm, WorkResidentHistoryCalm, WorkQuestionsCalm, WorkFaultCalm, WorkApproveChangeCalm, WorkAfterMergeCalm, WorkAutomationNewCalm, WorkSkillsCalm, WorkTimelineCalm, WorkListsCalm, WorkRoadmapItemCalm, WorkRoadmapRunCalm, WorkViewsCalm, WorkSpendCapacityCalm, WorkSetupCalm, WorkFirstRunCalm, WorkRunTimelineCalm, WorkDiskCalm, WorkKeptPagesCalm, WorkKeptPageCalm, WorkSecretsCalm, WorkAccessCalm, WorkUpdatesCalm, WorkAuditLogCalm, WorkDefaultsCalm, WorkConfirmCalm, WorkGoals and WorkGoalPage are drawn by it, and so are WorkPools and WorkPool, which #1683 built.

1. **One page answers one question.** Its README says which.
2. **It fits**: a little over two screens of 1440 by 900 (2,000 px) and three of a phone (2,900 px), at most 7 panels and 330 words. It was 220 words on two and three screens until the owner found, on 27 Dec, that much could not be reached any more, and then missed what happened to a goal and the models of an automation. The room went to those and to The rest of it (9). The first screen answers the question. The words of a request (`data-ask`) are not counted, because a person cannot decide on a bare question, and a request in full (`data-full`) does not count for the height either (7). `design/tools/check.py` measures it on each card with a calm page.
3. **A fact stands once** on a page, and what needs you has one number everywhere.
4. **One thing is one line**: its state, its name and one fact. A request is more (7). A number, a bar or a picture before a sentence. A goal, a request and a day always say their project. A task is named by its title and never by its number alone, and a setting by what it does and never by the name of its field. Search finds both.
5. **What is fine says nothing.** What is wrong is one line, on top.
6. **Text has a purpose.** It helps a person decide, says what a goal or an automation is for, or says what came out of a run. How pi-dispatch works is not on the page: it stands behind the ? or in the docs.
7. **The more it needs you, the more it says.** What holds something up, spends or can't be taken back stands in full on Tasks and on its own page, which for a request of an always-on automation is that automation's page: what it is about, every picture, what pi found, each choice with what it does and takes, why pi suggests one, the votes, what it holds up, and what happened until now. Nothing of it is folded, and its length has no limit. On the other pages it has what it is about, why, and its answers, and Details opens it in full. What one press settles is a line with its button. A request is one record: its mark, its project and its title are the same wherever it stands, what it lacks is not there. It stands on a purple ground, on Tasks and on the page of what it is about. One about a machine names the machine in the place of a project. Several questions of one task are one request, with a step for each and one answer that sends them all. Where pi suggests nothing, nothing is picked at first and the button waits. A To do has its Done under its steps (28). `design/tools/check.py` holds each request in full to that.
8. **Nothing is lost, and it keeps its name.** Each button and setting of the old page is on the new one, or one press behind something that is on it. A part that people know by a name, such as a pool, has that name on the page. `design/tools/reach.py` compares every control of the old card with the new page at each build, and fails with the names that have no way. `reach_map.py` says where each one went.
9. **What there is, is in sight.** No page has a button More. What a person uses on a page is a button on it, and the rest is a line each under The rest of it, with its value now. The sidebar always shows the projects and the four pages of System, and a project shows all its tabs. On a phone the sidebar is Menu.
10. **A line that opens has an arrow.** A line without one is only to read.
11. **What changes has a story.** A goal and a task say what happened and when, on the page itself: each thing with its day or time, who or what did it, and what came of it. It comes from the record. At most 8 lines, then a link to all of it.
12. **A card draws the page first**, and its other states under a dashed line, so a note is never taken for a part of the screen.
13. **A task says when it is done.** Its page has what done means, line by line, which of it is true, and about when. A run at work and a card on the board say the time too. The time is measured, never promised, and where fewer than 5 tasks like it ended there is none. `design/tools/features.py` holds this and the other features built in the two weeks before 28 Dec, and the build fails when a calm page loses one.
14. **Nothing changes without its preview.** Its title is the question and its button says the same thing, with the most it may pay. Under it stand at most four lines: what happens, what stays, and always whether there is an Undo. A change of a value shows the old one and the new one. Red removes something for good. Purple is an answer, and never stands on a preview. Every detail is one press away. WorkConfirmCalm draws it.
15. **No page is left out.** Every page of the console is drawn calm, or `NO_CALM_PAGE` in `design/tools/reach_map.py` says why not, and the build fails on any other. A count of words says that a page fits and not that it is right, so a person looks at it next to these rules. On 28 Dec the owner asked whether all pages were checked, and 24 had been counted and never drawn.
16. **A goal ends in two steps, each with its day** (#1723). Completed: its tasks are done and its parts work, or a person said so. Proven: that then held for 7 days, a test passed and nothing broke. A subgoal has both as well, and a goal has each on the day the last of its subgoals does. A light green mark with one check, then a full green one with two, and the word beside it. A step that is still to come says by when or from when. Between the two the page counts the 7 days. The goal's own day is the day it is completed. A goal stays on the Roadmap, above its subgoals, until all of it is proven. **Which goal a task is for** shows with the mouse or the keyboard on it, on the Roadmap and the Timeline: its goal stays, the rest steps back. On a goal, its tasks stay. Nothing stands only under the mouse: the goal is also the row of the task, and on its page.
17. **A route has no dead end** (#1724). What a person starts on one page has a next step there until it is finished: something that was just made says how to begin, something that was sent says what happens now, something that was repaired says what can go on, and something that was changed says what the change did. `design/tools/routes.py` holds twelve of them, step by step, and the build fails on a step that a person cannot see or press.
18. **What waits says for what, until when, and what it costs** (#1734). A task that stands still and does not need you says it in one sentence: it goes on by itself at 17:10, once somebody signs in, or once a machine is back. It says that waiting costs nothing, and what is kept. Another way, such as another model or another machine, stands beside it with its price, and is never the first button. No page promises what pi-dispatch can't do: a run goes on only where its checkpoint is.
19. **Someone who looks along gets a page, not a page with holes** (#1734). The same numbers and the same order, a task by its number and a goal by its day. Nothing is purple there and there is no button that does nothing, since nothing there needs them. It names who can answer. A page that is not for them says for whom it is. The build stops when a title, a goal's name or a word of a request is on WorkViewerCalm.
20. **A To do can be done from where it stands** (#1743). The owner on 29 Dec: it names a file, and that is hard to find. Each step says what to do, where (on your computer, on which page, at which thing), and holds the thing itself: the whole command with Copy, the whole message, or a button that opens the exact page. Then what you see when it worked. What deletes says so above its command. The name of a file is no step, and neither are the words in this issue. A command is shown whole and as text, and Copy takes what is seen. It says which file on main has the same lines, or that pi wrote it. The same holds for any command that a page asks a person to run. The build stops on a step without a place, on one without its command or page, and on one that points to another place (WorkTodo).
21. **You can say no to a To do, and pi looks first** (#1745). The owner on 29 Dec: most of the time it can't see docs and asks me to email them, while allowing the domain would be better. A To do says what pi tried first. A site that was closed to its runs has its button on that line, above the steps: Let pi read it, since it takes no work (#1872). The owner on 1 Jan: the true fix is to give pi those pages, and I see no option for it. It is there on every page that shows the To do. pi's own search is such a site, and is called that. A name that a stranger may have written has Check this site, and its preview says first who wrote it. I don't agree is an answer of every To do, and each of its reasons leads somewhere: a site that opens, a run that tries it itself, another way in your words, or on without it. What you chose can stay as a rule of the project (WorkTodoCalm).
22. **How full a plan is comes from its provider, with the time** (#1746). The owner on 29 Dec, with a line of Models: will the plans show accurately, and also for OpenAI and Google? A bar is a number that the provider gave, and the time it was read stands beside it. A number of more than 5 minutes ago is grey, and one from before a reset is gone. Where a provider gives none, as OpenAI does, words say so, with what pi-dispatch does know: its own runs, when one last worked, when the plan was last full, and a button to the page that has the number. Never a percent it worked out, and never has room. A model that worked an hour ago is not called not checked. Subscriptions, Connections, Models and Spend draw their plans with one part (WorkPlanUse), so they read the same.
23. **A full limit stops only its own models, and the credit goes first** (#1751). The owner on 29 Dec: the other Claude models should go on, and it should first use up the credits. What pays for the next job is one row, always in the same order: its plan, the credit that came with it, the next login, paid extra usage where a person turned it on, wait. The credit costs nothing more and is gone at the end of its month, so it goes before anything else. Paid extra usage is money on the bill, so it goes last (the owner, the same day). A limit for one family of models stops that family alone. A limit nobody knows stops the whole login, and the page says so (WorkPlanUse).
24. **A sign-in that ends is said before it ends, and one button renews it** (#1756). The owner on 29 Dec: is it clear enough to see when a subscription needs another login, and can I sign in before that, without the terminal and with just a button? Each login says until when it is signed in, with Sign in again beside it at any time. From 3 days before, 1 for Google, that line is yellow, stands in Needs a look and sends one message. A login that is out says so at once, also when nothing waits for it. The old sign-in stays until the new one works, so signing in early can break nothing. No step needs a terminal, and a page that does not open says that this is right, and what to copy (WorkSignInAgain).
25. **Setting up is one question at a time, and a new machine is one line** (#1762). The owner on 29 Dec: extremely calm, just a page to add a subscription or more, and then a chat for the rest; and a machine like a Git runner, a script to run there. So the pages of setting up have no menu and one question each, which is their title. pi-dispatch starts what it needs by itself, and only what fails is shown. What it can choose it does not ask: it says what it chose in one look, before anything is made, and Undo takes all of it away. Every question has buttons, so it works before a model does. A machine joins with one line that works once, and holds no password (WorkSetupCalm, WorkFirstRunCalm, WorkHostAddCalm).
26. **A model brings its agent** (#1778, #1320). The owner on 29 Dec: how can the design use different harnesses, based on the model? The agent is chosen once, where the login of the model is, and an automation or a pool goes on naming models. The choice shows the limit each agent draws from, what it can't do, and which automations need that. Every place that names a model with another agent than pi says with which one. Nothing changes agent by itself, since that would draw from another limit: a full agent waits, or its pool draws another line. An agent is tried on a stand-in model before a job may use it. A task keeps the agent it began with, since one can't read the talk of another: a person may let pi go on with it, and a review is a run of its own. pi-dispatch hands its own tools along to each agent, and what is made of pi stays pi (WorkModelAgent, WorkAgentTask).
27. **A part has a headline and at most 25 words** (#1792). The owner on 30 Dec, with the pages of #1789: newer pages have too much text. The words are those in sentences, and they hold for each part of a page and for what takes its place: it waits, it stopped, it is back, you answered. Steps, a bar or a number say the rest. A state changes the part that is there: it adds no second one, and no other part says it again. Why, how long at most and what happens otherwise stand behind the ?, or in the preview of the button they are about, and so does a choice that needs a form. A request and the steps of a To do say all they need (7, 20). What only the builder has to know stands in the card's README and never in the drawing, since a build takes it for text of the page. `check.py` counts the words.
28. **A To do ends where its last step ends** (#1872). The owner on 1 Jan: he can do what is asked and then not submit it, so the queue does not know, while other work depends on it. Right under the steps stands one button: Done, tell pi, or the name of the always-on automation that asks. It is there on every page that shows the To do, and pressing it once ends it everywhere. A tick tells pi nothing, and the part says so once all are ticked. One step has no box: the button is enough. It never sends by itself, since Done starts a run and a wrong tick would too. Ticked and not sent, the To do is one press in every list, with that button. Once it is sent it is off the list, and the page says what pi looks at and which tasks go on then. What pi asked to have back is filled in above the button, and any other answer stands beside the steps. The build stops on a To do without its button under its steps (WorkTodo).
29. **What a button opens stands under its line, with room** (#1875). The owner on 1 Jan, with Network before him: also bad design here. A menu opened inside the column of its button, 114 px wide, and its line grew from 59 to 615. What opens from a line stands right under it, as wide as the part, and the line itself stays as it is. It asks one thing, has the usual answer picked, and one button that does it. A card draws it there, under its line, and not as a part of its own, since a build can only guess where that belongs. **A list of what went wrong has what is still wrong.** What is right by now, and what a person closed on purpose, is a count at its foot. What something waits for stands first, and a list of more than ten lines can be searched. The build stops on a choice in less than 260 px.
30. **A bound that gets in the way has a switch, which says what it lets out** (#1876). The owner on 1 Jan: everything has to be really easy, and any site should be allowed for some projects. A list of sites is right for most projects and a burden for one that reads all day. So a project has one switch, off from the start, where its other switches are and also where a person meets the bound. Its preview names what its jobs hold, who may write what they read, and what stays shut whatever it says. Only a person turns it on, and pi never asks for it. While it is on, the pages it is about say so, since when and by whom, with the switch beside it and what was done with it (WorkNetworkCalm).

### Fourteen routes through the pages

The owner asked on 28 Dec to walk through the design as he would use it. Of the first five routes, 16 of the 35 steps were missing or half there, while each page by itself was complete. Of the second five, for the days when it goes less well, 26 of the 37. Four more came on 29 Dec: To dos that only named a file, a mail where a site was closed to pi, a sign-in that can be renewed before it ends, and a machine that joins with one line. In brackets the card, and what is pressed there to go on.

<!-- routes:start (written by design/tools/fix_markers.py, from routes.py) -->
| Route | Its steps |
|---|---|
| **A message on my phone, until the task is done** | 1. The message says who asks and how much waits (WorkTaskCalm)<br>2. It opens the question, with all it takes to answer (WorkTaskCalm, Send)<br>3. After Send: what happens now, and the next one that waits (WorkTaskCalm, Tell me when it is done)<br>4. The message that it is done (WorkTaskCalm)<br>5. The result: when, what proves it, and what it did for its goal (WorkTaskCalm, Exports are stable)<br>6. The goal, one task closer (WorkGoalPage) |
| **The morning: what happened, and what is broken** | 1. Home opens on the night (WorkHomeCalm)<br>2. What needs me, and what is wrong (WorkHomeCalm, What pi did)<br>3. System names the fault and the one button that helps (WorkSystemCalm, Start the proxy)<br>4. The preview, before anything changes (WorkConfirmCalm, Cancel)<br>5. It works again, and what it had refused can run (WorkSystemCalm, Run it again)<br>6. The run (WorkRunLiveCalm) |
| **A new goal, until it is proven** | 1. A name, a day, and what it helps (WorkGoals, New goal)<br>2. The form, and its preview (WorkGoals, Preview the goal)<br>3. Its own page offers to plan its tasks (WorkGoalPage, Plan its tasks)<br>4. pi drafts the tasks for that goal (WorkGoalTasksCalm)<br>5. I confirm them (WorkGoalTasksCalm, Create 4 issues)<br>6. They stand on the roadmap, under the goal (WorkRoadmapCalm, Keep an export schedule)<br>7. I start the first one, from its page (WorkTaskCalm, Start it)<br>8. The first result, with pictures (WorkRunCalm, Merge #523 on GitHub)<br>9. The goal is completed, and says how far it is from proven (WorkGoalDone, Roadmap)<br>10. The roadmap has both days, for the goal and each subgoal (WorkRoadmapCalm)<br>11. It is proven (WorkGoalDone) |
| **A new automation, until I know what it costs** | 1. I say what I want (WorkAutomationsCalm, Draft it)<br>2. What it will do, and what a run may cost (WorkAutomationNewCalm, Save automation)<br>3. Its own page, before its first run (WorkAutomationCalm, Start it on an issue)<br>4. The first run, live (WorkRunLiveCalm)<br>5. What the first run came to (WorkAutomationCalm, See the run)<br>6. The run, with its cost (WorkRunCalm, Its automation)<br>7. After ten runs: merged, first time right, and what each costs (WorkAutomationCalm) |
| **Spending goes up: why, and did my change help** | 1. It went up, and what made most of it (WorkSpendCalm, Breakdown)<br>2. Each automation, paid and on plans (WorkSpendBreakdownCalm, Fix billing issues)<br>3. Its models and its limits (WorkAutomationCalm, Change the weights)<br>4. What the change does, before I save it (WorkAutomationCalm, Change it only here)<br>5. Before and since, side by side (WorkAutomationCalm, Put it back) |
| **Nothing is set up, until the first task is done** | 1. One question: which subscription (WorkSetupCalm, Sign in)<br>2. Signing in, in three steps (WorkSetupCalm, Hand it over)<br>3. It is there, and another can be added (WorkSetupCalm, Go on)<br>4. The talk: my name (WorkFirstRunCalm, That is me)<br>5. What pi may take off my hands (WorkFirstRunCalm, These two)<br>6. Where that work lives (WorkFirstRunCalm, GitHub)<br>7. GitHub, without a terminal (WorkFirstRunCalm, Create on GitHub)<br>8. One look, before anything is made (WorkFirstRunCalm, Set it up)<br>9. A first task, from the open issues (WorkFirstRunCalm, Start)<br>10. The run, live (WorkRunLiveCalm)<br>11. The first task is done, and what can come next (WorkFirstRunCalm, See what it made) |
| **A machine stops while pi works** | 1. The message says what waits for it (WorkHostCalm)<br>2. Its page: what was on it, what becomes of each, and what to try (WorkHostCalm, Start again on mini1)<br>3. System leads with it (WorkSystemCalm, Open build3)<br>4. The task says what it waits for, and what is kept (WorkTaskCalm, Start again on another machine)<br>5. It is back, and its tasks go on (WorkHostCalm, Open Usage metering)<br>6. The run goes on where it was, on the same machine (WorkRunLiveCalm)<br>7. The result says what the lost part cost (WorkRunCalm) |
| **A subscription is full, or signed out** | 1. The task says when it goes on by itself (WorkTaskCalm, Open Subscriptions)<br>2. Each login, how full it is, and what happens then (WorkLoginsCalm, Go on with the next login)<br>3. New work goes on meanwhile, on the credit that came with the plan (WorkLoginsCalm, Shorter names for exports)<br>4. Signed out: the task asks for a sign-in (WorkTaskCalm, Sign in again)<br>5. Signing in, in three steps (WorkLoginsCalm, Hand it over)<br>6. It works, and what waited goes on (WorkLoginsCalm, Exports fail in Safari) |
| **A change to a protected file, until it is merged** | 1. What pi asks for, line by line, and why (WorkApproveChangeCalm, Send)<br>2. What my name goes on, before anything changes (WorkApproveChangeCalm, Approve and apply)<br>3. What happens now, and the next one that waits (WorkApproveChangeCalm, Tell me when it is done)<br>4. I can still take it back (WorkApproveChangeCalm, Take it back)<br>5. The task is ready, and the merge is mine (WorkTaskCalm)<br>6. Or I say no, and pi goes on without it (WorkApproveChangeCalm, Withdraw) |
| **Someone may look, and not change anything** | 1. Who can get in (WorkAccessCalm, Invite someone)<br>2. A link that works once (WorkAccessCalm, Copy the link)<br>3. lee opens it (WorkViewerCalm, Come in as lee)<br>4. Home as lee sees it, and whom to ask for more (WorkViewerCalm, All 10)<br>5. Tasks, by number (WorkViewerCalm, api#131)<br>6. A task without its words (WorkViewerCalm)<br>7. A page that is not for lee says so (WorkViewerCalm, Go to Home)<br>8. I end it (WorkAccessCalm, Revoke)<br>9. What that does, before it happens (WorkAccessCalm, Let lee no longer in) |
| **Something only I can do, until pi goes on** | 1. The message says that it needs my computer (WorkTaskCalm)<br>2. The first step: the whole command, where to run it, and what I see then (WorkTaskCalm, Copy)<br>3. The second step opens the page itself (WorkTaskCalm, Open the secrets of acme/web)<br>4. Both are ticked, and the page says that pi doesn't know it yet (WorkTaskCalm, Done, tell pi)<br>5. I left without pressing it: in my list it is one press (WorkTodo, Done, tell pi)<br>6. pi looks if it is there, and goes on, and so does the task that waited for this (WorkTaskCalm, Tell me when it is done) |
| **I don't agree with what pi asks, until it does it itself** | 1. What pi tried, the site that was closed to it, and the mail that is ready (WorkTodoCalm, Let pi read it)<br>2. What pi should do instead, and where each reason leads (WorkTodoCalm, See what happens)<br>3. What opens, for whom, and what the next run may cost (WorkTodoCalm, Allow it, and let pi go on)<br>4. pi goes on, and I sent nothing (WorkTodoCalm, Tell me when it is done)<br>5. The next run looks before it asks (WorkTodoCalm, Take it back) |
| **I add another machine** | 1. One line to copy (WorkHostAddCalm, Copy)<br>2. The first time, whether it may reach this one (WorkHostAddCalm, Let them in)<br>3. What that machine says (WorkHostAddCalm)<br>4. The page saw it, and asks what it may use (WorkHostAddCalm, Sign in for build4)<br>5. Its own page (WorkHostCalm) |
| **A sign-in ends soon, and I renew it before** | 1. The message, days before (WorkSignInAgain)<br>2. System says it too, with the button (WorkSystemCalm, Sign in now)<br>3. Each login says until when, and which one is next (WorkLoginsCalm, Sign in now)<br>4. The steps, while the old sign-in works on (WorkSignInAgain, Hand it over)<br>5. It is done, and nothing waited (WorkSignInAgain) |
<!-- routes:end -->

## Sandbox gateway

The gateway is a separate app (#754), not a page of the console, so its cards keep their own group. In the one layout, Sandboxes and Zero touch are tabs of System > Runs (WorkRunLiveCalm, WorkZeroTouchCalm).

| Route | Cards |
|---|---|
| `/runs/sandboxes` (#771, #754): operator-only kept workspaces and live shells, native terminal handoff, fresh preparation, pin and End with preview/Confirm, Fleet target settings, and separately enrolled browser attachment | Sandboxes |
| Separate gateway `/s/<intent>` and console `/sandbox/gateway/authorize` (#754): fresh same-session sign-in, existing-container attachment, phone/no-script fallback and exceptional states | Sandbox terminal, Sandbox gateway sign-in, Sandbox gateway states, Sandbox terminal for a run (proposed) |
| `/runs/zero-touch` (#770, #753): ended workload records, fleet-wide human causes, deduplicated sent-draft source runs, partial windows, private question groups and cause-linked fixes | Zero touch, Zero touch as a viewer, Zero touch on a phone |

The original #753 proposals are implemented by #770 (Zero touch), #771 (native sandbox handoff and preparation) and #772 (cited answer drafts a person sends). Their integration counts a confirmed draft, including an edited one, once on its source workload run in the selected covered interval. Unsent drafts and helper runs add none.

#754 resolves `OQ-050` by admitting a separate gateway, off by default and enrolled by hand, with its own hostname and tab. It attaches only to an existing registered shell after the same operator signs in again. The console keeps its current CSP and gains no PTY or WebSocket. The gateway's maintained xterm and community Dockview assets stay on its own origin. Four drive or watch tabs share one original operator session; layout changes keep the same DOM and socket, and reload never restores a connection. Its generated-style allowance is explained and pinned to those releases; no browser library or runtime credential enters the console.

## Voice

- Write status first and detail after, in plain, quiet sentences. A page headline is a count of what needs the person, or "All clear".
- Every outcome says what happened, why, and what to do. Use the shared prefixes: "Refused:", "Failed:", "Stopped:", "Not run:", "Failed before it started:". An unknown reason shows raw, followed by "no explanation yet".
- Use the shared words: completed, refused, failed, awaiting input, cancelled; venue (local, podman, openshell, openshell-bind); enforced, asserted, absent; spend; held; steer; follow-up. A person reads the six lanes first (In line, Working, Needs you, In review, Ready to merge, Done); the exact word stays one click away (WorkMap, Fewer words).
- Use sentence case everywhere. No all-caps labels, no exclamation marks, no emoji.
- A button names its act ("Answer", "Re-run", "Free slot", "Pause everything"). The confirm step repeats it with the object and what it may use: "Retry for up to $2.00 on OpenRouter", "Pause everything".
- Numbers:
  - money has 2 decimals ($15.04), with full precision on hover;
  - cost is in the unit it is billed in: dollars paid on an API key ("$1.12 of $3.00 on OpenRouter"), a share of the window on a plan ("Google AI Ultra 44% of its month"), with the list price only as a second figure ("at list price");
  - paid dollars and plan use are two lines; never add them into one figure;
  - what a person pays outside pi-dispatch for a To do (#1470) stands on its own line, in its own currency, as the agent's estimate, and is in no figure of pi-dispatch's;
  - a pool draws its model when the run starts, so before then name the pool and the bound of each kind ("drawn from strong: up to $2.00 on OpenRouter, or a plan within its window"); after it, name the model and its plan or key. A retry, answer or follow-up keeps the drawn model;
  - a person may choose No limit for turns or dollars (#1456). It lifts only the task's or the automation's own limit: the deployment's cap for one run (`PI_MAX_COST_USD`) still applies wherever it is set, and the page says so. Write "No limit", show turns taken with no "of", and say what still stops the run: that cap, the idle limit, a plan's window, Stop;
  - tokens use separators (125,448), or M with 2 decimals in summaries;
  - CPUs are cores, memory is GiB;
  - durations read 12m, 1h 20m, or 00:12:19 as elapsed time;
  - when something happened is an age in the reader's own time (#1325): now, 2m ago, 3h ago, yesterday 17:39, Tue 17:39 for the last 7 days, then 1 Oct 17:39, with the whole instant in UTC on hover. A time to come, a log's and a window's ends are written whole (2026-10-08 17:39 UTC+2); a story and a sentence's "at" take the clock alone (17:39), and how long something has waited is a duration (9h 37m). A card draws the sample deployment's own clock, UTC.
- Repository, issue and agent text is untrusted. Escape it, show it plain, and truncate it with an ellipsis. Secrets appear as names only; local paths by their last folder.

## Colour

- **Grounds:** `canvas` for the page, `surface` for cards, `surface-2` for rows and insets inside a card, and `surface-3` for secondary pills and completed timeline pills. Cards are flat.
- **Ink:** `ink`, `ink-muted` and `ink-faint`. Use `ink-faint` only for axes and hints.
- **Primary:** `primary` with `on-primary`: the one solid action per card, the current sidebar item and the selected filter. A black pill in light, a white pill in dark.
- **Status:** each status has four tokens. The mark is `<status>`. Text and glyphs use `<status>-ink`. The pastel ground is `<status>-tint`. Text on a solid fill is `on-<status>`. Apply them with a tone class.

| Status | Glyph | Means |
|---|---|---|
| `running` (blue) | dot | In a slot now; the now line |
| `parked` (violet) | speech bubble with ?, or shield for approvals | Waiting for a person. The only violet on a page |
| `failed` (red) | cross | Broke |
| `refused` (orange) | no-entry circle | A rule said no before spend |
| `attention` (yellow) | triangle | A warning: late heartbeat, doctor warning, a held slot, the soft hold |
| `ok` (green) | check | Completed, healthy, under the soft hold |
| `idle` (grey) | clock, hourglass, stop | Held, delayed, cancelled, free, in line |

- Colour is never the only cue: every badge, tag and row carries a glyph and a word.
- Caps follow one rule. Under the 80% soft hold they are `ok`. From the soft hold they are `attention`, and a job-count window refuses new starts. At the cap they are `failed`, and new jobs are refused.
- Charts by category (flow, model, project) use one hue with labels, never a rainbow.

## Type

- Use the system stack only: `--font-sans` for text and `--font-mono` for ids, commands and config keys. No web fonts (CSP).
- Styles:
  - 44px/800 for page titles;
  - 40px/800 for big numbers (`t-kpi` family);
  - `t-title` (17/24) for card titles;
  - `t-lead` (16/24) for quoted questions;
  - `t-body` (14/20) as the default;
  - `t-small` (12/16) for meta;
  - `t-code` (13 mono) for identifiers.
- Set numbers in tabular figures, and only numbers: counts, money, times, table figures and the timeline's times (`.kpi b`, `.count`, `.tbl td.num`, `.tax`, `.tp-sub` and the like). `.tnum` sets them on any other number. On running text, tabular figures also widen hyphens, so an id like gh-2f6a reads "gh - 2f6a".

## Shape and space

- Radius:
  - `radius-lg` (26px) for cards;
  - `radius-xl` (32px) for the sign-in card;
  - `radius-md` (14px) for rows, inputs, quotes and the confirm bar;
  - `radius-pill` for every button, nav item, filter, chip, timeline pill and bar.
- Space: `space-5` inside cards, `space-4` between cards, and `space-6` page gutters at desktop (`space-4` on a phone).
- Layout:
  - `control-h` (48px) is the height of nav pills, filter pills and round buttons;
  - `side-w` (470px) is the right column beside a page's main card;
  - at 390px every page is one column, the nav, project chips, timelines and wide tables scroll inside themselves, and the page never scrolls sideways.

## Components (in `components/bundle.css`)

| Component | Classes |
|---|---|
| One shell (WorkShell, #1356) | `wf` (`--aside`), the sidebar `wf-side`, `wf-brand`, `wf-new`, `wf-nav` (`--sys`), `wf-badge`, `wf-projs`, `wf-pdot` (`--1` to `--4`), `wf-navh`, `wf-health`, `wf-foot`, `wf-ask`, `wf-me` (`--remembered`), `wf-menu` (`__b`, `__l`, `__i`), `wf-pi`, `wf-av`, `wf-tabbar`; the page `wf-main`, `wf-top`, `wf-crumbs`, `wf-search`, `wf-askbtn`, `wf-head` (`__end`), `wf-sub`, `wf-views`, `wf-tools` (`__f`); `wf-card` (`__h`, `__sub`, `__end`), `wf-h3`, `wf-ptag` (`--1` to `--4`), `wf-cols` (`--task`, `--list`), `wf-stack`, `wf-next`, `wf-mono`, `wf-say`, `wf-sys__l`; the marks `mk` (`--ask`, `--decide`, `--fix`, `--ready`), `wf-help`; `lanes`, `ln` (`--you`), the task card `tk` (`--open`); `wf-props`, `wf-steps`, a task's short list of runs `wf-att` (#1309), `wf-step`, `wf-fold`; the state tiles `stts`, `stt`. A project's colour is its slot: the first four projects in the projects file's order |
| A task's pages and New task (#1357, #1358) | the side panel `wf-panel` (`__top`, `__t`, `__acts`), `wf-x`, `wf-now`, `wf-story`; tables `wt` (`--rows`, `__t` for a row that says its kind) in `wt-wrap`; numbers side by side `wf-stats`, `wf-stat`; a strip of steps `chs` (`--plain`), `ch` (`--off`); a setting a line `setl`, `setr` (`__t`) and its switch `wf-sw` (`--on`); settings with their line and note `wf-set`, one written in place `wf-box wf-box--sm` on an input; a project's board in short `minis`, `mini` (#1309); the dialog `wf-scrim`, `wf-under`, `wf-below`, `wf-dlg` (`__h`, `__cols`, `__in`, `__draft`, `__form`, `__f`), `wf-box` (`--sm`, `--field` on one as high as a list), `wf-pick__s` (the list in a `wf-pick`), `wf-flow`, `wf-n`, `wf-dw`, `wf-check`, `wf-h4`, `wf-hint` |
| A To do, a goal's tasks and what a review found (#1470, #1310) | the mark `mk--todo`, a To do's `ny__steps`, fields side by side `field-row`, a field that shows while its choice is picked (`data-with`); a tag that is no state `wf-tag`; a goal's words `gps__goal`, its tasks `gps`, `gp` (`__h`, `__f`, `__n`); a second agent's findings `fnd` |
| A set of questions (#1566) | the form `wq` (`--steps` once the script draws one question at a time); the questions across the top `wq-steps`, `wq-step` (`--done`), a number `wq-key`; one question `wq-one`, `wq-ask`, `wq-q`; its choices `wq-pair`, `wq-opts`, `wq-opt` beside what the picked one means `wq-whys`, `wq-why` (`--wide`), `wq-none`; a check in it `wq-keep`; the answers under Submit and, since #1568, what is settled on a task `wq-check`, a `small` in it for when |
| When a task is done (#1568) | its lines `wq-done`, a `small` under one that is not true yet; what reviews found beside them, a list in `wq-why` (`--wide`) |
| How a task ends (#1568) | each round it had `wq-rounds` (`__now`, what is left); the tag in its head that says what stopped it `wq-tag` |
| The Automations pages (#1359) | the list `wf-autog` (`__h`), `wf-autos` (`__more`), `wf-auto` (`--off`, `--spent`, `__m`, `__n` its name, `__s` its last start, `__x` its state, `__d` the arrow that opens the rest, `__b`, `__a`); a template `wf-tpls` (`--rows`, `--3`), `wf-tpl` (`--row`, `__i`, `__t`, `__c`) and what an applied one says `wf-applied`; the box a sentence to the Assistant is written in `as-in`, `as-foot`; a form's fields `wf-fields` (`--3`, `__w` one as wide as the form, `__set`), two columns `wf-two` (`--wide`), a list in prose `wf-list`, a card that is one fold `wf-card--fold`, meters with bars of one length `wf-meters`; what a task meets `wf-meet` (`__g` a group as a fold, `__all` and `__o` every group opened, `is-after` what comes after the row that stops it); tables `wt--slot`, `wt--why`; lanes of time `aw`, `aw-l`, `aw-svg`, `aw-key` with their SVG classes; the map `fmap` with its SVG classes, `fmap-tools`, `fmap-key`; a watch's board `wwb`, `wwb__b` (`--wide`); a form in a card whose controls a fieldset holds `wf-cardform`, its parts at the card's gap |
| The ? of a card head (WorkShell, #1325) | `wf-help`, the button; `wf-tip` (a `details`) with `wf-tip__b`, its popover: the definition and one docs link, over the card under its head. It opens and closes with no script; Escape and a press elsewhere need the console's |
| An automation's pages (#1359) | its On or Off in the head `wf-onoff`; what applies in groups `wt--groups`, `wt__g`, the row that holds a job `wt__hold` with its tone, the rows after it `wt__after`; a cell and its note `wt__v`, `wt__s`, `wt--top`; forms `ae-forms`, `ae-form`, `ae-kinds`, a stage `ae-st` (`--off`), a limit `ae-lim` with its reason `ae-why`, a chip a tool or a word `ae-tools`, `ae-tool`, boxes `ae-n` and `ae-w`, switches under their heading `ae-set`, a form's parts, each a line until it is opened, `ae-parts`, `ae-part` (`__b`), what is changed and not written `ae-bar`, a line added or removed `ae-add`, `ae-del`, a field a person sets `ae-who`; an always-on automation's thread `rs-thread`, `rs-q`, `rs-t`, `rs-re`, its list `rs-list` and its log `rs-log` |
| Home's runs in short (#1476) | the summary `rsum` (`__lbl`, `__name` a project id cut in its tag, `__r`, `__r--axis`, `__sum`, `__note` a note that may name a host), a refused run `rsum-ref`, an axis label a narrow card drops `tax--wide`; its bars are the timeline's own `tp--*`, `tail`, `tl-future`, `tnow`, `tax`, `tnowcap` |
| Shell parts both layouts use | `live` (`--retry`, `--off`) in the top line, `roundbtn`, `brandpill__m` (the pi mark beside the name) |
| A page outside the shell (sign-in, an error, a gateway's page) and the guide's | `page`, `top` (`__end`), `brandpill`, `titlebar` (`__lead`, `__sub`); `back`, the way back on a kept file |
| Filters | `fpill` (`--on`), `projseg`, `search`, `filterbar` (`--collapsible`, `__toggle`) |
| Card | `card` (`--flush`, `--tint`, `--ring`), `card__head`, `card__sub`, `cards-2/3/4`, `cols`, `stack` |
| Big numbers | `kpi`, `bigpair`, `big`, `tri`, `rows`, `rowpill` |
| Status | `badge`, `chip`, `ptag`, `vtag`, `dot`, `count`, `tile`, `sls` / `sl` |
| Actions | `btn` (`--primary`, `--answer`, `--paid`, `--danger`, `--confirm`, `--confirm-paid`, `--confirm-danger`, `--ghost`, `--sm`, `--lg`, `--round`) |
| Write flow | `diff`, `confirm` (`--paid`, `--danger`), `ticket` |
| Feedback | `outcome`, `banner` (`--sm`), `empty`, `collapsed` |
| Data | `tbl` (`--stack`), `tbl-wrap`, `tbl-foot`, `pager`, `facts` (`--1`, `--3`), `fact` |
| Levels | `meterrow`, `pbar`, `capbars` / `cap`, `ring`, `sd`, `phases`, `pnone` |
| Timeline | `tl-wrap`, `tl`, `tl__h`, `tl__r` and the SVG classes `tp--*`, `tnow`, `tl-future`, `dep`, `gapline`, `tail` |
| Waitlists and hosts | `wl`, `wl__g`, `wbar`, `qrow`, `qp`, `hosts`, `hostrow` |
| Transcript | `tx`, `tx__e` (`--user`, `--assistant`, `--error`, `--note`, `--compaction`, `--restart`, `--skipped`, `--end`) |
| Fields | `field` (`--err`), `input` (`--code`), `select`, `textarea`, `cmd`, `seg` (links, buttons, or labels around radio inputs in a form), `tabs` |
| States | the Confirm states and Live states cards: previewing, no change, reserve sentences, refusals, bulk results, live, reconnecting, not live, kept still while in use, shown as last seen |

- Every write is two steps: preview, then Confirm.
  - One exception: a press that only stops new runs, such as Put in shadow, Turn off or Stop following, applies at once, and only where the server's own preview says it is one. Nothing opens or scrolls on its way; the done banner with its Undo is then in view, with the focus. Where something else on the page is changed and not applied, the press waits for a Confirm like any other. A card with such a press says which they are.
  - A second one: a step of a To do (#1470), ticked or taken back. It starts nothing, stops nothing and spends nothing, every operator sees it, and the same box takes it back. So the press applies at once, only where the server's own preview says so, the page is not read again, and no banner stands over it: the box, the count and who ticked it change in place, and the reader and the focus stay at that step.
  - The preview opens in a `confirm` bar below the card that asked, never inside a table cell. On the board it opens above the lanes, with the card that asked ringed, and in the open task right under what asked: a lane is too narrow for it. In a list, such as Needs you, it opens above the rows, with the row that asked ringed.
  - It lists what will happen, an Undo line, and when the preview ticket expires.
  - Paid confirms fill yellow; destructive confirms fill red.
- After a write, a `banner` names the change, links its audit row and offers Undo.

## Built for the CSP

- No `style=` attributes and no inline scripts, in one stylesheet.
- Each preview keeps its page-only rules in a small `<style>` block so the card renders on its own. In the console they join `bundle.css`, prefixed by page, so the CSP's `style-src 'self'` holds.
- Positions and levels are SVG attributes: timeline pill `x` and `width` in percent, bar widths, ring dash lengths.
- Tones are classes that set `--tone`, `--tone-ink`, `--tone-tint` and `--on-tone`.
- Panels stay `section#p-<name>[data-panel]` and are self-contained, so live updates can swap them whole.

## Iconography

- Glyphs are inline SVG symbols on a 24px grid in one sprite per page: a 1.8px stroke with round caps, or a solid fill for the running dot, the stop square and the pause bars. Reference them with `<use href="#i-name">` and size them with `ic`, `ic--sm` or `ic--lg`. They take `currentColor`.
- No Unicode symbols in the UI. The terminal panel's ● ✔ ⚠ ✘ map to the running, done, attention and failed glyphs.

## Accessibility

- Every text pair meets WCAG AA in both themes.
- Use a skip link, `role="status"` on the live pill, `role="meter"` or an `aria-label` on every bar, ring, capsule and timeline row, and `aria-live` on confirm previews.
- Focus is a 2px `focus` ring, offset 2px.
- Viewers never see a failed job's reason text, transcripts, phase names, chat, the audit log or action buttons. They do see a run's reason sentence and what to do.
- Reduced motion: only the live dot pulses, and only when motion is allowed.
