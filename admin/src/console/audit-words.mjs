/**
 * What a row of this console's audit log says, as a sentence without its subject (issue #1722, the WorkAuditLogCalm card): "restarted the
 * worker on mini1". The row's own words, its kind, its target and its reason stand in the table behind the page, unchanged.
 *
 * A phrase names what was done and never what came of it: `%` is the row's target where that is a name a person knows, a machine or an
 * automation, and the words after `|` are for a row without one. A target that is a file's path is never said. The log holds no title, so an
 * item is named by its project and a run by its own page.
 */
import { html } from "./html.mjs";
import { hrefOf } from "./addresses.mjs";

const table = (text) => Object.freeze(Object.fromEntries(text.trim().split("\n").map((l) => { const at = l.indexOf(":"); return [l.slice(0, at).trim(), l.slice(at + 1).trim()]; })));

/** Each kind of write in the past tense. A test holds it to the console's own closed list (`FAULT_CHANGE_KINDS`). */
export const AUDIT_KIND_DID = table(`
allocation-revert: went back to an earlier split of the budget
answer-draft-drop: dropped a drafted answer
answer-rule-set: changed who may answer for a person
answer-withdraw: took an answer back
agent-grant-set: let % handle requests|let a session handle requests
agent-grant-stop: stopped % from handling requests|stopped a session from handling requests
approval-end: ended an approval
artifact-pin: pinned a page to Home
artifact-unpin: took a page off Home
board-adopt: adopted a change of the split
board-clear: cleared the split of the budget
board-freeze: froze the split of the budget
board-revert: put the split of the budget back
board-unfreeze: let the split of the budget move again
cancel-active: stopped %|stopped a run
cancel-held: cancelled a held job
cancel-queued: cancelled a job in line
change-applied: applied a change that was approved
change-approve: approved a change to a protected file
change-take-back: took an approved change back
change-taken-back: put a protected file back
console-restart: restarted the console
cooldown-clear: let a model be tried again
council-decide-off: stopped a council from deciding
council-decide-on: let a council decide
council-mandate: changed what a council may decide
council-narrow: narrowed what a council may decide
council-notes: changed a council's notes
council-settings: changed a council's settings
council-take-over: took a question over from a council
council-undo: put back what a council settled
decision-answer: decided for %|decided for a project
decision-undo: took back a decision for %|took back a decision
device-remove: signed a remembered browser out
dispatcher-pause: paused %|paused a learning automation
dispatcher-proposal-dismiss: put off a proposal of %|put off a proposal
dispatcher-resume: resumed %|resumed a learning automation
dispatcher-set: changed a learning automation
dispatcher-start-mark: marked a start of %|marked a start
dispatcher-start-off: put %'s start back in shadow|put a start back in shadow
dispatcher-start-on: let % start work|let a learning automation start work
dispatcher-starts-resume: let learning automations start work again
dispatcher-starts-stop: stopped every start by a learning automation
dollar-counter-restore: put back what was spent
egress-allow: let jobs reach another address
egress-answer: answered whether jobs may reach an address
egress-block: kept jobs from an address
egress-remove: took an address off a list
egress-start: started the network proxy on %|started the network proxy
envelope-rebase: set the limits around the split to use
envelope-set: changed the limits around the split
failed-remove: removed a failed job
failed-remove-all: removed a failed job, one of several
failed-retry: tried a failed job again
failed-retry-all: tried a failed job again, one of several
fault-go-on: let jobs go on after a problem
fault-try: tried again after a problem
finish-set: chose what happens when a task is done
fleet-chat-declare: switched the Assistant on
fleet-pause: paused everything
fleet-resume: resumed everything
fleet-resume-deployment: resumed every job of this deployment
fleet-upgrade-back: put % back to the release it had|put a machine back to the release it had
fleet-upgrade-end: ended the upgrade of the fleet
fleet-upgrade-go-on: let the upgrade of the fleet go on
fleet-upgrade-rerun: ran a run again after the upgrade
fleet-upgrade-start: started an upgrade of the fleet
fleet-upgrade-stop: stopped the upgrade of the fleet
folder-task-again: started a folder's task again
folder-task-apply: applied what pi made to a folder
folder-task-create: created a task in a folder
folder-task-drop: dropped what pi made for a folder
folder-task-put-back: put a folder back as it was
follow-up-resume: let the follow-ups of a task go on
follow-up-stop: stopped the follow-ups of a task
github-app-callback: finished a GitHub App on %|finished a GitHub App
github-app-create: started a GitHub App on %|started a GitHub App
github-app-end: ended a GitHub App on %|ended a GitHub App
github-app-installation: wrote where a GitHub App is installed on %|wrote where a GitHub App is installed
github-app-share: copied a GitHub App's key to %|copied a GitHub App's key
github-app-write: wrote a GitHub App on %|wrote a GitHub App
goal-change: changed a goal
goal-end: ended a goal
goal-help: changed whether two goals are linked
goal-make: made a goal
goal-place: moved a task on the roadmap
goal-reached: said whether a goal is completed
goal-task: changed which goal a task is for
goal-unmake: took a goal out
goals-keep: kept changes that pi proposed to the goals
goals-leave: put off what pi proposed for the goals
goals-may: changed what pi may do alone with goals
goals-organise: asked pi to look at the goals
goals-organise-stop: stopped pi's look at the goals
goals-undo: took changes to the goals back
health-set: changed a health target
held-cancel-all: cancelled a held job, one of several
held-change: changed when a held job starts
host-agent-login: started a sign-in to an agent on %|started a sign-in to an agent
host-agent-logout: signed out of an agent on %|signed out of an agent
host-auth-add: added a login on %|added a login
host-auth-credit: set the credit of a login on %|set the credit of a login
host-auth-credit-count: set what was spent of a login's credit on %|set what was spent of a login's credit
host-auth-credit-stop: stopped using a login's credit on %|stopped using a login's credit
host-auth-default: chose the login that % uses|chose the login to use
host-auth-edit: changed how a login on % is shown|changed how a login is shown
host-auth-extra: let a login on % pay beside its plan|let a login pay beside its plan
host-auth-extra-stop: stopped a login on % from paying beside its plan|stopped a login from paying beside its plan
host-auth-link: gave % a login|gave a machine a login
host-auth-login: started a sign-in on %|started a sign-in
host-auth-logout: signed a login out on %|signed a login out
host-auth-next: changed which login comes next on %|changed which login comes next
host-auth-remove: removed a login on %|removed a login
host-auth-trial: let one job try a full login on %|let one job try a full login
host-auth-unlink: took a login away from %|took a login away
host-auth-usage: asked what is left of a login on %|asked what is left of a login
host-backup: backed up %|backed up a machine
host-bundle-try: tried a set of secrets on %|tried a set of secrets
host-canary: tried a model on old runs on %|tried a model on old runs
host-disk-clean: freed space on %|freed space on a machine
host-doctor: ran the doctor on %|ran the doctor
host-endpoint-set: changed an endpoint on %|changed an endpoint
host-env-set: changed a setting on %|changed a setting of a machine
host-env-unset: unset a setting on %|unset a setting of a machine
host-forge-connect: connected a forge on %|connected a forge
host-global-read: read the files every job on % gets|read the files every job gets
host-global-write: changed the files every job on % gets|changed the files every job gets
host-image-adopt: chose which images on % may go|chose which images may go
host-image-list: looked at the images on %|looked at the images of a machine
host-image-pull: pulled an image on %|pulled an image
host-import-pi: copied a pi setup to jobs on %|copied a pi setup to jobs
host-jobs-move: gave the waiting jobs of % to other machines|gave a machine's waiting jobs to others
host-join-drop: took a machine's password away
host-join-line: made a line for a new machine
host-key-send: sent a key to %|sent a key to a machine
host-leftover-remove: removed a leftover on %|removed a leftover
host-log-read: read the log of %|read the log of a machine
host-mcp-login: signed in to an MCP server on %|signed in to an MCP server
host-mcp-logout: signed out of an MCP server on %|signed out of an MCP server
host-metrics-timer: switched the numbers of % on or off|switched a machine's numbers on or off
host-name: gave % its name|gave a machine its name
host-own-password: gave % a password of its own|gave a machine a password of its own
host-pi-update: updated pi on %|updated pi on a machine
host-proxy-reload: loaded the network rules on % again|loaded the network rules again
host-proxy-rules: wrote the network rules on %|wrote the network rules
host-rename: renamed %|renamed a machine
host-restart: restarted the worker on %|restarted a worker
host-restore: put a backup back on %|put a backup back
host-retire: retired %|retired a machine
host-retire-gone: took out %, which is gone|took out a machine that is gone
host-secret-add: added a secret on %|added a secret
host-secret-replace: replaced a secret on %|replaced a secret
host-setting-set: changed a setting on %|changed a setting of a machine
host-setting-unset: unset a setting on %|unset a setting of a machine
host-settings-read: read the settings of %|read the settings of a machine
host-updates-look: looked for updates on %|looked for updates
host-upgrade: upgraded %|upgraded a machine
host-agent-try: tried another agent on %|tried another agent
host-venue-check: checked where jobs run on %|checked where jobs run
host-webhook-secret: made a webhook secret on %|made a webhook secret
integration-add: added an integration
integration-remove: removed an integration
knowledge-adopt: adopted a note
knowledge-dismiss: dismissed a note
knowledge-reconfirm: changed an answer pi may use again
learned-later: put off what pi learned
limit-add: added a limit
limit-delete: deleted a limit
limit-edit: changed a limit
list-add: made a list
list-delete: deleted a list
list-edit: changed a list
list-move: moved a list
list-pin: pinned a list
list-unpin: unpinned a list
login-choose: chose the login of an automation
login-group: changed a group of logins
main-let-go: let merges go on though main is red
main-set: changed when main is tested
main-test: tested main
mcp-server-add: added an MCP server
merge-floor-add: left a path to a person, in every project
merge-gate-resume: resumed merging
merge-gate-stop: stopped all merging
merge-grant-on: let pi merge by itself
merge-grant-person: left changes in a folder to a person
merge-grant-shadow: stopped pi from merging by itself
model-checks-save: changed what the doctor asks about models
model-pool-check: checked a pool of models
model-pool-edit: changed a pool of models
model-agent-edit: chose what runs a model
model-role-edit: changed the models of a role
notify-off: switched off what is told %|switched off a message
notify-on: switched on what is told %|switched on a message
package-adopt: adopted %|adopted an update
package-canary: tried % in one job|tried an update in one job
package-undo: went back on %|went back on an update
parked-answer: answered a question of %|answered a question
part-mark: marked a part as working or not
parts-draft: let pi propose the parts of a project
parts-draft-stop: stopped pi's proposal of parts
pause-window-add: added quiet hours
pause-window-delete: deleted quiet hours
pause-window-edit: changed quiet hours
pause-windows-set: replaced the quiet hours
plan-close: closed a plan
plan-create: made a plan
plan-credit-use: changed whether an automation uses a plan's credit
plan-draft: let pi draft a goal's tasks
plan-draft-stop: stopped a draft of a goal's tasks
steps-draft: asked pi for the steps of a To do
steps-draft-stop: stopped pi writing the steps of a To do
plan-remove: removed a plan
plan-save: saved a plan
plan-task-again: opened a task of a plan again
portfolio-manager-setup: set up the manager of the budget
priorities-set: set the split of the budget
project-add: added a project
project-any-site: let a project reach any site, or held it to its lists
project-bundle-set: gave a project its secrets
project-bundle-unset: took a project's secrets away
project-delete: deleted a project
project-edit: changed a project
project-view-adopt: adopted a view of a project
project-view-default: chose which view of a project opens
project-view-delete: deleted a view of a project
project-view-dismiss: dismissed a view of a project
project-view-propose: proposed a view of a project
project-view-repository: changed where a project's views come from
project-view-set: saved a view of a project
question-answer: answered a question
question-free: freed the place of a question
question-keep: kept the place of a question longer
question-withdraw: withdrew a question
request-pass: said who takes a request of %|said who takes a request
queue-pause: paused the line %|paused a line
queue-resume: resumed the line %|resumed a line
receiver-restart: restarted the receiver
resident-add: added an always-on automation
resident-delete: deleted an always-on automation
resident-edit: changed an always-on automation
resident-log-read: read the log of %|read the log of an always-on automation
resident-message: sent % a message|sent a message
resident-message-withdraw: took back a message to %|took back a message
resident-new-limit: gave % a new limit for today|gave an always-on automation a new limit for today
resident-pause: paused %|paused an always-on automation
resident-restart: restarted %|restarted an always-on automation
resident-resume: resumed %|resumed an always-on automation
roadmap-add: put a task on the roadmap of %|put a task on a roadmap
roadmap-apply: applied a change to the roadmap of %|applied a change to a roadmap
roadmap-dismiss: dismissed a change to the roadmap of %|dismissed a change to a roadmap
roadmap-drive-off: stopped starting tasks of % by itself|stopped starting a project's tasks by itself
roadmap-drive-on: let pi start tasks of % by itself|let pi start a project's tasks by itself
roadmap-drive-resume: let pi start tasks by itself again, in every project
roadmap-drive-stop: stopped pi from starting tasks by itself, in every project
roadmap-make: made a task on the roadmap of %|made a task on a roadmap
roadmap-move: moved a task on the roadmap of %|moved a task on a roadmap
roadmap-pin: pinned a task on the roadmap of %|pinned a task on a roadmap
roadmap-settings: changed the settings of a roadmap
roadmap-unpin: unpinned a task on the roadmap of %|unpinned a task on a roadmap
roadmap-update-now: looked for changes to the roadmap of %|looked for changes to a roadmap
roadmap-view: changed how a roadmap is shown
run-enqueue: started a run in a folder
run-fork: forked %|forked a run
run-rerun: ran %|ran a run again
sandbox-end: ended a sandbox
sandbox-host-set: changed the sandboxes of a machine
sandbox-pin: changed whether a sandbox is pinned
sandbox-prepare: made a sandbox
secret-bundle-add: said how a set of secrets is read
secret-bundle-remove: removed how a set of secrets is read
secret-profile-add: said how a secret is read
secret-profile-remove: removed how a secret is read
sessions-end-all: signed everyone out
setting-everywhere: changed a setting on every machine
setting-set: changed a setting for every job
setting-unset: unset a setting for every job
settled-drop: put back what was settled on %|put back what was settled
settled-rule-change: changed a rule of %|changed a rule of a project
settled-project-drop: put back what was settled for %|put back what was settled for a project
setup-console-install: set up the console
setup-console-start: started the console
setup-doctor: ran the doctor
setup-egress-start: started the network proxy
setup-provider-key: added a model key
setup-provider-key-replace: replaced a model key
setup-ready-again: tried again to get this machine ready
setup-receiver-install: set up the receiver
setup-receiver-restart: restarted the receiver
setup-receiver-start: started the receiver
setup-receiver-stop: stopped the receiver
setup-receiver-uninstall: uninstalled the receiver
setup-talk-apply: set pi-dispatch up
setup-talk-github: made the GitHub App of the setup
setup-talk-say: answered a question of the setup
setup-talk-undo: took back what the setup made
setup-viewer-add: invited % to look along|invited someone to look along
setup-viewer-revoke: let % no longer in|let someone no longer in
setup-viewer-withdraw: took back the invitation of %|took back an invitation
setup-worker-install: set up the worker
setup-worker-restart: restarted the worker
setup-worker-start: started the worker
setup-worker-stop: stopped the worker
setup-worker-uninstall: uninstalled the worker
split-remove: removed the split of the budget
standing-answer-add: adopted an answer pi may use again
start-elsewhere: started % again on another machine|started a run again on another machine
start-other-model: started % on another model|started a waiting task on another model
start-now: started a job now
starter-apply: applied a starter
starter-rollback: put a starter back to an earlier copy
starter-undo: took a starter out
starter-upgrade: upgraded a starter
steer: sent a message to %|sent a message to a run
steer-withdraw: took back a message to %|took back a message to a run
subscription-login-cancel: stopped signing in to a subscription
task-add: added words to a task that is there
task-create: created a task
task-draft: let pi draft a task
task-draft-stop: stopped a draft
task-end: ended a task
task-picture: added a picture to a new task
task-start: started a task
task-tell: changed who hears when a task is done
todo-hold: put a To do off
todo-photo: added a photo to a To do
todo-release: let a To do ask again
todo-report: said how a To do went
todo-site: let pi read a site in place of a To do
todo-tick: ticked a To do
trigger-add: added an automation
trigger-arm: put a one-time automation back in line
trigger-delete: deleted an automation
trigger-edit: saved an automation
trigger-fire: ran an automation now
trigger-fire-elsewhere: ran an automation now on another machine
trigger-name: named an automation
trigger-off: switched an automation off
trigger-on: switched an automation on
trigger-put-back: put an automation back to before its last change
trigger-run-set: changed what an automation's jobs get
triggers-copy: copied the automations to %|copied the automations to a machine
triggers-put-back: put the automations of % back|put a machine's automations back
valkey-listen: changed whether other machines reach the store
watch-rule-set: changed a watch rule
watch-set: changed what is watched
watch-source-set: changed where a watch looks
week-photo: added a photo to a week
workflow-cancel: cancelled a workflow
workflow-pause: paused a workflow
workflow-resume: resumed a workflow
zero-touch-draft: let pi draft a fix for questions
zero-touch-draft-stop: stopped a draft of a fix
zero-touch-group: let pi group a question
zero-touch-instruction: added a sentence for pi
zero-touch-name: named a group of questions
zero-touch-settings: changed how pi groups questions
zero-touch-settle: settled questions that were not counted
zero-touch-undo: took a sentence for pi back
`);

