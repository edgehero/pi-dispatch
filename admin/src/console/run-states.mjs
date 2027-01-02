import { CHAT_REFUSALS } from "@edgehero/pi-dispatch/chat-mode";

/**
 * Issue #1360, the WorkRunLiveCalm card: every state a run can be in before it has ended, in ONE table, each with its title, its
 * one sentence and its one action. `panels/run-live.mjs` draws nothing of a state that is not written here, and
 * `admin/test/console-run-states.test.mjs` fails when the worker learns a word this table does not have: a wait
 * (`DEFER_WHYS`), a bucket of the waiting list, a refusal of the chat (`CHAT_REFUSALS`) or a reason of the catalog (`REASONS`).
 *
 * A state's `act` names the ONE move that takes it on, or is null where nobody has to do anything or nobody can: a page of the
 * console (`PAGE_PATHS`), or an action the page itself offers. The card's rule is one solid button a page: a request to a
 * person holds it, else the cause of a refusal does, and every other state's action is a quiet one.
 *
 * WHAT A STATE SAYS IS THE WORKER'S. A wait's sentence is `wait-words.mjs`'s, a refusal's is the catalog's, a chat's is
 * `CHAT_REFUSALS`'. This table adds the title, the action and the sentences no other list has.
 */

const state = (title, say, act = null) => Object.freeze({ title, say, act });

/** The run's own states. `say` null: the sentence is the wait's, the reason's or the request's own. */
export const LIFE_STATES = Object.freeze({
  "not-an-id": state("That is not a run id", "Nothing was looked up.", "runs"),
  unread: state("Its record could not be read", null),
  untold: state("Whether this run exists is not known", null),
  absent: state("No run with that id", "It is not in this host's history or the fleet's run mirror, and no queue holds it.", "runs"),
  "ended-unread": state("It has ended, and its record is not here", "Its record is not in this host's history or the fleet's run mirror. It may be another host's, with the mirror off.", "runs"),
  unnamed: state("A state this console does not name", null),
  working: state("Working", null),
  quiet: state("No sign of life", null, "fleet"),
  queued: state("In line", "It has not started yet. Its transcript attaches here once it runs, and its record is written when it ends."),
  "queued-again": state("In line again", "An earlier try of this run ended, and the same run waits for its next one. What stands beside is that earlier try's."),
  // Issue #1422. The sentence is by what stopped it, `run-live.mjs`'s.
  "waits-machine": state("Waits for its machine", null, "host"),
  "working-again": state("Working again", "An earlier try of this run ended, and this is the one after it."),
  "again-ended": state("Its last try ended", "An earlier try's record is here, and this last one's is not yet."),
  recovering: state("Recovering", "An infrastructure fault ended this attempt. The same run goes on from its last checkpoint under another id.", "continues"),
  "recovery-queued": state("Recovery in line", "An infrastructure fault ended this attempt. The recovery waits for the host that keeps its checkpoint.", "continues"),
  asks: state("It asks a person", null, "answer"),
  "asks-elsewhere": state("It asks a person, and this page cannot take the answer", "If no reply was taken yet, answer the question: reply on the issue or pull request (on a pull request, start the reply with this repository's pi-dispatch comment phrase). This console cannot take the answer for this run.", "forge"),
  "asks-approval": state("It asked for an approval", null, "answer"),
  "asks-todo": state("It left a person something to do", "If it was not reported yet, an operator reports the To do on this page, on its task, or with `pi-dispatch chat` and this run's id: its steps, the day an ordered thing arrives, done, or that it cannot be done. A reply on the issue or pull request does not.", "answer"),
  // What it asked was settled, and the job that takes it has not come yet, or has: `CHAT_REFUSALS` says which.
  "being-answered": state("Being answered", CHAT_REFUSALS.answering, "continues"),
  answered: state("Answered", CHAT_REFUSALS.answered, "continues"),
  "asks-unknown": state("Whether it still waits is not known", CHAT_REFUSALS.parkedUnknown),
  "asks-too-many": state("Whether an answer is on its way is not known", CHAT_REFUSALS.parkedTooMany, "forge"),
  "queue-unread": state("The queue could not be read", "Whether this run still works or waits is not known. The page tries again by itself."),
  refused: state("Refused before it started", null, "cause"),
  cancelled: state("Cancelled before it started", null),
  // Issue #1567: a run whose sandbox waits for the answer. The sentence is `pause-part.mjs`'s line, in the state's own title; the
  // request under it is what moves it on, and where that is not drawn its task holds it.
  paused: state("Paused", null, "answer"),
  "paused-turn": state("Gave its turn", null, "answer"),
  "paused-line": state("In line", null, "answer"),
  "paused-lock": state("Holds a lock", null, "answer"),
  "paused-asleep": state("Asleep", null, "answer"),
  "paused-sent": state("Answered", null),
  "paused-ending": state("Closing", null),
  waking: state("Working", null),
});

/** The state of a run whose sandbox waits, by how its wait stands (`pauseStandsAs`). */
export const PAUSE_STATE_OF = Object.freeze({ paused: "paused", turn: "paused-turn", line: "paused-line", lock: "paused-lock", asleep: "paused-asleep", sent: "paused-sent", ending: "paused-ending", waking: "waking" });

