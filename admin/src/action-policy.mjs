/**
 * The operator's delegation is about a concrete transition, never a model's reason for wanting it (#766).
 * Keep this module independent of HTTP and pi so both surfaces judge exactly the same evidence.
 */
import { SETUP_ACTION_NAMES } from "./setup-actions.mjs";
import { councilChange } from "@edgehero/pi-dispatch/council-change";
import { GRANT_MODE_CLASSES, classMode } from "@edgehero/pi-dispatch/merge-grant";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
const rule = (mode, reason, ...tools) => Object.freeze({ mode, reason, tools: Object.freeze(tools) });
/**
 * Issue #1292 (the owner's decision, 2026-12-07): `chat-card` is a person's action that the fleet chat may also draft as
 * a card, which the person confirms through the console's own preview in their own session. Every other surface treats
 * it as `person`: no tool (the operator's pi extension, interactive or not), no agent token and no kept page's ask for
 * another action reaches it. Plain `confirm` would have opened it to every interactive tool surface, which the owner did
 * not allow.
 */
export const AGENT_MODES = Object.freeze(["unattended", "confirm", "chat-card", "person"]);
/** The modes no tool and no agent ever applies: a person's, at the console. */
export const PERSON_MODES = Object.freeze(["person", "chat-card"]);
export const ACTION_AGENT_POLICIES = Object.freeze({
  ...Object.fromEntries(SETUP_ACTION_NAMES.map(name => [name, rule("person", "Host services, credentials and viewer invitations require the operator at the console.")])),
  "setting-set": rule("confirm", "Only a decrease of a cap explicitly present in the settings file is unattended.", "dispatch_set"),
  "setting-unset": rule("confirm", "Unsetting can restore a larger inherited limit.", "dispatch_set"),
  "trigger-add": rule("confirm", "A trigger acts later and can widen a reviewed narrowing.", "dispatch_trigger_add"),
  "trigger-edit": rule("confirm", "Only turning existing execution flags off is unattended.", "dispatch_trigger_edit"),
  // Issue #1359 row 4: one way to delete an automation, `automation-delete` on its History tab, whose preview names the tasks in
  // line it cancels; an add's Undo opens it too, held to the entry it added. `trigger-delete` is a person's, and no button or
  // card reaches it: the tool, which still names it, and the fleet chat are refused and told where a person deletes one.
  "trigger-delete": rule("person", "A person deletes an automation on its History tab, whose preview names the tasks in line it cancels", "dispatch_trigger_delete"),
  // Issue #1359 (decision 4 of 15 Dec): an automation's Delete from its History tab cancels the tasks it has in line and has no
  // Undo, so it is a person's alone, from the page that showed them: no tool, no agent token and no card of the fleet chat.
  "automation-delete": rule("person", "Deleting an automation cancels its tasks in line and has no Undo; a person does it from its page."),
  // Issue #1359: the switch of one automation. Off only stops new starts, as a pause does, and the evidence below holds it to
  // that; on lets its events start paid runs again, whoever switched it off, so a person confirms it. A name starts nothing
  // and is what a person reads on every later Confirm, so they confirm that too.
  "trigger-off": rule("unattended", "Switching an automation off only prevents starts, but for a test of main that holds merges back.", "dispatch_trigger_off"),
  "trigger-on": rule("confirm", "Switching an automation on lets it start paid runs again, and a person may have switched it off.", "dispatch_trigger_on"),
  "trigger-name": rule("confirm", "A name is what a person reads on every later confirm.", "dispatch_trigger_name"),
  "pause-window-add": rule("unattended", "Adding a pause only prevents starts.", "dispatch_pause_add"),
  "pause-window-edit": rule("confirm", "Editing a pause can release work paused by a person.", "dispatch_pause_edit"),
  "pause-window-delete": rule("confirm", "Deleting a pause can release work paused by a person.", "dispatch_pause_delete"),
  "limit-add": rule("confirm", "A new restrictive row is unattended only without a size or reserved minimum.", "dispatch_limit_add"),
  "limit-edit": rule("confirm", "Only explicit cap decreases within the same scope are unattended.", "dispatch_limit_edit"),
  "limit-delete": rule("confirm", "Deleting a limit widens the work it bounds.", "dispatch_limit_delete"),
  "project-add": rule("confirm", "Project membership determines which limits apply.", "dispatch_project_add"),
  "project-edit": rule("confirm", "Project membership determines which limits apply.", "dispatch_project_edit"),
  "project-delete": rule("confirm", "Project membership determines which limits apply.", "dispatch_project_delete"),
  "envelope-set": rule("confirm", "The operator sets the allocation boundary.", "dispatch_envelope_set"),
  "priorities-set": rule("unattended", "Weights remain inside the current envelope and its delegation bounds.", "dispatch_priorities_set"),
  "allocation-revert": rule("confirm", "Reverting bypasses a new plan's delegation step and interval.", "dispatch_allocation_revert"),
  "fleet-pause": rule("unattended", "A pause prevents new starts.", "dispatch_pause"),
  "queue-pause": rule("unattended", "A pause prevents new starts.", "dispatch_pause"),
  "fleet-resume": rule("confirm", "A pause has no owner; resuming can release a person's pause.", "dispatch_resume"),
  "queue-resume": rule("confirm", "A pause has no owner; resuming can release a person's pause.", "dispatch_resume"),
  // Issue #1136: a resident's own pause and resume, as the fleet's: a pause stops it and spends nothing; a resume starts it
  // from its entry as the triggers file reads then, and a model side spends again.
  "resident-pause": rule("unattended", "A pause stops a resident and spends nothing.", "dispatch_resident_pause"),
  "resident-resume": rule("confirm", "Resuming starts a resident from its current entry, and it may spend again.", "dispatch_resident_resume"),
  "resident-restart": rule("confirm", "Restarting stops a resident and starts it again from its current entry, in a new segment that may spend.", "dispatch_resident_restart"),
  // Issue #1192: a pin changes what Home shows first, to everyone, and spends nothing; the owner's decision lets
  // fleet agents pin and unpin as people do, 8 in all.
  "artifact-pin": rule("unattended", "A pin changes what Home shows first and spends nothing.", "dispatch_artifact_pin"),
  "model-pool-check": rule("person", "A paid call to each model in a pool is started by a person, from Models."),
  // Issue #1097: a dispatcher's pause and resume are a person's, the owner's decision: a pause stops its decisions and
  // spends nothing, a resume lets it spend again.
  "dispatcher-pause": rule("person", "A dispatcher is paused by a person, from its page."),
  "dispatcher-resume": rule("person", "A dispatcher's decisions, which spend, are resumed by a person, from its page."),
  // Issue #789: one workflow of a workflow dispatcher, from its page; its steps spend, and a cancel deletes its checkpoint.
  // Issue #1268 (`CONST-TRIGGER-AUTHOR-GATE` "Dispatcher exception"): what a learning automation starts is a person's to judge, to let
  // happen and to stop: the model's own word for its starts would be no bar at all.
  "dispatcher-start-mark": rule("person", "Only a person says whether a start in shadow was right: it decides what may start by itself."),
  "dispatcher-start-on": rule("person", "Only a person lets a learning automation start one that changes code."),
  "dispatcher-start-off": rule("person", "A person puts an automation back in shadow, from the learning automation's page."),
  "dispatcher-starts-stop": rule("person", "A person stops every start of every learning automation."),
  "dispatcher-starts-resume": rule("person", "Only a person lets learning automations start again."),
  "dispatcher-proposal-dismiss": rule("person", "A person answers what a learning automation proposes."),
  "workflow-pause": rule("person", "A workflow dispatcher's workflow is paused by a person, from its page."),
  "workflow-resume": rule("person", "A workflow's steps, which spend, are resumed by a person, from its page."),
  "workflow-cancel": rule("person", "A workflow is cancelled by a person, from its page: its checkpoint is deleted and cannot be brought back."),
  "artifact-unpin": rule("unattended", "An unpin takes a pin off Home and touches no file.", "dispatch_artifact_unpin"),
  "cancel-active": rule("unattended", "Cancellation stops work without widening its authority.", "dispatch_cancel"),
  "cancel-queued": rule("unattended", "Removal prevents a queued start.", "dispatch_cancel"),
  // Issues #1336 and #1337: a person's levers on a wait. Start now skips a date or a wait check someone chose, and starts a
  // run that may spend; a cleared cooldown sends jobs back to a provider that refused them. The agent names the page.
  "start-now": rule("person", "Skipping a job's date or its wait check is a person's choice, on the job's page or the System page's In line."),
  "held-change": rule("person", "When a held job starts is a person's choice, on Fleet's Jobs."),
  "cooldown-clear": rule("person", "Sending jobs back to a model that failed is a person's choice, on Models."),
  "cancel-held": rule("unattended", "Removal prevents a held start.", "dispatch_cancel", "dispatch_wait_cancel"),
  "cancel-all-held": rule("unattended", "Removal prevents held starts.", "dispatch_cancel"),
  "remove-failed": rule("unattended", "Removal does not restart work.", "dispatch_remove_failed"),
  "remove-all-failed": rule("unattended", "Removal does not restart work.", "dispatch_remove_failed"),
  "retry-failed": rule("confirm", "Retry replays fields which the operator may since have narrowed.", "dispatch_retry_failed"),
  "retry-all-failed": rule("confirm", "Retry replays fields which the operator may since have narrowed.", "dispatch_retry_failed"),
  "trigger-fire": rule("unattended", "The current local flow and process grants are checked again before enqueue.", "dispatch_trigger_fire"),
  "rerun": rule("confirm", "Only a freshly admitted local or cron start is unattended.", "dispatch_rerun"),
  // dispatch_run has no separate console form; it still declares the policy of its tool entry point.
  "run-enqueue": rule("unattended", "Every local start passes the current process's six admission limits.", "dispatch_run"),
  "pause-windows": rule("person", "Replacing the whole list can release a person's pauses."),
  "model-role-edit": rule("person", "A person reviews role mappings and fallback changes; tools cannot adopt a model."),
  // Issue #1683: one change reaches every automation that draws from the pool.
  "model-pool-edit": rule("person", "Only a person changes a model pool, since every automation that uses it follows."),
  // Issue #1778: it reaches every automation with a model of that provider, and which limit each draws from.
  "model-agent-edit": rule("person", "Only a person chooses what runs a model, since every automation with it follows."),
  // Issue #1193 (the owner's 5 Dec decision): a resident's entry is written by a person's Confirm. The fleet chat may
  // propose an add, an edit or a delete as a card (never its own entry, never a person-only field); switching the fleet
  // chat on is setup's, a person's alone.
  "resident-add": rule("confirm", "A new resident starts on its worker's next tick and may spend from its day hold.", "dispatch_resident_add"),
  "resident-edit": rule("confirm", "A changed entry restarts the resident in a new segment that may spend.", "dispatch_resident_edit"),
  "resident-delete": rule("confirm", "Deleting stops the resident on its worker's next tick.", "dispatch_resident_delete"),
  "starter-apply": rule("confirm", "A starter adds triggers that run and spend, desks that start, and a project with its day cap.", "dispatch_starter_apply"),
  "starter-undo": rule("confirm", "Undoing a starter removes its triggers, desks, project and day cap, and cancels its automations' tasks in line.", "dispatch_starter_undo"),
  // Issue #1324 (the owner's 9 Dec decision): the fleet chat may propose upgrading a built-in starter as a card; an outside
  // one's upgrade and every roll back are a person's own, on the starter's page.
  "starter-upgrade": rule("confirm", "An upgrade may add schedules that run and spend, raise a cap, and replace a starter's flows.", "dispatch_starter_upgrade"),
  "starter-rollback": rule("person", "Rolling back puts back what the last upgrade replaced; only a person does it, on the starter's page."),
  "fleet-chat-declare": rule("person", "Switching the Assistant on is a person's choice, on Setup."),
  "trigger-environment-edit": rule("person", "A person writes these fields here; no tool reaches this action."),
  // Issue #1359: New automation on the console, a person's: its name, its dollar limits and pasted lines are a person's to write.
  "automation-add": rule("person", "A person adds an automation on New automation, with what only a person sets; a tool proposes one with dispatch_trigger_add."),
  // Issue #834: whether a merge grant merges is a person's, on the trigger's page; the grant itself is written by hand.
  // Issue #1228: the stop every worker reads. Stopping only prevents harm, so it is unattended, as the fleet pause is;
  // resuming lets every merge-mode grant merge again, a person's alone.
  "merge-gate-stop": rule("unattended", "A stop prevents every merge and spends nothing.", "dispatch_merge_stop"),
  "merge-gate-resume": rule("person", "Resuming lets every merge-mode grant merge again; only a person resumes."),
  // Issue #1581: a person's own, both: the hold is what a person set up, and a test beyond the ones its merges ask for is paid.
  "main-test": rule("person", "A person asks for a test of main beyond the ones merges ask for; each one is paid."),
  "main-let-go": rule("person", "A person set up that merges wait while main fails, so only a person lets them go on."),
  // Issue #1254: a project's roadmap. The goals are the person's, and what is worked next is a person's to decide: the
  // fleet chat may propose a move, a pin or taking one off, which the person confirms, since an item in Now is what a
  // roadmap's drive may start; settings, applying a flow's proposal and Update now stay at the console.
  "roadmap-settings": rule("person", "The goals are the person's, and widening what a roadmap flow may change alone is a person's to confirm."),
  // Issue #1254 (the owner's decision, 8 Dec): an operator's agent edits a roadmap as a person does, Now included, and
  // what it puts in Now counts for drive. The goals, the mode, Update now and drive's switch stay a person's.
  "roadmap-move": rule("unattended", "An operator's agent may move a roadmap's items, Now included, as a person does.", "dispatch_roadmap_move"),
  // Issue #1294: adding an existing item is a move onto the roadmap, an agent's as a person's; making one writes an issue
  // on the forge, so it is a proposal the person confirms.
  "roadmap-add": rule("unattended", "An operator's agent may add an existing item to a roadmap as a person does.", "dispatch_roadmap_add"),
  "roadmap-make": rule("confirm", "Making an item writes a new issue on the forge, so the person confirms it.", "dispatch_roadmap_make"),
  // Issue #1358: a task a person writes starts a paid run on a forge issue in their name: theirs alone, in their own session.
  "task-draft": rule("person", "A draft sends a person's words to a model and costs money; only a person asks for one, on New task."),
  "task-draft-stop": rule("person", "A person stops the draft they asked for, on New task."),
  "plan-draft": rule("person", "A draft of a goal's tasks sends a person's goal to a model and costs money; only a person asks for one, on New task."),
  "plan-draft-stop": rule("person", "A person stops the draft of a goal's tasks they asked for, on New task."),
  "steps-draft": rule("person", "New steps for a To do send its request to a model and cost money; only a person asks for them, beside the step."),
  "steps-draft-stop": rule("person", "A person stops pi writing the steps they asked for, beside the step."),
  // Issue #1310: a goal opens issues recorded as the person's and places them as their moves, and its later items enter Now as their
  // placement, so only a person confirms one: at New task, or on the fleet chat's card, in their own session with the very body
  // the card binds. Closing a plan only stops what would still move by itself. A refused task is tried again by the person.
  "plan-create": rule("chat-card", "A goal opens issues recorded as the person's and places them as their moves; only a person confirms it: in New task, or on the Assistant's card, in their own session.", "dispatch_plan"),
  "plan-close": rule("person", "A plan is the person's who confirmed it; a person closes it, on its page or the Roadmap. Closing moves nothing back."),
  "plan-task-again": rule("person", "Trying a refused task of a plan again opens an issue recorded as the person's; only a person does it, on the plan."),
  "task-create": rule("person", "A new task opens an issue and starts a paid run; only a person makes one, on New task."),
  "task-add": rule("person", "Adding to an issue writes a comment recorded as the person's and starts a paid run; only a person does it, on New task."),
  "task-give": rule("person", "What a task is given is recorded as the person's and may start a paid run; only a person gives it, on its task."),
  "task-given-away": rule("person", "Taking away what a task was given deletes it; only a person does, on its task."),
  "start-elsewhere": rule("person", "Starting a run again on another machine is a paid start and lets go of what it had done; only a person does it."),
  "task-start": rule("person", "Start it starts a paid run on an issue; only a person does, on its task."),
  "folder-task-create": rule("person", "A task on a folder starts a paid run in a person's own folder's copy; only a person makes one, on New task."),
  "folder-task-again": rule("person", "Another run of a folder's task costs money; only a person asks for it, on the task."),
  "folder-task-apply": rule("person", "Apply writes in a person's own folder; only a person does it, on the task, after a preview."),
  "folder-task-put-back": rule("person", "Putting back what an Apply wrote over writes in a person's own folder; only a person does it, on the task, after a preview."),
  "folder-task-drop": rule("person", "Dropping a task throws away what pi changed; only a person does it, on the task."),
  "roadmap-pin": rule("unattended", "An operator's agent may pin an item as a person does.", "dispatch_roadmap_pin"),
  "roadmap-unpin": rule("unattended", "An operator's agent may take a pin off as a person does.", "dispatch_roadmap_unpin"),
  "roadmap-apply": rule("unattended", "An operator's agent may apply a roadmap proposal or request as a person does.", "dispatch_roadmap_apply"),
  "roadmap-dismiss": rule("unattended", "An operator's agent may keep a roadmap as it is as a person does.", "dispatch_roadmap_dismiss"),
  "roadmap-view": rule("unattended", "The Roadmap tab's default view changes how a page opens, never the roadmap.", "dispatch_roadmap_view"),
  "roadmap-drive-on": rule("unattended", "Only in drive mode with drive's shadow record at its bar, judged again before it applies; anyone may switch it off (CONST-TRIGGER-AUTHOR-GATE, the roadmap drive exception).", "dispatch_roadmap_drive_on"),
  "roadmap-drive-off": rule("unattended", "Anyone may switch drive's real starts off: it only stops starts.", "dispatch_roadmap_drive_off"),
  "roadmap-drive-stop": rule("unattended", "Anyone may stop every project's drive: it only stops starts.", "dispatch_roadmap_drive_stop"),
  "roadmap-drive-resume": rule("person", "Only a person resumes drive once it was stopped."),
  "roadmap-update-now": rule("person", "Updating a roadmap by hand starts a paid run that only a person starts; the cadence starts the rest."),
  // Issue #1242: a project's council. Who votes, on which models and for how much, is a person's, on the project's page; what it
  // may decide and the notes it reads by the fleet chat proposes and a person confirms, shorter notes too. Narrowing is an act of
  // its own, so that one mark never stands for both: its planner, and the judge below, refuse whatever does more.
  "council-settings": rule("person", "Who votes on a project's requests, on which models and for how much, is a person's to set."),
  "council-mandate": rule("confirm", "A council that may decide more lets models settle more, so a person confirms it.", "dispatch_council_mandate"),
  "council-notes": rule("confirm", "A council reads the decision notes as the person's own will, so a person confirms every word of them.", "dispatch_council_notes"),
  "council-narrow": rule("unattended", "Narrowing a council only sends a person more; its act refuses anything wider.", "dispatch_council_narrow"),
  // Issue #1241: whether a council settles by itself is a person's confirm alone. A file edited to say so is shadow without it.
  "council-decide-on": rule("person", "Only a person lets a council decide, on its project's page, once its shadow record meets the bar; no tool, chat or file can."),
  "council-decide-off": rule("person", "Putting a council back in shadow is a press of the person's; an agent narrows its mode with the act for that."),
  // Putting that back widens it again, so it is a person's, pressed on the line where the chat said what it did.
  "council-undo": rule("chat-card", "Putting back what the Assistant narrowed lets a council do more again, so only a person does it, on the chat's own line."),
  // Central lists: which projects a list spans, its goals and its Now limit are a person's, at the console. Its items'
  // moves, pins and unpins are an operator's agent's too, as a project's roadmap's are; the fleet chat's tools for them
  // come with the Lists tab, and until then an agent token reaches them through the console's action API.
  "list-add": rule("person", "Which projects a central list spans, and its goals, are a person's to declare."),
  "list-edit": rule("person", "A central list's projects, goals and Now limit are a person's to change."),
  "list-delete": rule("person", "Deleting a central list takes its lanes, pins and log with it; a person decides that."),
  "list-move": rule("unattended", "An operator's agent may move a central list's items, Now included, as a person does.", "dispatch_list_move"),
  "list-pin": rule("unattended", "An operator's agent may pin a central list's item as a person does.", "dispatch_list_pin"),
  "list-unpin": rule("unattended", "An operator's agent may take a pin off a central list's item as a person does.", "dispatch_list_unpin"),
  // Issue #1328: a project's own views. A view shows only what its source's page shows each person, but which ones a project has is a
  // person's: an agent proposes one, which shows nothing until a person adopts it, and may choose among those that were adopted.
  "project-view-set": rule("person", "What a project's view shows is a person's to decide; an agent proposes one with dispatch_view_propose."),
  "project-view-delete": rule("person", "Deleting a view takes a page away that people open; only a person does it, on the project's page."),
  "project-view-propose": rule("unattended", "A proposed view is a spec beside the others: it shows nothing until a person adopts it, and spends nothing.", "dispatch_view_propose"),
  "project-view-adopt": rule("person", "A proposed view becomes a project's own only when a person adopts it, on the project's page."),
  "project-view-dismiss": rule("person", "Only a person dismisses a proposed view, on the project's page."),
  "project-view-default": rule("unattended", "Every view it may choose was adopted, and it changes how a page opens, never what is on it.", "dispatch_view_default"),
  "project-view-repository": rule("person", "Whose files count as adopted views is a person's to choose: whoever merges there then adds views."),
  "merge-grant-on": rule("person", "Only a person turns a merge grant's shadow off, so the worker merges; no tool can."),
  // Issue #1315: narrowing alone, so an agent makes it at once, where no project keeps it for a person (merge-grant-mode.mjs refuses there).
  "merge-grant-shadow": rule("unattended", "Back to shadow only makes the worker merge less.", "dispatch_merge_shadow"),
  "merge-grant-person": rule("person", "What a merge grant leaves to a person is a person's to say; What it learned only proposes it."),
  "learned-later": rule("person", "Whether a pattern pi saw is put aside is the person's it was shown to."),
  "project-task-kinds": rule("person", "What a project's tasks were for is counted by a person's own rules, in its Settings."),
  "merge-floor-add": rule("person", "What no grant merges and no job changes by itself is a person's to say, on an automation's Merging tab."),
  "project-merge-shadow": rule("person", "Whether an agent may put a project's merging back in shadow is a person's to say, in its Settings."),
  "project-model-relay": rule("person", "Whether a project's jobs hold the model key themselves is a person's to say, in its Settings."),
  "project-custom-views": rule("person", "Whether a page somebody drew is given a project's numbers is a person's to say, in its Settings."),
  // Issue #1293 (PR 7, the owner's decision of 2026-12-09): every triggers-file field a page sent a person to the file for
  // is a person's form, after a preview, a Confirm and an audit row; no agent tool gets any of it.
  "trigger-run-set": rule("person", "A trigger's image, skills folder, secrets, waits, limits and grants are set by a person, on its page; no tool can."),
  "trigger-put-back": rule("person", "The models, limits and instructions an automation had before a change are put back by a person, on its page."),
  "trigger-arm": rule("person", "Arming a spent one-shot again lets it start another paid run; only a person arms it, on its page."),
  "watch-rule-set": rule("person", "A watch rule starts jobs from outside events; only a person adds, changes or deletes one, on Watch."),
  "watch-source-set": rule("person", "A watch source admits deliveries from outside; only a person adds, changes or deletes one, on Watch."),
  // Issue #1359: the same file's watch and learning automations as New automation's forms; the Assistant's card only fills them.
  "main-set": rule("person", "A test of main starts paid runs nobody asks for one by one, and holds merges back; only a person sets one up."),
  "watch-set": rule("person", "A watch source and its rule admit outside events and start jobs; only a person adds or changes them, on New automation or the rule's Edit tab."),
  "health-set": rule("person", "A health target makes a worker read a forge or run a script on a machine, and keeps an issue; only a person adds, changes or removes one."),
  "dispatcher-set": rule("person", "A learning automation pays for a decision or a step of each event; only a person adds or changes one, on New automation."),
  // Issue #1309: follow-ups are paid jobs nobody asks for one by one, so whether they start is a person's to say.
  "trigger-follow-up": rule("person", "Follow-ups start paid runs by themselves; only a person sets them, on the automation's page."),
  "task-end": rule("person", "How a task ends is a person's to say, once: one last paid round, issues of what is left, or a close of its pull request and its issue."),
  "follow-up-stop": rule("person", "Whether pi goes on with a task by itself is a person's to say."),
  "follow-up-resume": rule("person", "Following a task again may start paid runs by itself; only a person says so."),
  // Issue #1568: what a person settled binds the agents of a task, so only a person lets one ask again.
  // Nor may an agent move the line a task is done by: a review holds its own change to it.
  "finish-set": rule("person", "What a task is done by is a person's to say, on its task."),
  // Issue #1567: how long a machine keeps a waiting job's memory, files and keys, or a lock others wait for.
  "question-keep": rule("person", "How long a sandbox waits for an answer is a person's to say, on its task."),
  "question-free": rule("person", "Whether a waiting sandbox is closed is a person's to say, on its task."),
  // Issue #1580: whether jobs start again where several stopped for one cause: each start may be paid.
  "fault-try": rule("person", "Whether a paid job tries a fault now is a person's to say, on its request."),
  "fault-go-on": rule("person", "Letting the jobs behind a fault go on starts paid runs; only a person says so."),
  "request-pass": rule("person", "Who takes a request is for the people of the console to say."),
  // Issue #1717: whether the machines tell a person of a failure, or of what waits for them.
  "notify-off": rule("person", "Whether a person is told of a failure or of what waits is theirs to say, on Settings."),
  "notify-on": rule("person", "Whether a person is told of a failure or of what waits is theirs to say, on Settings."),
  "start-other-model": rule("person", "Another model for a waiting task is paid by a key where a plan was to pay; only a person chooses that."),
  "task-tell": rule("person", "What a person gets a message of is for them to say, on its task."),
  "setup-talk-say": rule("person", "The setup talk asks the person who sets pi-dispatch up, and nobody answers for them."),
  "setup-talk-github": rule("person", "It makes an App on GitHub and keeps its key on this machine; only a person does it."),
  "setup-talk-apply": rule("person", "Setting pi-dispatch up decides what pi works on and what it may cost."),
  "setup-talk-undo": rule("person", "It takes projects, limits and automations away, and cancels what waits in line for them."),
  "setup-ready-again": rule("person", "It starts services on the console's own machine."),
  "settled-drop": rule("person", "Whether pi may ask again what a person settled is a person's to say, on its task."),
  // Issue #1674: the goals: what pi's work is measured against, so nothing that does the work sets one or says that it is completed.
  "goal-make": rule("person", "What everything works toward is a person's to say, on Goals."),
  "goal-change": rule("person", "A goal's name, its day and what belongs to it are a person's to change, on the goal."),
  "goal-help": rule("person", "Which goal helps which is a person's to say, on the goal."),
  "goal-reached": rule("person", "A goal's tasks and parts show that it is completed and proven, or a person says that it is completed; no tool can."),
  "goal-end": rule("person", "Ending a goal is a person's to say, on the goal."),
  "goal-task": rule("person", "Which goal a task is for is a person's to say."),
  "goal-place": rule("person", "Which goal a task is for is a person's to say, also where it moves with it."),
  "goal-unmake": rule("person", "A goal that was just made is a person's to take out again."),
  // Issue #1668: what a project is measured by, and that a part of it works: nothing that does the work says either.
  "part-save": rule("person", "A project's parts are a person's to name, on its Progress."),
  "part-remove": rule("person", "Whether a project still has a part is a person's to say, on its Progress."),
  "parts-add": rule("person", "A project's parts are a person's to name, on its Progress."),
  "parts-remove": rule("person", "Whether a project still has a part is a person's to say, on its Progress."),
  "parts-draft": rule("person", "A proposal of parts sends a project's folders, labels and README to a model and costs money; only a person asks for one."),
  "parts-draft-stop": rule("person", "A person stops the proposal they asked for, on the project's Progress."),
  // Issue #1674: pi's look at the goals: what it may change alone and what of its proposal is kept are a person's to say. The Assistant
  // may put the ask on a card, in the person's words, which they confirm; no agent and no kept page asks for one.
  "goals-organise": rule("chat-card", "A look sends the goals and the titles of the open tasks to a model and costs money; only a person confirms one: on Goals, or on the Assistant's card.", "dispatch_goals_organise"),
  "goals-organise-stop": rule("person", "A person stops pi's look at the goals, on Goals."),
  "goals-keep": rule("person", "What of pi's proposal becomes so is a person's to confirm, on Goals; no tool can."),
  "goals-leave": rule("person", "Leaving out what pi proposed is a person's to say, on Goals."),
  "goals-undo": rule("person", "Taking back what pi changed about the goals is a person's, on Goals."),
  "goals-may": rule("person", "What pi may change about the goals without asking is a person's to say; no tool can."),
  "part-mark": rule("person", "Only a test of main or a person says that a part works; no tool can."),
  "project-repair": rule("person", "Which label says that a task is repair is a person's to say, on the project's Progress."),
  "settled-rule-change": rule("person", "A rule of a whole project is written by a person, in the project's Settings."),
  "settled-project-drop": rule("person", "Whether pi may ask again what a person settled for a whole project is a person's to say, in the project's Settings."),
  // Issue #1573: what a goal waits for is decided by a person, whom it binds and whom no council and no job stands in for.
  "decision-answer": rule("person", "Only a person decides what a project's goal waits for, on Home or on its Roadmap; no council, job or tool can."),
  "decision-undo": rule("person", "Only a person takes back what a person decided for a project's goal; no tool can."),
  "project-follow-ups": rule("person", "Whether a project's follow-ups start paid runs is a person's to say, in its Settings."),
  "project-fix-drafts": rule("person", "Whether pi may draft fixes from a project's questions is a person's to say, in its Settings."),
  "answer-rule-set": rule("person", "An answer rule is a person's, on its own page; no tool can set this rule."),
  "envelope-rebase": rule("person", "Which envelope re-bases the fleet's split is a person's to say, on the budget split."),
  "secret-profile-add": rule("person", "Resolver declarations grant host execution."),
  "secret-profile-remove": rule("person", "Resolver declarations belong to the operator."),
  "secret-bundle-add": rule("person", "Bundle declarations grant credentials and host execution."),
  "secret-bundle-remove": rule("person", "Bundle declarations belong to the operator."),
  // Issue #1292 (the owner's decision, 2026-12-07): the fleet chat may draft an answer or a decision as a card, sent only
  // once the person confirms it in their own session, recorded as theirs, given through the fleet chat.
  "parked-answer": rule("chat-card", "Only a person sends an answer or decides an approval: at the console, or on the Assistant's card, which they confirm in their own session.", "dispatch_answer"),
  "question-answer": rule("chat-card", "Only a person answers a question a skill asked: at the console, or on the Assistant's card, which they confirm in their own session; no other tool can.", "dispatch_answer"),
  // Issue #1470: what a person did outside pi-dispatch is theirs alone to say, and nothing can check it. The fleet chat may write
  // their report or their day down on its card, as it drafts an answer; a step is ticked, and a hold taken off, by the person.
  "todo-report": rule("chat-card", "Only a person reports a To do: at the console, or on the Assistant's card, which they confirm in their own session. It is their word that something outside pi-dispatch was done.", "dispatch_answer"),
  "todo-tick": rule("person", "Only a person ticks a To do's step: it is their word that it was done."),
  "todo-hold": rule("chat-card", "Only a person says that a To do is ordered, or asks to be reminded of it: at the console, or on the Assistant's card, which they confirm in their own session.", "dispatch_answer"),
  "todo-release": rule("person", "Only a person takes a To do's hold off."),
  "question-withdraw": rule("person", "Only a person says an item no longer needs a question; no tool can."),
  // Issue #1357: an approval whose trigger changed, which nothing can decide any more. Ending it grants nothing, and it is
  // still a person's to say that an answer is not waited for; not the fleet chat's card either.
  "approval-end": rule("person", "Only a person ends an approval request that its trigger left behind; no tool can."),
  // Issue #1571: the lines of a protected file, and the one way they reach a branch. Reading them and saying yes is what a person is asked for.
  "change-approve": rule("person", "Only a person approves a change to a protected file, under its lines at the console; no tool, no agent and no council can."),
  "change-take-back": rule("person", "Only a person takes back a change a person approved; no tool can."),
  "answer-withdraw": rule("person", "Only a person takes back an answer a person gave; no tool can."),
  // Issue #1240: Decide now. It frees a request for the person who decides it and spends nothing, and it is still theirs to say
  // that they will not wait for the votes; an agent may stop the job as any other (`cancel-active`).
  "council-take-over": rule("person", "Only a person takes a request over from its council; no tool can."),
  "standing-answer-add": rule("person", "Only a person adopts standing guidance."),
  // Issue #1317: what a run proposed stays a proposal until a person adopts it, and an answer whose source changed stays held back
  // until a person agrees again. Not the fleet chat's card either: its words would be the model's.
  "knowledge-adopt": rule("person", "Only a person adopts a note a run or a resident proposed; no tool can."),
  "knowledge-dismiss": rule("person", "Only a person dismisses a note a run or a resident proposed; no tool can."),
  "knowledge-reconfirm": rule("person", "Only a person agrees again to an answer, or changes one; no tool can."),
  "answer-draft-drop": rule("person", "Draft decisions belong to the person answering."),
  "steer": rule("person", "A message into a running agent must come from a person."),
  "steer-withdraw": rule("person", "A person owns the message being withdrawn."),
  // Issue #1266: a message to a resident and its withdrawal are a person's, as a steer is: no agent token, no tool and
  // not the fleet chat sends one (REQ-RESIDENT-MESSAGES, "Person-only").
  "resident-message": rule("person", "A message into a running agent must come from a person."),
  "resident-message-withdraw": rule("person", "A person owns the message being withdrawn."),
  "run-fork": rule("person", "A fork needs the operator's terminal."),
  // Issue #1293 (INT-HOST-REQUESTS): an operation a host's worker carries out, a person's alone (no tool, no agent token,
  // no fleet chat card), the owner's decision of 2026-12-09.
  "host-doctor": rule("person", "Running doctor on a host is asked by a person, from its page."),
  "host-restart": rule("person", "Restarting a host's worker can interrupt its jobs; only a person asks for it."),
  "receiver-restart": rule("person", "Restarting a host's receiver is a person's decision."),
  "egress-start": rule("person", "Starting a host's egress proxy is a person's decision."),
  // Issue #1293 (PR 6): a leftover container's removal and the import of a host's pi setup, a person's from the host's page
  // and Connections; the two-Valkey resume, a person's from Fleet.
  "host-leftover-remove": rule("person", "Removing a host's leftover containers cannot be taken back; only a person asks for it."),
  "host-import-pi": rule("person", "Importing a host's pi setup stages code that loads in every job; only a person asks for it."),
  "host-pi-update": rule("person", "Updating a host's own pi installs new code from the registry as that host's account; only a person asks for it."),
  "host-canary": rule("person", "A model canary is paid and holds every start on the fleet while it runs; only a person starts one."),
  // Issue #1322 (#1293 PR 11): Back up now and Restore, a person's from the Backup card: each stops a host's services, and a
  // restore puts its state back to another time.
  "host-backup": rule("person", "A backup stops a host's services while it copies its secrets; only a person asks for one."),
  "host-restore": rule("person", "A restore stops a host's services and puts its state back to another time; only a person asks for it."),
  // Issue #1359 (row 11): work on other machines, a person's from the page that holds it: Fire now on a schedule another
  // machine serves (paid), a copy of the triggers file over another machine's and its Put back (each writes a file there) and an always-on
  // automation's log read on its machine (it may hold issue text). No agent token asks for one, no tool, no fleet chat card:
  // the fleet chat may point a person at the page.
  "trigger-fire-elsewhere": rule("person", "Starting a schedule on another machine is a person's, from its page; no tool or agent asks another machine for a run."),
  "triggers-copy": rule("person", "A triggers file is written over another machine's only by a person, after a preview of the change and its digest."),
  "triggers-put-back": rule("person", "A machine's own triggers file is put back over a copy only by a person, after a preview, while its file is still that copy."),
  "resident-log-read": rule("person", "An always-on automation's log may hold issue text; a person reads it, and no agent or tool asks for it."),
  // Issue #1416: what a job may reach beside or despite the allowlist, at all three levels. An agent's own refused request is what
  // proposes most of them, so none of the three is ever an agent's, a tool's, a chat card's or a page's.
  "egress-allow": rule("person", "Allowing a host lets jobs send what they hold to it; only a person opens one."),
  "egress-block": rule("person", "Which hosts jobs may never reach is a person's to say."),
  "egress-answer": rule("person", "Opening the hosts a question asks to reach is a person's, under the question; no answer from anywhere else opens one."),
  "todo-look": rule("person", "Letting pi look again for several To dos at once answers each of them in a person's name, so only a person does it."),
  "todo-site": rule("person", "Opening a site for a To do lets jobs send what they hold to it, so only a person does it, on the To do itself; no answer from anywhere else opens one."),
  "egress-remove": rule("person", "Taking a host off a list opens or shuts it for jobs; only a person does it."),
  // Issue #1876: and the bound itself. Never an agent's: a text it read can ask for it, and it is what holds such a text in.
  "project-any-site": rule("person", "With any site open, what a project's jobs hold can be sent anywhere; only a person turns it on or off, and pi never asks for it."),
  // Issue #1361: what a machine is asked to do about itself, and the fleet upgrade. Each is one person's preview and Confirm; the
  // machine's own worker refuses one that does not carry what that Confirm makes.
  "host-rename": rule("person", "A machine's name is where its queue and its work are found; only a person changes it."),
  "host-retire": rule("person", "A retired machine is out of the fleet for good; only a person decides that."),
  "host-name": rule("person", "A machine's name is where its queue and its work are found; only a person gives it one."),
  "valkey-listen": rule("person", "Opening the queue to a network is a decision made by a person at Valkey's own machine."),
  // Issue #1762: who is let into the fleet, with which password and which keys.
  "host-join-line": rule("person", "A line lets a computer into the fleet, where it gets the queue's work; no agent, tool or chat ever makes one."),
  "host-join-drop": rule("person", "It shuts a machine out at once; only a person decides that."),
  "host-own-password": rule("person", "A machine's password is made and given by a person, at the machine that has the queue."),
  "host-key-send": rule("person", "It gives another machine a key that costs money or opens repositories; only a person sends one."),
  "host-retire-gone": rule("person", "Giving up what a gone machine had begun cannot be taken back; only a person decides that."),
  "host-jobs-move": rule("person", "Which machine does work that waits for one is a person's to change; it may start there at once."),
  "host-image-pull": rule("person", "Pulling a job image changes what every job of a machine runs in; only a person asks for it."),
  "host-proxy-reload": rule("person", "What jobs may reach is a person's to put in force."),
  "host-proxy-rules": rule("person", "New proxy rules cut the connections of the jobs that run; only a person asks for them."),
  "host-log-read": rule("person", "A worker's log may hold issue text and repository names; a person reads it, and no agent or tool asks for it."),
  // Issue #1362: what a person manages on one machine from any console.
  "host-settings-read": rule("person", "It reads out how a machine is set up; no agent or tool asks for it."),
  "host-bundle-try": rule("person", "It asks a secrets manager on a machine for a project's secrets; only a person does."),
  "host-updates-look": rule("person", "A machine asks a package registry when a person wants to know."),
  "host-global-read": rule("person", "It reads out what every job of a machine is told; no agent or tool asks for it."),
  "host-endpoint-set": rule("person", "It decides which servers inside your network a job may reach, so only a person changes it."),
  "host-global-write": rule("person", "It is an instruction to every job of a machine, so only a person writes it."),
  // Issue #1323: what outside tools a job can be given at all, and where its token goes.
  "integration-add": rule("person", "It gives jobs an outside tool and opens its host to every one of them; only a person adds one."),
  "mcp-server-add": rule("person", "It gives jobs an outside tool and opens its host to every one of them; only a person adds one."),
  "integration-remove": rule("person", "Jobs that use the tool stop before they start; only a person takes it out."),
  "host-forge-connect": rule("person", "It gives a machine's jobs a forge's token and opens its receiver to that forge; only a person does it."),
  "host-agent-try": rule("person", "A trial builds an image and starts a container on a machine; only a person asks for one."),
  "host-venue-check": rule("person", "A live check starts a container on a machine; only a person asks for one."),
  "dollar-counter-restore": rule("person", "A spend counter is what holds paid runs back; only a person raises one that was lost, on Spend."),
  "plan-save": rule("person", "A plan decides which runs count as paid, so only a person says what they pay for, on Spend."),
  "plan-remove": rule("person", "A plan decides which runs count as paid, so only a person removes one, on Spend."),
  "model-checks-save": rule("person", "Whom doctor asks about models, through which proxy, and what counts as the same model are a person's to say, on Models."),
  "portfolio-manager-setup": rule("person", "It starts a paid job each week that moves the budget split; only a person sets it up, on Spend."),
  "split-remove": rule("person", "Without the split no project is held to its share; only a person removes it, on Spend."),
  "host-metrics-timer": rule("person", "A timer on a machine is a change of its account; only a person makes it."),
  // Issue #1422: a machine's own disk.
  "host-disk-clean": rule("person", "What a clean-up removes does not come back; only a person asks for one before its time."),
  "host-image-list": rule("person", "It names the images on a machine, a person's own among them; no agent or tool asks for them."),
  "host-image-adopt": rule("person", "A tick lets pi-dispatch remove an image a person made; only a person gives it."),
  "fleet-upgrade-start": rule("person", "A fleet upgrade pauses every queue and changes the code of every machine; only a person starts one."),
  "fleet-upgrade-stop": rule("person", "Stopping an upgrade half way leaves every queue paused; only a person decides that."),
  "fleet-upgrade-go-on": rule("person", "Going on past a step that failed is a person's decision."),
  "fleet-upgrade-end": rule("person", "Ending an upgrade resumes every queue and starts spending again; only a person decides that."),
  "fleet-upgrade-rerun": rule("person", "It starts many paid runs at once; only a person decides that."),
  "fleet-upgrade-back": rule("person", "Putting a machine back to an older release is a person's decision."),
  "fleet-resume-deployment": rule("person", "Resuming the deployment's Valkey while this console names another starts spending; only a person decides which."),
  // Issue #1293 (PR 6b): a subscription connection's sign-in, sign-out, usage read and trial on the host that owns it, a
  // person's from its page: a sign-in hands a host a provider's credentials, and its answer may carry an authorization code.
  "host-auth-login": rule("person", "Signing a subscription in on a host is a person's, who answers what the provider asks."),
  "host-auth-logout": rule("person", "Signing a subscription out stops the jobs that need it; only a person decides it."),
  "host-auth-usage": rule("person", "Reading a subscription's usage on its host is asked by a person, from its page."),
  "host-auth-trial": rule("person", "Authorizing a quota trial lets a paid pickup through; only a person grants it."),
  // Issue #1605: whose plan pays for work. An agent that could change one could spend another account's limit, or a person's money.
  "host-auth-add": rule("person", "A login is added to a machine by a person, who signs it in."),
  "host-auth-edit": rule("person", "What a login is called is a person's to say, so nobody else can make one look like another."),
  "host-auth-default": rule("person", "The default login decides which plan pays for work that chose none; only a person sets it."),
  "host-auth-next": rule("person", "Going on with another login at a limit needs a person who read those plans' terms."),
  "host-auth-credit": rule("person", "It lets work spend the credit that comes with a plan, and only a person knows what else its key could pay."),
  "host-auth-credit-stop": rule("person", "Whether work may spend a plan's included credit is a person's to say."),
  "host-auth-credit-count": rule("person", "A count set too low spends past the credit; a person reads it from the provider's own page."),
  "host-auth-extra": rule("person", "It lets a job cost money beside its plan, on a person's bill."),
  "host-auth-extra-stop": rule("person", "What a login may cost beside its plan is a person's to say."),
  "host-auth-link": rule("person", "A login one machine may go on with on another decides whose plan pays."),
  "host-auth-unlink": rule("person", "Which logins a machine names is a person's to say."),
  "host-auth-remove": rule("person", "Removing a login stops the work that would use it; only a person does it."),
  "login-choose": rule("person", "Which login work runs on decides which plan pays; only a person chooses it."),
  "login-group": rule("person", "Which logins a group holds decides which plans pay for the work that names it; only a person changes it."),
  "plan-credit-use": rule("person", "Whether an automation may spend the credit a plan includes is a person's to say, on its page."),
  // Issue #1264: a host's sign-in to an MCP server. Whoever signs in decides whose account the jobs then act in.
  "host-mcp-login": rule("person", "Signing in to an MCP server gives jobs the use of a person's account; only a person does it."),
  "host-mcp-logout": rule("person", "Signing out of an MCP server stops the jobs that need it; only a person decides it."),
  // Issue #1870: a host's sign-in to an agent that is not pi, for its jobs. Whoever signs in decides whose plan they draw from.
  "host-agent-login": rule("person", "Signing in to an agent gives jobs the use of a person's plan; only a person does it."),
  "host-agent-logout": rule("person", "Signing out of an agent stops the jobs that need it; only a person decides it."),
  // Issue #1293 (PR 4, INT-ENV-REGISTRY): a host's settings and this console's own restart, a person's alone.
  "host-env-set": rule("person", "A host's .env is changed by a person, after a preview of what it widens and restarts."),
  "host-env-unset": rule("person", "A host's .env is changed by a person, after a preview of what it widens and restarts."),
  "host-setting-set": rule("person", "A host's runtime settings are changed by a person."),
  "host-setting-unset": rule("person", "A host's runtime settings are changed by a person."),
  "setting-everywhere": rule("person", "It changes a setting of every machine at once; only a person does that."),
  "console-restart": rule("person", "Restarting the console ends every open page's stream; only a person asks for it."),
  // Issue #1293 (PR 5, INT-HOST-SEAL-KEY): a host's secret values and a project's secret bundle, a person's alone (no tool,
  // no agent token, no fleet chat card, no kept page's ask): each hands a credential to a host or to a project's jobs.
  "host-secret-add": rule("person", "A secret is written into a host's .env by a person, sealed to that host's key."),
  "host-secret-replace": rule("person", "A secret on a host is replaced by a person, after a danger confirm; the old value is not kept."),
  "host-webhook-secret": rule("person", "A receiver's webhook secret is generated by a person, who pastes it into the forge or lets the host set its App's."),
  // Issue #1265 (closes OQ-054): the GitHub App made from the browser, each step a person's at the console, never a tool's.
  "github-app-create": rule("person", "Creating a GitHub App is a person's, at the console: GitHub's own form asks them too."),
  "github-app-callback": rule("person", "GitHub's way back carries a one-time code a person pastes; only a person hands it over."),
  "github-app-write": rule("person", "Writing a GitHub App's key on a host is a person's decision, after its preview."),
  "github-app-installation": rule("person", "Which installation a host's jobs use is a person's to write."),
  "github-app-share": rule("person", "Copying a GitHub App's key to another host is a person's decision, sealed to that host's key."),
  "github-app-end": rule("person", "A person stops the GitHub App setup they started."),
  "project-bundle-set": rule("person", "Binding a secret bundle hands a project's jobs its secrets; only a person does it."),
  "project-bundle-unset": rule("person", "Unbinding a project's secret bundle is a person's decision."),
  "host-upgrade": rule("person", "Upgrading a host changes the code it runs; only a person asks for it, after its preview."),
  "sandbox-prepare": rule("person", "Sandbox preparation is an attended operator action."),
  "sandbox-pin": rule("person", "Workspace retention belongs to the operator."),
  "sandbox-end": rule("person", "A sandbox shell belongs to its operator."),
  "sandbox-host-set": rule("person", "Terminal enrollment grants access on the operator's computer."),
  "device-remove": rule("person", "Which browsers stay signed in is a person's decision."),
  "sessions-end-all": rule("person", "Signing everyone out is a person's decision."),
  // Issue #1736: what a session may do for a person is that person's to say. No token, tool, card or page gives, widens or renews it.
  "agent-grant-set": rule("person", "Only a person says what an agent's session may do with their requests."),
  "agent-grant-stop": rule("person", "A person stops the grant they gave; a session cannot change its own."),
  "zero-touch-group": rule("person", "Private question analysis is requested by an operator."),
  "zero-touch-name": rule("person", "A person supplies the group's name."),
  "zero-touch-instruction": rule("person", "Standing instructions are an operator's reviewed text."),
  "zero-touch-draft": rule("person", "A draft sends kept questions to a model and costs money; only a person asks for one."),
  "zero-touch-draft-stop": rule("person", "A person stops the draft they asked for."),
  "zero-touch-settings": rule("person", "Whether questions are kept, and what groups and drafts from them, is an operator's to say."),
  "zero-touch-undo": rule("person", "Undo changes standing instructions."),
  "zero-touch-settle": rule("person", "Settling accounting is an operator's confirmed write, never a page view's."),
  "board-freeze": rule("person", "Board authority has no model tool."),
  "board-unfreeze": rule("person", "Board authority has no model tool."),
  "board-clear": rule("person", "Board authority has no model tool."),
  "board-revert": rule("person", "Board authority has no model tool."),
  "board-adopt": rule("person", "A person adopts a model's proposed board."),
  "package-canary": rule("person", "Running third-party code a person has not reviewed yet, on a paid job, is a person's decision. Fire now's grant does not reach it."),
  "package-adopt": rule("person", "New third-party code in every job is a person's decision."),
  "package-undo": rule("person", "A person owns what was adopted."),
});