/** Each act of the log that is no write. */
export const AUDIT_ACT_DID = Object.freeze({
  login: "signed in",
  "login-failed": "could not sign in",
  "login-code": "signed in with a link",
  "login-device": "came back in a remembered browser",
  "login-approval": "signed in with an approval",
  logout: "signed out",
  "token-added": "made a token for %|made a token",
  "token-revoked": "ended the token of %|ended a token",
  "token-rotated": "renewed the token of %|renewed a token",
  "sessions-ended": "signed everyone out",
  "serve-started": "started",
  "device-remembered": "let a browser stay signed in",
  "device-ended": "ended a remembered browser",
});

/** The same act is written when a link is made, on the machine: then its target is whom the link is for. */
const LINK_MADE = "made a sign-in link for %|made a sign-in link";
/** What a cancelled preview is written with, under the kind of the change it was about (`actions.mjs` `cancelAction`): nothing was changed. */
export const PREVIEW_TARGET = "private-preview";
const PREVIEW_CANCELLED = "cancelled a preview";

const RUN_TARGET_RE = /^[A-Za-z0-9._:-]{8,200}$/;
const NAME_TARGET_RE = /^[A-Za-z0-9][A-Za-z0-9@._ -]{0,63}$/;
/** The messages of the deployment (issue #1717), by the word their switch is kept under. */
const TOLD = Object.freeze({ needs: "when something needs you", failure: "when a job fails", machine: "when a machine with work goes away", late: "when a task takes much longer than usual", done: "when a task somebody asked about is done" });
const RUN_KINDS = new Set(["cancel-active", "run-fork", "run-rerun", "start-elsewhere", "steer", "steer-withdraw", "parked-answer"]);