/** Which state each of the chat's refusals is drawn as: a new sentence there needs its state here. */
export const CHAT_STATE_OF = Object.freeze({ queued: "queued", recoveryQueued: "recovery-queued", answered: "answered", answering: "being-answered", parkedUnknown: "asks-unknown", parkedTooMany: "asks-too-many", endedNoRecord: "ended-unread", unknown: "absent" });

const wait = (title, ...act) => Object.freeze({ title, act: Object.freeze(act) });

/**
 * Why a run that waits in line waits: every key of the worker's `DEFER_WHYS`. `act` is what moves it on, the first of the row's
 * own that applies: an action (`start-now`, `cooldown-clear`, `host-upgrade`: `waitActionsOf`) or the page of a lever
 * (`WAIT_REASONS`); empty where it starts by itself and no page changes that.
 */
export const WAIT_STATES = Object.freeze({
  "local-event-debounce": wait("Collecting events"),
  "workspace-unseeded": wait("Its machine is still starting", "host"),
  "workspace-orphan": wait("An old container still holds its folder", "host"),
  canary: wait("Behind the model canary"),
  "pause-window": wait("In a pause window", "settings-defaults"),
  fault: wait("Waits for a fault", "fault"),
  "dispatcher-paused": wait("Its dispatcher is paused", "dispatchers"),
  "size-never-fits": wait("Too big for its machine", "host"),
  "host-slot": wait("Every slot is busy", "host"),
  "scope-folder": wait("Another run works in its folder", "settings-defaults"),
  "schedule-busy": wait("Its schedule's last run is still going", "trigger-edit"),
  "scope-repo": wait("Its repository is at its limit", "settings-defaults"),
  "scope-project": wait("Its project is at its limit", "settings-defaults"),
  endpoint: wait("Its model endpoint is busy", "connections"),
  "private-endpoint": wait("Its private endpoint is busy", "connections"),
  "subscription-quota": wait("Its subscription is used up", "connections-subscriptions"),
  "login-choice": wait("Waiting until its login is known", "connections-subscriptions"),
  "login-signed-out": wait("Its login is signed out", "connections-subscriptions"),
  "subscription-owner": wait("Waiting for the host of its subscription", "connections-subscriptions"),
  "subscription-auth": wait("Its subscription's sign-in is being renewed", "connections-subscriptions"),
  "subscription-reserve": wait("Its subscription is at its reserve", "connections-subscriptions"),
  "subscription-usage": wait("Its subscription's usage is asked again", "connections-subscriptions"),
  "agent-limit": wait("Its agent's plan is full", "models-all"),
  "agent-busy": wait("Another job works with its agent"),
  "agent-trial": wait("Its agent is being tried out", "models-all"),
  "model-cooldown": wait("Its model is cooling down", "cooldown-clear", "models-all"),
  "model-window": wait("Its model's dollar window is full", "settings-defaults"),
  "model-selection": wait("Choosing a model"),
  "host-budget": wait("Its machine has no room for it", "host"),
  "bundle-profile": wait("Waiting for a host that serves its secrets", "secrets"),
  "mcp-sign-in-host": wait("Waiting for the host signed in to its MCP server", "connections-mcp"),
  "model-relay": wait("Waiting for its machine's model relay", "host"),
  "private-endpoint-host": wait("Waiting for a host with its private endpoint", "connections"),
  chained: wait("Behind the run it follows", "run"),
  "lock-busy": wait("Waiting for a lock", "locks"),
  "item-busy": wait("Behind another job of its issue"),
  "recovery-wait": wait("Its first run is not over yet", "run"),
  "recovery-retry": wait("Asking again whether its first run is over", "run"),
  "wait-after": wait("Held until a time", "trigger-edit"),
  "wait-hold": wait("Held by its wait check", "start-now", "trigger-edit"),
  "wait-throttled": wait("Waiting for its wait check to run", "start-now"),
  "wait-supersede": wait("Behind another delivery", "run"),
  "wait-aborted": wait("Its wait check was stopped, and is asked again"),
  "wait-unclear": wait("Its wait check cannot be read", "start-now", "trigger-edit"),
  "deferred-start": wait("Held for its date", "start-now"),
  "deferred-start-reread": wait("Its date came, and its issue is being read"),
  "podman-restart": wait("Waiting for Podman to restart", "host"),
  "netns-keeper": wait("Waiting for its machine's network keeper", "host"),
  "given-host": wait("Waiting for the machine that keeps its file", "host"),
  "newer-release": wait("Waiting for its machine's upgrade", "host-upgrade", "host"),
  retry: wait("Waiting to try again"),
});

/** The waiting list's own buckets, for a job whose wait has no recorded reason (`readWaiting`). */
export const BUCKET_STATES = Object.freeze({
  slot: wait("Waiting for a free slot", "fleet"),
  paused: wait("Its queue is paused", "fleet"),
  due: wait("Due, and not taken yet", "fleet"),
  unknown: wait("Waiting, for a reason this console does not know"),
  "slot-or-pause": wait("Waiting, and whether its queue is paused is not known", "fleet"),
  none: wait("Waiting, with no reason recorded"),
  "gone-host": wait("In line for a machine that is gone", "host"),
});