export function actionAgentPolicy(name) {
  if (!Object.hasOwn(ACTION_AGENT_POLICIES, name)) throw new Error(`Action ${name} has no explicit agent policy`);
  return ACTION_AGENT_POLICIES[name];
}
const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const keysChanged = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]));
const SETTINGS_CAPS = new Set(["dailyCap", "weeklyCap", "monthlyCap", "maxTurns", "maxTokens", "dailyTokenCap", "concurrency", "softHoldPct", "maxCostUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"]);
const LIMIT_CAPS = new Set(["day", "week", "month", "concurrent", "dayUsd", "weekUsd", "monthUsd", "hostShare"]);
const FLAGS = new Set(["recover", "steer", "progress", "statusComment"]);
const dollar = (key) => /Usd$/.test(key);
// A whole number or a dollar amount, else null, which proves no decrease: so `"none"` (issue #1456, no turn limit) is never
// one, neither where a change sets it nor where it takes it away, and a person confirms both.
function amount(value, usd) {
  if (!usd) return Number.isSafeInteger(value) && value >= 0 ? value : null;
  try { return parseUsdMicros(value, "agent cap"); } catch { return null; }
}
function decreased(before, after, allowed) {
  if (!object(before) || !object(after)) return false;
  const changed = keysChanged(before, after);
  return changed.length > 0 && changed.every((key) => {
    if (!allowed.has(key) || !Object.hasOwn(before, key) || !Object.hasOwn(after, key)) return false;
    const old = amount(before[key], dollar(key)), next = amount(after[key], dollar(key));
    return old !== null && next !== null && next < old;
  });
}
function onlyRowChanged(before, after, key, index) {
  if (!object(before) || !object(after) || !Number.isSafeInteger(index) || index < 0) return false;
  const a = before[key], b = after[key];
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !object(a[index]) || !object(b[index])) return false;
  return keysChanged(before, after).every((k) => k === key) && a.every((row, i) => i === index || same(row, b[i]));
}
/**
 * Whether the triggers file changes in one entry's `off` alone, to true (issue #1359). The file's `version` may move with it,
 * since the switch is what needs it (`TRIGGER_VALUE_VERSIONS`).
 */