/** The base form of each verb the tables start with, for a row that was refused or failed: "tried to restart the worker, and was refused". */
const BASE = Object.freeze(Object.fromEntries(`added add|adopted adopt|answered answer|applied apply|approved approve|asked ask|backed back|came come|cancelled cancel|changed change|checked check|chose choose|cleared clear|closed close|connected connect|copied copy|created create|decided decide|deleted delete|dismissed dismiss|dropped drop|ended end|finished finish|forked fork|freed free|froze freeze|gave give|invited invite|kept keep|left leave|let let|linked link|loaded load|looked look|made make|marked mark|moved move|named name|narrowed narrow|opened open|paused pause|pinned pin|proposed propose|pulled pull|put put|ran run|read read|removed remove|renamed rename|renewed renew|replaced replace|restarted restart|resumed resume|retired retire|said say|saved save|sent send|set set|settled settle|signed sign|started start|stopped stop|switched switch|tested test|ticked tick|took take|tried try|uninstalled uninstall|unpinned unpin|unset unset|updated update|upgraded upgrade|went go|withdrew withdraw|wrote write`.split("|").map((p) => p.split(" "))));
/** A phrase of the tables as something tried: null where its first word has no base form, as "could not sign in" has none. */
export function auditTried(phrase) {
  return phrase.split("|").every((p) => Object.hasOwn(BASE, p.split(" ")[0])) ? phrase.split("|").map((p) => { const [first, ...rest] = p.split(" "); return [BASE[first], ...rest].join(" "); }).join("|") : null;
}