const family = (id, title, match, act = null) => Object.freeze({ id, title, match, act: act === null ? null : Object.freeze(act) });
const to = (label, page, anchor = null) => ({ label, page, anchor });

/**
 * Every reason of the catalog, by what it is about: the page that puts the cause right. The first family that matches a token
 * is its own, so one that is named whole stands before the family its first word would give it, and every token is in one.
 * `act` is null where no page of the console changes it: what to do is then the catalog's own next step.
 */
export const REASON_FAMILIES = Object.freeze([
  family("person", "A person stopped it", /^(operator-cancel|agent-cancel)$/),
  family("waits", "It waits for a person", /^(awaiting-input|awaiting-approval)$/),
  family("request", "What it asked, and its answer", /^(approval-|answer-draft-|not-parked|protected-change-|question-(?!group-))/),
  family("address", "A blocklist", /^agent-address-blocked$/, to("Open Network", "network")),
  family("proxy", "Its machine's network proxy", /^egress-/, to("Open Fleet", "fleet")),
  family("machine", "Its machine", /^(backend-|venue-|podman-|netns-|openshell-|host-requirement-|job-user-|sessions-dir-unset|recover-store-unset|container-|worker-|oom-killed|runner-policy)/, to("Open Fleet", "fleet")),
  family("settings", "The deployment's settings", /^(config-refused|settings-overlay-invalid)$/, to("Open the settings", "settings-defaults")),
  family("image", "The job image", /^job-image-/, to("Open Updates", "updates")),
  family("mcp", "An MCP server it uses, or the sign-in to one", /^mcp-/, to("Open the MCP servers", "connections-mcp")),
  family("subscription", "A subscription's sign-in", /^(auth-|subscription-|login-pin-|login-sign-in-|plan-credit-)/, to("Open the subscriptions", "connections-subscriptions")),
  family("provider", "The AI provider or its key", /^(provider-|credential-expired$)/, to("Open the provider keys", "connections", "p-wcc-keyall")),
  family("endpoint", "A private endpoint", /^private-endpoint-/, to("Open the private endpoints", "connections", "p-wcc-private")),
  family("secrets", "Its secrets", /^secret-/, to("Open Secrets", "secrets")),
  family("cost", "A limit in dollars, tokens or runs", /^(cost-cap|over-budget$|soft-hold$|daily-token-cap$|dollar-cap$|allocation-cap$|envelope-mismatch$|scope-cap$|project-cap$)/, to("Open the limits", "settings-defaults", "p-wdfc-xlim")),
  family("size", "The size it asks for", /^job-size-/, to("Open the limits", "settings-defaults", "p-wdfc-xlim")),
  family("time", "A limit in time", /^(idle|stalled|max-minutes)$/, to("Open the settings", "settings-defaults")),
  family("model", "The model", /^(model-|thinking-level|agent-(not-allowed|venue-unsupported|trial-failed|signed-out|model-unknown)$)/, to("Open Models", "models")),
  family("tools", "What its automation asks of its agent", /^(agent-guarantee-|agent-(tool-refused|did-nothing|stopped|tools-lost)$|await-input-|report-progress-shadowed$|note-propose-shadowed$|exclude-tool-not-loaded$|steer-)/, to("Open the automation", "trigger-edit")),
  family("main", "The test of the default branch", /^main-/, to("Open the project", "project")),
  family("date", "The date it was held for", /^deferred-start-/),
  family("automation-gone", "Its automation, which was deleted", /^automation-gone$/),
  family("automation", "Its automation", /^(trigger-skew|automation-off|health-target-met|once-|wait-|lock-|skills-dir-|merge-policy-|package-canary-|local-event-|login-automation-|login-not-allowed$|login-group-unknown$)/, to("Open the automation", "trigger-edit")),
  family("task", "Its task moved on", /^(item-closed|task-|follow-up-|duplicate-request|folder-task-moved-on$)/, to("Open the task", "task")),
  family("folder", "The folder or the repository", /^(folder-|local-|pi-|repository-altered|unprotected-branch|branch-protection|sha-gone|resident-folder)/),
  family("project", "Its project", /^(council-|roadmap-|portfolio-|merge-review-|login-project-)/, to("Open the project", "project")),
  family("watch", "A watch rule", /^watch-/, to("Open Watch", "watch")),
  family("dispatcher", "A dispatcher or one of its workflows", /^(dispatcher-|workflow-|decide-)/, to("Open the dispatchers", "dispatchers")),
  family("zero-touch", "How questions are grouped, and the fixes pi drafts", /^(question-group-|fix-draft-)/, to("Open Zero touch", "zero-touch")),
  family("recovery", "Its recovery", /^recovery-/),
]);

/** The family of a reason, or null for one no family holds: a newer worker's, which the page shows as itself. */
export const familyOf = (token) => (typeof token === "string" ? REASON_FAMILIES.find((f) => f.match.test(token)) ?? null : null);