function switchedOffAlone(before, after, index) {
  if (!object(before) || !object(after)) return false;
  const { version: _was, ...from } = before;
  const { version: _is, ...to } = after;
  if (!onlyRowChanged(from, to, "triggers", index)) return false;
  const [a, b] = [from.triggers[index], to.triggers[index]];
  return keysChanged(a, b).every((key) => key === "off") && a.off !== true && b.off === true;
}
/** Whether the triggers file changes in the mode of one entry's merge grant alone, and no class of it merges that did not (issue #1315). */
function backInShadowAlone(before, after, index) {
  if (!object(before) || !object(after)) return false;
  const { version: _was, ...from } = before;
  const { version: _is, ...to } = after;
  if (!onlyRowChanged(from, to, "triggers", index)) return false;
  const [a, b] = [from.triggers[index], to.triggers[index]];
  const [was, is] = [a.run?.mergeGrant, b.run?.mergeGrant];
  if (!object(was) || !object(is) || !same({ ...a, run: { ...a.run, mergeGrant: { ...was, mode: null } } }, { ...b, run: { ...b.run, mergeGrant: { ...is, mode: null } } })) return false;
  return GRANT_MODE_CLASSES.every((cls) => classMode(is, cls) !== "merge" || classMode(was, cls) === "merge");
}
const unattended = (base, reason) => ({ ...base, mode: "unattended", reason });