/** What `%` says for a row's target: a run by a link to its page, a project's or a machine's name, or null for what no person knows it by. */
export function auditTargetWords(kind, target) {
  if (typeof target !== "string" || target === "") return null;
  if (RUN_KINDS.has(kind)) return RUN_TARGET_RE.test(target) ? html`<a class="link" href="${hrefOf("run", { id: target })}">a run</a>${kind === "run-rerun" ? " again" : null}` : null;
  if (kind === "notify-off" || kind === "notify-on") return Object.hasOwn(TOLD, target) ? TOLD[target] : null;
  const item = /^(?:github|gitlab|forgejo|azure):(?:[^#!]*\/)?([^/#!]+)([#!])\d+$/.exec(target);
  if (item) return `${item[2] === "!" ? "a change" : "an issue"} of ${item[1]}`;
  const prefixed = /^(?:roadmap|roadmap-list|project-view):([A-Za-z0-9._-]{1,64})$/.exec(target);
  if (prefixed) return prefixed[1];
  const message = /^([a-z][a-z0-9-]{0,22}[a-z0-9]):[0-9a-f]{32}$/.exec(target);
  if (message) return message[1];
  return NAME_TARGET_RE.test(target) && !/\.json$/.test(target) ? target : null;
}

/** A phrase of the tables with its target in it. */
export function auditPhrase(phrase, target) {
  const bar = phrase.indexOf("|");
  const [withIt, without] = bar === -1 ? [phrase, phrase] : [phrase.slice(0, bar), phrase.slice(bar + 1)];
  const at = withIt.indexOf("%");
  if (at === -1 || target === null) return without;
  return html`${withIt.slice(0, at)}${target}${withIt.slice(at + 1)}`;
}

/** Who did it, as a person would say it: the console writes its own start down as `shell`, and a failed sign-in has no name yet. */
export const auditWho = (e) => (e.action === "serve-started" ? "The console" : e.action === "login-failed" ? "Someone" : typeof e.actor?.name !== "string" || e.actor.role === "none" ? "Someone who was not signed in" : e.actor.name);
/** `did` with what is not known of its end. */
export const auditDoubt = (did, outcome) => (outcome === "unknown" ? html`${did}. Whether it took is not known` : outcome === "elsewhere" ? html`asked for this: ${did}. How it ended is not on this page` : did);

/**
 * What a row of the console's own log says its actor did: `{ words, bad }`, `bad` for a refusal and a failure. A kind or an act this release
 * does not know is said as the word it has. `outcome` is the view's own word for a write nothing came after ("unknown"), or "elsewhere" for one
 * whose end is a line this page does not hold.
 */
export function auditDidWords(entry, outcome = null) {
  const kind = typeof entry.kind === "string" ? entry.kind : null;
  // A refused call of a tool is written with the word "tool" for its target, which is no machine and no automation.
  const target = entry.outcome === "refused" && entry.target === "tool" ? null : auditTargetWords(kind, entry.target);
  const write = entry.action === "write" || entry.action === "write-applied";
  const preview = write && entry.target === PREVIEW_TARGET, link = entry.action === "login-code" && target !== null;
  const known = preview ? PREVIEW_CANCELLED : link ? LINK_MADE : write ? (kind !== null && Object.hasOwn(AUDIT_KIND_DID, kind) ? AUDIT_KIND_DID[kind] : null) : Object.hasOwn(AUDIT_ACT_DID, entry.action ?? "") ? AUDIT_ACT_DID[entry.action] : null;
  const refused = entry.outcome === "refused", failed = entry.outcome === "failed";
  const bad = refused || failed || entry.action === "refused" || entry.action === "login-failed";
  if (entry.action === "refused") return { words: "asked for something and was refused", bad };
  const doubted = !refused && !failed && ["unknown", "elsewhere"].includes(outcome);
  if (known === null) return { words: write ? auditDoubt(`changed something${kind === null ? "" : `: ${kind.replaceAll("-", " ")}`}${refused ? ", and was refused" : failed ? ", and it failed" : ""}`, doubted ? outcome : null) : `did something this console does not know: ${entry.action}`, bad: bad || (doubted && outcome === "unknown") };
  const did = auditPhrase(known, target);
  if (doubted) return { words: auditDoubt(did, outcome), bad: outcome === "unknown" };
  const tried = refused || failed ? auditTried(known) : null;
  if (tried !== null) return { words: html`tried to ${auditPhrase(tried, target)}, and ${refused ? "was refused" : "it failed"}`, bad };
  // A write that landed and had something to say of it, such as one that reached three lines of five.
  if (write && !preview && entry.outcome === "ok" && typeof entry.reason === "string" && entry.reason !== "") return { words: html`${did}. ${entry.reason.length > NOTE_MAX ? `${entry.reason.slice(0, NOTE_MAX - 1)}…` : entry.reason}`, bad };
  return { words: preview && !bad ? html`${did}, so nothing was changed` : did, bad };
}
const NOTE_MAX = 200;
/** The same words as plain text, for the search: what a person reads on a line is what finds it. */
export const auditDidText = (entry) => `${auditWho(entry)} ${String(auditDidWords(entry).words)}`.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const shortItem = (item) => { const m = /([^/#!]+)([#!])\d+$/.exec(item ?? ""); return m ? `${m[2] === "!" ? "a change" : "an issue"} of ${m[1]}` : "an item"; };
/** Why an always-on automation stopped, `[words, whether it is a crash]`, for each word its record can hold (`RESIDENT_SEGMENT_REASONS`). */
export const AUDIT_STOPPED = Object.freeze({
  "segment-end": ["stopped, at the end of its turn", false],
  "hold-spent": ["stopped, since what it may pay is spent", false],
  restart: ["stopped, to start again", false],
  "restart-asked": ["stopped, since a restart was asked", false],
  "missed-heartbeat": ["stopped, after it said nothing for too long", true],
  "crash-loop": ["stopped, after it crashed again and again", true],
  "exit-2": ["stopped, since it could not go on", true],
  paused: ["stopped, since it was paused", false],
  "kill-switch": ["stopped, since everything was paused", false],
  "entry-changed": ["stopped, since it was changed", false],
  "entry-removed": ["stopped, since it was deleted", false],
  "worker-stop": ["stopped, since its machine's worker stopped", false],
  crashed: ["crashed", true],
  "credential-expired": ["stopped, since its access ran out", true],
});
/** A row a machine kept of an always-on automation: `{ words, bad, waits }`, `about` the part that opens its message where it has one. */
export function machineDidWords(row) {
  const say = (words, bad = false) => ({ before: words, about: null, after: "", bad });
  const message = (before, about, after = "", bad = false) => ({ before, about, after, bad });
  switch (row.event) {
    case "start": return say("started");
    case "stop": { const [words, bad] = Object.hasOwn(AUDIT_STOPPED, row.reason ?? "") ? AUDIT_STOPPED[row.reason] : ["stopped", false]; return say(words, bad); }
    case "pause": return say(row.by ? `was paused by ${row.by}` : "was paused");
    case "resume": return say(row.by ? `was resumed by ${row.by}` : "was resumed");
    case "restart": return say(row.by ? `was asked to start again by ${row.by}` : "was asked to start again");
    case "new-limit": return say(row.by ? `got a new limit for the day, asked by ${row.by}` : "got a new limit for the day");
    case "message-sent": return message("sent ", row.peer ? `${row.peer} a message` : "a message");
    case "message-replied": return message("answered ", row.peer ?? "a message");
    case "message-delivered": return message("got ", row.peer ? `a message from ${row.peer}` : "a message");
    case "message-refused": return message("had ", row.peer ? `a message with ${row.peer} refused` : "a message refused", "", true);
    case "item-read": return say(`read ${shortItem(row.item)}`);
    case "item-read-refused": return say(row.reason === "rate" ? `was refused ${shortItem(row.item)}: it asked too often` : `was refused ${shortItem(row.item)}: it may not read that`, true);
    case "egress-lost": return say("lost its way to the network", true);
    case "egress-reattached": return say("has its way to the network again");
    case "renewal": return say("got new access to its forge");
    case "withdrawal": return say("had its access to its forge taken away");
    default: return say(`did something this console does not know: ${row.event}`);
  }
}