/** Why a tool and the fleet chat are refused a project change that ends an opt-out of follow-ups (issue #1309). */
export const OPT_OUT_END_REASON = "It turns follow-ups on again where a project opted out of them, which may start paid runs by itself; only a person does that, on the project's own page.";
/** Why a tool and the Assistant are refused a project change after which an agent may put a member's merging back in shadow by itself again (issue #1315). */
export const SHADOW_FREED_REASON = "The project keeps Back to shadow for a person, and this would end that for some of its members; only a person does that, on the project's own page.";
/** Why a tool and the Assistant are refused a change of the members of a project with egress lists (issue #1416). */
export const EGRESS_MOVES_REASON = "The project allows or blocks hosts, so a change of its members changes what their jobs may reach; only a person does that, on the project's own page.";

/** And of one that chose logins (issue #1605). */
export const LOGIN_MOVES_REASON = "The project chose the logins its jobs run on, so a change of its members changes which plan pays for them; only a person does that, on the project's own page.";

/**
 * Whether the projects file changes in one project's council alone, and the worker's own judgement says that it narrows (issue #1242).
 * Both sides as the worker reads them, so that the file being written in its stored spelling is no change.
 */
function councilNarrowed(before, after) {
  try {
    const [from, to] = [before, after].map((doc) => parseProjects(JSON.stringify(doc), "projects.json"));
    const moved = from.flatMap((p, i) => (same(p, to[i]) ? [] : [[p, to[i]]]));
    if (from.length !== to.length || moved.length !== 1) return false;
    const [[a, b]] = moved;
    return same({ ...a, council: null }, { ...b, council: null }) && councilChange(a.council ?? null, b.council ?? null).verdict === "narrows";
  } catch {
    return false;
  }
}

/** Evidence comes from the planner's validated dry-run output, never request claims or context text. */
export function evaluateAgentAction(name, { before, after, plan = null, payload = null } = {}) {
  const base = actionAgentPolicy(name);
  if (name === "setting-set" && decreased(before, after, SETTINGS_CAPS)) return unattended(base, "Every changed cap is explicit in this file and decreases.");
  const index = plan?.index;
  if (name === "limit-edit" && onlyRowChanged(before, after, "limits", index) && decreased(before.limits[index], after.limits[index], LIMIT_CAPS)) return unattended(base, "Only explicit limits decrease; scope, size and reserved minimum are unchanged.");
  if (name === "limit-add" && object(before) && object(after) && Array.isArray(before.limits) && Array.isArray(after.limits) && after.limits.length === before.limits.length + 1 && keysChanged(before, after).every((k) => k === "limits" || k === "version") && before.limits.every((row, i) => same(row, after.limits[i]))) {
    const row = after.limits.at(-1);
    const fields = object(row) ? Object.keys(row).filter((key) => row[key] !== null && row[key] !== undefined) : [];
    if (fields.includes("scope") && fields.some((key) => LIMIT_CAPS.has(key)) && fields.every((key) => key === "scope" || LIMIT_CAPS.has(key)) && fields.filter((key) => key !== "scope").every((key) => amount(row[key], dollar(key)) !== null)) return unattended(base, "The added row only narrows ordinary limits and reserves no size or minimum.");
  }
  if (name === "council-narrow" && !councilNarrowed(before, after)) return { ...base, mode: "confirm", reason: "This is not proved to narrow the council, so a person confirms it." };
  // What else it does is in no file: the planner read it (`quiet`, council-plans.mjs), and one that could not look says so by it.
  if (name === "council-narrow" && plan?.quiet !== true) return { ...base, mode: "confirm", reason: "It narrows the council, and it turns it off, starts its shadow record again or ends a council that waits or votes now, so a person confirms it." };
  // Issue #1581: a test of main that holds merges back lets them go once it is off, which is a person's (`main-let-go`).
  if (name === "trigger-off" && switchedOffAlone(before, after, index) && before.triggers[index].on?.type === "after_merge" && before.triggers[index].run?.main?.hold !== false) return { ...base, mode: "confirm", reason: "Merges wait while main fails, and they go on once this is off, so a person confirms it." };
  if (name === "trigger-off" && !switchedOffAlone(before, after, index)) return { ...base, mode: "confirm", reason: "This is not proved to switch one automation off and nothing else, so a person confirms it." };
  if (name === "merge-grant-shadow" && !backInShadowAlone(before, after, index)) return { ...base, mode: "person", reason: "This is not proved to put one merge grant back in shadow and nothing else, so a person does it on its page." };
  if (name === "trigger-edit" && onlyRowChanged(before, after, "triggers", index)) {
    const a = before.triggers[index], b = after.triggers[index];
    if (object(a.run) && object(b.run) && keysChanged(a, b).every((k) => k === "run")) {
      const changes = keysChanged(a.run, b.run);
      if (changes.length > 0 && changes.every((key) => FLAGS.has(key) && a.run[key] === true && b.run[key] === false)) return unattended(base, "Only existing execution flags are turned off.");
    }
  }
  // Issue #1309: a write of the projects file after which follow-ups are on again for a member whose project had opted out: paid
  // runs nobody asks for one by one, a person's alone, as the switch itself is (`project-follow-ups`).
  // Issue #1416: nor one that moves a repository in or out of a project's egress lists, which changes what its jobs reach.
  if ((name === "project-edit" || name === "project-delete") && plan?.egressMoves === true) return { ...base, mode: "person", reason: EGRESS_MOVES_REASON };
  if ((name === "project-edit" || name === "project-delete") && plan?.loginMoves === true) return { ...base, mode: "person", reason: LOGIN_MOVES_REASON };
  if ((name === "project-edit" || name === "project-delete") && Array.isArray(plan?.optOutEnds) && plan.optOutEnds.length > 0) return { ...base, mode: "person", reason: OPT_OUT_END_REASON };
  if ((name === "project-edit" || name === "project-delete") && Array.isArray(plan?.shadowFreed) && plan.shadowFreed.length > 0) return { ...base, mode: "person", reason: SHADOW_FREED_REASON };
  // Issue #1126: a dated Fire now or Re-run carries a wait instant, and OQ-029 and CONST-TRIGGER-AUTHOR-GATE say no
  // model-callable tool writes one: person-only, whatever else the planned start would be allowed.
  const dated = payload?.plan ?? plan;
  if ((name === "trigger-fire" || name === "rerun") && (dated?.deferredStart !== undefined || dated?.job?.deferredStart !== undefined)) return { ...base, mode: "person", reason: "A dated start's moment comes from a person at the console, never from a tool." };
  // Issue #1358: Only open the issue, and Create task that starts nothing, start no run, so the line says what they do.
  if (name === "task-create" && payload?.ask?.mode === "open") return { ...base, reason: "A new task opens an issue; only a person makes one, on New task." };
  if (name === "task-add" && payload?.ask !== undefined && payload.ask.automation === undefined) return { ...base, reason: "Adding to an issue writes a comment recorded as the person's; only a person does it, on New task." };
  if (name === "task-give" && payload?.ask !== undefined && payload.ask?.automation === undefined) return { ...base, reason: "What a task is given is recorded as the person's; only a person gives it, on its task." };
  if (name === "rerun") {
    const p = payload?.plan ?? plan;
    if (p?.agentAdmitted === true && ["local", "cron"].includes(p.kind)) return unattended(base, "The local or cron run passes fresh process-granted admission.");
    if (p?.kind === "forge") return { ...base, mode: "person", reason: "A forge rerun stays with a person at the console." };
  }
  return base;
}

/** The actions a person's grant can open for a session (issue #1736); no grant opens another. */
export const REQUEST_GRANT_POLICY = Object.freeze(["question-answer", "parked-answer", "todo-report", "todo-tick", "question-withdraw"]);

/**
 * Issue #1736: `requestGrant` is what `agent-requests.mjs` found of a person's grant for this one call: `{ action, by, until }`. It stands in
 * place of the person on the console's own calls alone, for an agent's session and the very action it was judged for. Every mark above
 * stays as it is, so without it the action is a person's as before, and to a tool, a card or a page it always is.
 */
export function authorizeTransition({ actor, action, transition = {}, surface = "api", granted = false, interactive = false, requestGrant = null } = {}) {
  const policy = evaluateAgentAction(typeof action === "string" ? action : action?.name, transition);
  const name = typeof action === "string" ? action : action?.name;
  const denied = (reason = policy.reason) => ({ ok: false, policy, refusal: `${name} is ${policy.mode}: ${reason}` });
  // A person's action, and one the fleet chat may only draft as a card, is never a tool's, an interactive operator's
  // included: the card is confirmed through the console's own preview (surface "api") in the person's session.
  if (surface === "tool" && PERSON_MODES.includes(policy.mode)) return denied();
  if (actor?.role === "operator" && (surface !== "tool" || interactive)) return { ok: true, policy };
  if (actor?.role !== "agent") return denied("This action requires an operator or a delegated agent.");
  if (surface === "api" && requestGrant !== null && requestGrant.action === name && REQUEST_GRANT_POLICY.includes(name)) return { ok: true, policy: { ...policy, mode: "unattended", reason: `${requestGrant.by} lets this session do it, until ${requestGrant.until.slice(0, 10)}.` } };
  if (surface === "tool" && !granted) return denied("Headless writes require PI_DISPATCH_AGENT_WRITES=1, which a person sets for this machine or the pi process is started with.");
  return policy.mode === "unattended" ? { ok: true, policy } : denied();
}

export function evaluateActionPolicy(action, out) {
  return evaluateAgentAction(action.name, { ...out?.policyEvidence, plan: out?.plan, payload: out?.payload });
}
