/**
 * The console's host operations (issue #1293, `REQ-OPERATOR-CONSOLE-ACTIONS`, `INT-HOST-REQUESTS`): four entries of the
 * one action table, each a person's (`action-policy.mjs`), previewed and confirmed through the one pipeline
 * (`actions.mjs`), each confirm through `auditedWrite` (its row's kind the action's name):
 *
 *   host-doctor       run doctor on a host now, as its worker's scheduled run does
 *   host-restart      restart a host's worker, `drained` (with a deadline in minutes) or `now` (a danger confirm)
 *   receiver-restart  restart a host's receiver through its service manager (a danger confirm, as Setup's is)
 *   egress-start      start a host's stopped egress proxy
 *   host-leftover-remove  remove one leftover job container by its name, or every one (issue #1293 PR 6; a danger
 *                     confirm: what ran in it is gone, and it cannot be taken back)
 *   host-import-pi    import the host's own pi setup into its overlay, its packages staged (issue #1293 PR 6; a danger
 *                     confirm where it stages code that loads in every job)
 *   host-upgrade      (PR 8) upgrade a host's packages to a release, or put back the ones its last upgrade replaced (a
 *                     danger confirm: it changes the code the host runs); its Undo is the second
 *   host-pi-update    update the pi the host's worker account runs as its own, and its packages (issue #1293 PR 6c), its
 *                     preview the host's version, the look's newest with pi-dispatch's checks on it, and each staged
 *                     package's newer version with its canary's verdict
 *   host-canary       a model canary on the host that kept the runs it replays (issue #1293 PR 6c; paid: its reserve
 *                     is the cap, and it holds every start on the fleet while it runs)
 *   host-backup       back a host up now (issue #1322, #1293 PR 11): its worker starts the deployment's own backup as a
 *                     run its service manager keeps, into a new dated folder under the host's PI_BACKUP_DIR; the
 *                     preview says what stops (this console too, where it runs there), the running jobs (a wait, or an
 *                     interruption behind a danger confirm), the size, the secret entries and where it goes
 *   host-restore      restore a host from a backup its own list names (a danger confirm): the preview is the command's
 *                     own restore --check, what it brings back, and it refuses what that refuses
 *
 * The preview is the host's own plan in words (what runs, what it interrupts, what it cannot undo), and the ticket binds
 * the plan's digest; the confirm sends the apply with that digest, which the host refuses `plan-stale` when its fresh plan
 * differs. The request goes the way `host-requests-client.mjs` chooses by capability: the host's queue, or on this
 * console's own host the setup child (`setup-actions.mjs`, its grant and its private preview) for what only it can reach.
 * A viewer, an agent token, the fleet chat, a kept page and a read-only console are refused before anything is asked.
 */
import { createHash } from "node:crypto";
import { UPGRADE_VERSION_RE } from "@edgehero/pi-dispatch/setup-contract";
import { html } from "./html.mjs";
import { fallback } from "./kit.mjs";
import { compareVersions } from "@edgehero/pi-dispatch/updates";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { BACKUP_ID_RE } from "@edgehero/pi-dispatch/setup-contract";
import { SETUP_REASON_WORDS } from "../setup-reason-words.mjs";
import { backupLines, restoreLines } from "./backup-words.mjs";
import { ageText } from "./panels/common.mjs";
import { plural } from "../words.mjs";
import { ownPasswordsBefore } from "./own-passwords.mjs";
import { pausedCloseOf } from "./paused-close.mjs";

export const HOST_ACTION_NAMES = Object.freeze(["host-doctor", "host-restart", "receiver-restart", "egress-start", "host-leftover-remove", "host-import-pi", "host-upgrade", "host-pi-update", "host-canary", "host-backup", "host-restore"]);
const OP_OF = Object.freeze({ "host-doctor": "doctor", "host-restart": "worker-restart", "receiver-restart": "receiver-restart", "egress-start": "egress-start", "host-leftover-remove": "leftover-remove", "host-import-pi": "import-pi", "host-upgrade": "upgrade", "host-pi-update": "pi-update", "host-canary": "canary", "host-backup": "backup", "host-restore": "restore" });
/** Issue #1293 (PR 6c): a canary's options as `pi-dispatch canary` takes them, the host's contract's own shapes. */
const CANARY_ROLE_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const CANARY_MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,63}\/[\x21-\x2e\x30-\x7e]{1,128}$/;
const CANARY_FLOW_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;
const USD_RE = /^(0|[1-9]\d{0,6})(\.\d{1,6})?$/;
const usd = (micros) => `$${formatMicros(micros)}`;
/** A leftover job container's name, as the host's runtime lists it (`leftoverName` in the worker's contract). */
const LEFTOVER_NAME_RE = /^pi-job-[A-Za-z0-9._-]{1,121}$/;
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const MANAGER_WORDS = Object.freeze({ systemd: "its systemd user service", launchd: "its LaunchAgent", nssm: "its nssm service" });

/**
 * What a refusal says, by its closed reason (the setup child's words where it has them). `host` and `version` fill the
 * host request's own: a page never names a command here, only what happened and what to do in the console.
 */
export function hostReasonWords(reason, { host = "the machine", version = null, op = null } = {}) {
  const own = {
    "host-takes-no-requests": `${host}'s worker${version ? ` (version ${version})` : ""} takes no requests from the console: it is from before them, or its own settings turn them off. Nothing was asked.`,
    "host-not-live": `No worker on ${host} is running now, so nothing there can answer. Nothing was asked.`,
    "registry-unread": `${host}'s registry row could not be read just now, so whether its worker can answer is not known. Nothing was asked; try again.`,
    "host-did-not-answer": `${host}'s worker did not answer in time. Nothing was changed by this preview; the request expires on its own in two minutes.`,
    expired: `The request waited too long before ${host}'s worker took it, so it did nothing. Preview it again.`,
    "wrong-host": `The request reached another machine's worker, which did nothing. Preview it again.`,
    // Issue #1293 (PR 6c): an upgrade waits on an import, a pi update or a canary, each of which it would cut off; so does
    // a backup or a restore (PR 11), which stops the worker that runs it.
    running: op === "backup" || op === "restore" ? `An import of ${host}'s pi setup, an update of its pi or a model canary is running there, and a ${op} stops the worker that runs it, so nothing was asked. Preview it again once it is done.` : op === "upgrade" ? `An import of ${host}'s pi setup, an update of its pi or a model canary is running there, and an upgrade would replace the code it runs or end it with its restart, so nothing was asked. Preview it again once it is done.` : `A doctor run is already going on ${host}, so none was started; its result shows here when it publishes.`,
    restarting: `${host}'s worker is already restarting, so no second restart was asked.`,
    "not-managed": `No service manager runs ${host}'s worker, so nothing would start it again after it stops. Install it as a service on that machine first; nothing was changed.`,
    "requests-full": `${host} already has 32 requests waiting. Wait for them to finish, then preview again.`,
    "plan-stale": `${host} changed since the preview, so nothing was done. Preview it again.`,
    "missing-service": `No receiver service is installed on ${host}, so there is none to restart.`,
    "missing-receiver": `The receiver package is not installed beside ${host}'s worker, so there is no receiver to restart.`,
    "already-running": `The egress proxy on ${host} is already running.`,
    "egress-off": `${host} runs no egress policy, so it has no proxy to start.`,
    "unsafe-proxy": `${host}'s egress proxy is not set up the way its worker can start it safely: its files are missing or writable by another account, or another proxy holds its name. Nothing was started. Setting the proxy up the first time is done on the machine.`,
    "proxy-refresh-required": `${host}'s egress proxy files are older than its worker and need writing again before it starts. Nothing was started.`,
    unavailable: `${host}'s worker could not make this plan just now. Nothing was changed; try again.`,
    "invalid-request": "The request did not hold to the host request contract, so nothing was asked.",
    // PR 8, an upgrade's own.
    "not-npm-install": `${host}'s worker does not run from an npm install in its deployment folder (a git checkout or a linked package), so the console cannot upgrade it: upgrade it the way it was installed. Nothing was changed.`,
    "not-published": `The registry has no such release of every package ${host} has, so nothing was changed. Check the version.`,
    "not-newer": `${host} already runs that release or a newer one. Going back is only Undo's, to the exact versions the last upgrade replaced. Nothing was changed.`,
    "foreign-package": `The registry answered with another package or another version than the one asked, so nothing was installed. Check the registry ${host} reads.`,
    "unsafe-deployment": `${host}'s deployment folder can be changed by another account (its mode, or an .npmrc in it that is not its account's alone), so nothing is done there. Nothing was changed.`,
    // An upgrade going holds the host: a second one, and a restart that would stop npm with the worker, are refused.
    upgrading: op === "backup" || op === "restore" ? `An upgrade is going on ${host}, so no ${op} was asked beside it. Preview it again once the upgrade is done.` : op === "upgrade" ? `An upgrade is already going on ${host}, so no second one was asked. Preview again once it is done to see how it ended.` : op === "import-pi" ? `An upgrade is going on ${host}, and the import runs the code it is replacing, so nothing was asked. Preview it again once the upgrade is done.` : op === "canary" ? `An upgrade is going on ${host}: a canary runs the code it is replacing and its restart would end the canary, so nothing was asked. Preview it again once the upgrade is done.` : op === "pi-update" ? `An upgrade is going on ${host} and holds its deployment's setup, so no pi update was started beside it. Preview it again once the upgrade is done.` : `An upgrade is going on ${host}, and its worker restarts itself once the upgrade is installed, so no restart was asked now. Preview it again after that if it is still needed.`,
    "no-lockfile": `${host}'s deployment folder keeps no package-lock.json, or its npm is set to write none, so what npm would install cannot be checked against this preview before anything is installed. Nothing was changed.`,
    "npm-unavailable": `No npm of this account's alone sits beside the node that runs ${host}'s worker, so the console cannot upgrade it. Nothing was changed.`,
    unsupported: `${host}'s worker cannot do this operation on its platform. Nothing was changed.`,
    "leftover-gone": `${host}'s runtime lists no such leftover now, so there is nothing to remove: it is gone already, or the machine budget gave its room back.`,
    "leftover-held": `A job running on ${host} holds that container now, so it is not a leftover and was not removed.`,
    "no-pi-setup": `${host} has no pi setup of its own to import (its worker's account has no pi folder). Nothing was asked.`,
    "pi-literal-secret": `${host}'s pi setup keeps a key written into its models.json, and the import never copies a key into the overlay every job mounts. Move the key out of models.json on that machine first; nothing was imported.`,
    "no-overlay-dir": `${host} names no global pi overlay folder, so an import there would stage nothing any job loads. Nothing was asked.`,
    "no-own-pi": `${host}'s worker account has no pi of its own on its path, so there is no pi there for this to update. Jobs run the pi of their image, and pi-dispatch's own copy moves with a pi-dispatch release. Nothing was asked.`,
    "canary-venue": `${host} cannot run a canary: a canary runs on the local Docker venue alone, as an account that is not root, in a deployment with no budget split over projects and no declared endpoints. Nothing was asked.`,
    "canary-model": `A canary tries a pinned first-party chat model of Anthropic or OpenAI only, reached at that provider's own address; this candidate is not one. Nothing was asked.`,
    "canary-no-sources": `${host} kept no completed run of this flow under this role in the last seven days, so a canary there has nothing to replay. Choose the machine that ran them, or run the flow with workspaces kept first. Nothing was asked.`,
    "canary-busy": `Another canary holds the deployment's lease now, so a second would wait for nothing. Run this one once it has finished. Nothing was asked.`,
    "canary-window": `A pause window is on for a run ${host} would replay. A canary holds every start of the fleet, so it does not wait for the window to end: run it again after that. Settings, Pause windows says when. Nothing was asked.`,
    "canary-room": `${host} has no room for a replay: it runs at the size the run's own job would have, beside always-on automations and paused questions. Lower that size, or free the machine first. Nothing was asked.`,
    "canary-scope": `The queue no longer holds the job of any run ${host} kept of this flow, so which repository and which limits they fall under is not known. Run the flow again, then try this within a day. Nothing was asked.`,
    "canary-sandbox": `${host} keeps the sandbox of none of this flow's runs any more, and a canary starts from it. Run the flow again and try this while its sandbox is kept: 24 hours, unless PI_SANDBOX_RETENTION_HOURS in ${host}'s Settings says otherwise. Nothing was asked.`,
    "setup-busy": `${host}'s deployment is busy with an upgrade or a setup step, so nothing was started beside it. Try again when it has finished.`,
    // The PR 11 lab: the lock's holder is gone, which no request removes (a backup's own run aside: its worker does).
    // PR 10's own safety refusals, as a restore's check meets them.
    "entry-unsafe": `A file of that backup is a link, not a plain file, or another account's, so ${host} does not restore it. Nothing was changed.`,
    "key-path-refused": `That backup would put a forge key back where neither its .env nor ${host}'s names a key path, so it is not restored. Nothing was changed.`,
    "tokens-unreadable": `${host}'s console tokens file, or the backup's, could not be read, so which sign-in tokens were revoked since cannot be told and a revoked one must not come back. Nothing was changed.`,
    "manifest-changed": `That backup's manifest changed while it was being checked, so nothing was restored. Preview it again.`,
    "setup-lock-stale": `${host}'s deployment setup lock is held by a process that is gone, so nothing was started: no upgrade or setup step runs there now. Remove the file .pi-dispatch-setup.lock from its deployment folder on ${host}, then try again.`,
    // Issue #1322 (PR 11): a backup's and a restore's own, the command's check's included.
    "no-backup-dir": `${host} names no folder for its backups (PI_BACKUP_DIR), so there is nowhere to write one. Set it on the Backup card of the console on ${host}, then preview again. Nothing was asked.`,
    "no-detached-run": `${host} has no service manager that can keep a backup running while its worker is stopped (no systemd-run there, or Windows), so the console starts none there. Nothing was asked; the command below runs it on the machine.`,
    "backup-running": `A backup or a restore is running on ${host} now, so nothing else is started there until it ends. Its Backup card says how it ended once its worker is back.`,
    "backup-unknown": `${host} lists no backup of that id now, so nothing was restored. Reload the page to see its list.`,
    "backup-newer": `A newer pi-dispatch wrote that backup: upgrade ${host} to its release first, then restore. Nothing was changed.`,
    "backup-unreadable": `That backup's manifest could not be read, or names a file outside its folder, so this release does not restore it. Nothing was changed.`,
    "checksum-mismatch": `A file of that backup no longer matches its manifest: it was changed or cut short since it was written. Nothing was changed.`,
    "valkey-absent": `That backup holds a Valkey volume, and ${host} runs no Valkey of this deployment. Restore it on the machine that runs Valkey; nothing was changed.`,
    "valkey-unknown": `Whether ${host} runs this deployment's Valkey could not be told just now. Nothing was changed; try again.`,
    "writer-system-unit": `A writer on ${host} runs as a system service, which a backup never stops: stop it on the machine first. Nothing was changed.`,
    "writer-unknown": `Whether a writer on ${host} runs could not be read from its service manager just now. Nothing was changed; try again.`,
    "folder-in-store": `${host}'s folder for backups lies inside a folder a backup copies, or holds one, so a backup would copy itself. Choose another folder for PI_BACKUP_DIR. Nothing was changed.`,
    // The security review of PR 11.
    "backup-dir-unsafe": `${host}'s backup folder is not this account's own: the folder PI_BACKUP_DIR names, or one above it, belongs to another account, can be written by its group or others, or is a link. A backup holds this deployment's secrets and a restore reads its .env back from there, so nothing is backed up into it or restored from it. Choose a folder only this account can change. Nothing was changed.`,
    ...(op === "backup" || op === "restore" ? { "process-failed": `${host}'s check of the ${op} did not answer as it should, so nothing was asked. Its worker's log says more.`, "process-timeout": `${host}'s check of the ${op} did not finish in time, so nothing was asked. Try again.` } : {}),
    // Issue #1416: everyone's allow and block lists, changed on a machine.
    ...(op === "egress-lists" ? {
      unsupported: `${host}'s worker${version ? ` (version ${version})` : ""} is from before the console could change its lists: upgrade it there first. Its lists were not changed.`,
      "invalid-request": `${host}'s worker did not take these names. Its lists were not changed.`,
      "egress-off": `${host} runs no egress policy, so it has no list to change.`,
      "egress-lists-unheld": `The proxy on ${host} is from before the block list, so a block would not hold there and was not written. Run pi-dispatch up on it: that makes the proxy again, once, and ends the connections of the jobs that run then.`,
      "egress-mount-stale": `The proxy on ${host} does not see the list file its worker writes, so the file was put back as it was. Run pi-dispatch up on it, then preview again.`,
      "egress-rules-refused": `The proxy on ${host} does not take its rules with this change, so the file was put back as it was. Its egress lists or egress-proxy.conf were edited by hand: pi-dispatch doctor on that machine says where.`,
      "egress-file-unwritable": `${host}'s worker could not write its list file. Look at egress-allowlist.conf and egress-blocklist.conf in its deployment folder before you try again.`,
      "egress-reload-failed": `${host}'s list is written, and its proxy did not read it again, so it does not hold there yet. pi-dispatch doctor on that machine says what is wrong; the proxy reads it when it next starts.`,
    } : {}),
  };
  return own[reason] ?? SETUP_REASON_WORDS[reason] ?? `${host} answered ${reason}; nothing was changed.`;
}

/**
 * A host's refusal in a preview: its words, and for a lock whose holder is gone (`setup-lock-stale`) the command that
 * removes it, folded below them as every host command is.
 */
function refusalOf(reason, words, status) {
  if (reason !== "setup-lock-stale") return { refusal: words, status };
  return { refusal: words, status, refusalHtml: html`<p>${words}</p>${fallback([["rm", ".pi-dispatch-setup.lock"]], { host: "In the deployment folder on that machine." })}` };
}

/** The body's host and the operation's input, or a refusal. */
function requestOf(name, body) {
  // Every field the action takes is read first, so what a preview reads is exactly its fields, whatever it refuses.
  const host = body.host;
  const mode = name === "host-restart" ? body.mode ?? "drained" : undefined;
  const raw = name === "host-restart" ? body.deadlineMin ?? 30 : undefined;
  const leftover = name === "host-leftover-remove" ? body.name : undefined;
  const all = name === "host-leftover-remove" ? body.all : undefined;
  const version = name === "host-upgrade" ? body.version : undefined;
  const undo = name === "host-upgrade" ? body.undo : undefined;
  const canary = name === "host-canary" ? { role: body.role, model: body.model, flow: body.flow, count: body.count ?? 1, capUsd: body.capUsd } : null;
  const jobs = name === "host-backup" || name === "host-restore" ? body.jobs ?? "drain" : undefined;
  const sessions = name === "host-backup" ? body.sessions : undefined;
  const backup = name === "host-restore" ? body.backup : undefined;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
  if (name === "host-backup" || name === "host-restore") {
    // Issue #1322 (PR 11): what is done with the running jobs; a backup's sessions; a restore's backup by its id alone,
    // which the host judges against its own list. Never a folder: the host's own PI_BACKUP_DIR is the only one.
    if (jobs !== "drain" && jobs !== "interrupt") return { refusal: "jobs must be drain or interrupt; nothing was changed", status: 400 };
    if (name === "host-restore") return typeof backup === "string" && BACKUP_ID_RE.test(backup) ? { host, input: { backup, jobs } } : { refusal: "backup must be the id of a backup the host lists; nothing was changed", status: 400 };
    const withSessions = sessions === undefined || sessions === false || sessions === "0" ? false : sessions === true || sessions === "1" ? true : null;
    return withSessions === null ? { refusal: "sessions is 1 or 0; nothing was changed", status: 400 } : { host, input: { jobs, sessions: withSessions } };
  }
  if (canary) {
    // Issue #1293 (PR 6c): the canary's own options, each its own shape, and the cap a dollar amount the person typed.
    if (typeof canary.role !== "string" || !CANARY_ROLE_RE.test(canary.role) || canary.role === "inherit") return { refusal: "role must name a configured model role; nothing was changed", status: 400 };
    if (typeof canary.model !== "string" || !CANARY_MODEL_RE.test(canary.model)) return { refusal: "model must be provider/model; nothing was changed", status: 400 };
    if (typeof canary.flow !== "string" || !CANARY_FLOW_RE.test(canary.flow)) return { refusal: "flow must name a flow; nothing was changed", status: 400 };
    const count = typeof canary.count === "number" ? canary.count : typeof canary.count === "string" && /^\d{1,2}$/.test(canary.count.trim()) ? Number(canary.count.trim()) : NaN;
    if (!Number.isSafeInteger(count) || count < 1 || count > 10) return { refusal: "the number of runs is a whole number from 1 to 10; nothing was changed", status: 400 };
    const cap = typeof canary.capUsd === "string" ? canary.capUsd.trim().replace(/^\$/, "") : typeof canary.capUsd === "number" && Number.isFinite(canary.capUsd) ? String(canary.capUsd) : "";
    if (!USD_RE.test(cap) || !(Number(cap) > 0) || Number(cap) > 1_000_000) return { refusal: "the cap is a dollar amount above 0, at most 6 decimals; nothing was changed", status: 400 };
    return { host, input: { role: canary.role, model: canary.model, flow: canary.flow, count, capUsd: cap } };
  }
  if (name === "host-leftover-remove") {
    // One container by its name, or every one: never both, never neither.
    if (leftover !== undefined && all === undefined) return typeof leftover === "string" && LEFTOVER_NAME_RE.test(leftover) ? { host, input: { name: leftover } } : { refusal: "name must be a leftover job container's name; nothing was changed", status: 400 };
    if (leftover === undefined && (all === true || all === "1" || all === "true")) return { host, input: { all: true } };
    return { refusal: "name one leftover, or all; nothing was changed", status: 400 };
  }
  if (name === "host-upgrade") {
    if (typeof version !== "string" || !UPGRADE_VERSION_RE.test(version)) return { refusal: "the version is one exact release, such as 5.7.0; nothing was changed", status: 400 };
    // `undo` is Undo's own: its form sends `true`, and nothing else is one.
    if (undo !== undefined && undo !== true) return { refusal: "undo is only the banner's Undo; nothing was changed", status: 400 };
    return { host, input: { version }, undo: undo === true };
  }
  if (name !== "host-restart") return { host, input: {} };
  if (mode !== "drained" && mode !== "now") return { refusal: "mode must be drained or now; nothing was changed", status: 400 };
  if (mode === "now") return { host, input: { mode } };
  const deadlineMin = typeof raw === "number" ? raw : typeof raw === "string" && /^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isSafeInteger(deadlineMin) || deadlineMin < 1 || deadlineMin > 240) return { refusal: "the deadline is a whole number of minutes from 1 to 240; nothing was changed", status: 400 };
  return { host, input: { mode, deadlineMin } };
}

const jobsText = (jobs, more) => `${jobs.map((j) => `${j.id} (${ageText(j.ageSec * 1000)})`).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;

/** The preview's words for a host's plan: the title first, then what runs, what it interrupts and what it cannot undo. */
export function planLines(name, host, plan, now = Date.now()) {
  if (name === "host-doctor") {
    return [
      `Run doctor on ${host} now`,
      `${host}'s worker runs the full doctor there, as its own scheduled run does, and stops it at ${plan.boundSec} seconds if it has not finished. Doctor changes nothing on the machine; its result replaces the one this page shows.`,
      plan.lastAt === null ? "No doctor result is published for it yet." : `Its last result was published ${ageText(Math.max(0, now - plan.lastAt))} ago${plan.lastByWorker === true ? ", by the worker" : plan.lastByWorker === false ? ", from a run on the machine" : ""}.`,
      ...(plan.running ? ["A doctor run is going there now: confirming starts no second one."] : []),
      plan.everyHours > 0 ? `It also runs every ${plural(plan.everyHours, "hour")} on its own.` : "It runs no schedule of its own.",
    ];
  }
  if (name === "host-restart") {
    const by = MANAGER_WORDS[plan.manager] ?? "its service manager";
    const running = plan.jobs.length + plan.jobsMore;
    const lines = plan.mode === "drained"
      ? [
          `Restart the worker on ${host} once its jobs finish`,
          running === 0 ? `It runs no job now, so it stops taking jobs and restarts at once.` : `It stops taking jobs now and waits up to ${plural(plan.deadlineMin, "minute")} for the ${plural(running, "job")} it runs: ${jobsText(plan.jobs, plan.jobsMore)}. Past ${plural(plan.deadlineMin, "minute")} it restarts anyway, and what still runs is interrupted.`,
        ]
      : [
          `Restart the worker on ${host} now`,
          running === 0 ? "It runs no job now, so nothing is interrupted." : `It interrupts the ${plural(running, "job")} it runs, as a stop does: ${jobsText(plan.jobs, plan.jobsMore)}. A durable run recovers on its own; any other ends, and may need a re-run.`,
        ];
    return [
      ...lines,
      `Only this worker stops taking jobs: the shared queue is not paused, so other machines go on taking them.`,
      `It then exits ${plan.exitCode}, and ${by} starts it again; this page sees it back when its start time changes.`,
      "A restart cannot be taken back, and money already spent stays spent.",
    ];
  }
  if (name === "receiver-restart") {
    return [
      `Restart the receiver on ${host}`,
      `${capital(MANAGER_WORDS[plan.manager] ?? "its service manager")} restarts it. ${plan.running ? "It is running now; a webhook that arrives while it starts is answered 503 for a few seconds." : "It is not running now, so this starts it."}`,
      "A restart cannot be taken back.",
    ];
  }
  if (name === "host-leftover-remove") return leftoverLines(host, plan);
  if (name === "host-import-pi") return importLines(host, plan);
  if (name === "host-pi-update") return piUpdateLines(host, plan, now);
  if (name === "host-canary") return canaryLines(host, plan, now);
  const extra = plan.effects.includes("write-stack-files") ? ["It also writes the runtime's stack files the proxy is started from."] : [];
  return [
    `Start the egress proxy on ${host}`,
    `${host}'s worker starts its stopped proxy (${plan.engine}) after checking it is this deployment's and local to the machine. Jobs behind the egress policy can reach their providers again.`,
    ...extra,
  ];
}

const VENUE_WORDS = Object.freeze({ local: "Docker", podman: "Podman", openshell: "OpenShell", "openshell-bind": "OpenShell (bind)" });
const venueText = (v) => VENUE_WORDS[v] ?? v;
const leftoverList = (rows) => rows.map((r) => `${r.name} (${venueText(r.venue)})`).join(", ");

/** A leftover removal's preview: which containers, on which runtime, what is kept, and that it cannot be taken back. */
function leftoverLines(host, plan) {
  const rows = plan.leftovers;
  return [
    plan.scope === "one" ? `Remove the leftover ${rows[0]?.name ?? "container"} on ${host}` : `Remove ${plural(rows.length, "leftover job container")} on ${host}`,
    `${host}'s runtime lists ${rows.length === 1 ? "it" : "them"} in this deployment's job namespace, and no job running there holds ${rows.length === 1 ? "it" : "any of them"}: ${leftoverList(rows)}.`,
    `${host}'s worker removes exactly ${rows.length === 1 ? "this one" : "these"} by name, asking again right before each whether a job took it since; whatever still runs inside is stopped. The machine budget gives the room back within seconds of each one going.`,
    ...(plan.held > 0 ? [`${plural(plan.held, "container")} a running job holds ${plan.held === 1 ? "is" : "are"} left alone.`] : []),
    ...(plan.more > 0 ? [`${plural(plan.more, "more leftover")} ${plan.more === 1 ? "waits" : "wait"} for another Remove all: one request removes at most 32.`] : []),
    ...(plan.unread.length > 0 ? [`The runtime of ${plan.unread.map(venueText).join(" and ")} could not be listed, so a leftover there is not in this list.`] : []),
    "A container removed cannot be brought back. A sandbox and a resident service are never touched: they are not in the job namespace.",
  ];
}

/** An import's preview: what it would copy and stage, by count and name, and that what it stages loads in every job. */
function importLines(host, plan) {
  const names = (list, more) => `${list.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  const copies = [plan.models ? "models.json (definitions only)" : null, plan.skills > 0 ? plural(plan.skills, "skill") : null, plan.append ? "APPEND_SYSTEM.md" : null, plan.mcp ? "the MCP servers a job may connect" : null].filter(Boolean);
  const extensions = plan.extensions.length + plan.extensionsMore;
  const packages = plan.packages.length + plan.packagesMore;
  return [
    `Import pi packages on ${host}`,
    `${host}'s worker copies the credential-free part of its own pi setup into the overlay every job there mounts, and stages its pi packages from npm, as the import does on the machine. It stops the import at ${plural(Math.round(plan.boundSec / 60), "minute")} if it has not finished.`,
    copies.length > 0 ? `It copies ${copies.join(", ")}.` : "It finds no models, skills, persona or MCP servers to copy.",
    ...(extensions > 0 ? [`Extensions that load in every job from now on: ${names(plan.extensions, plan.extensionsMore)}. Their code runs against each job's input; vet each one.`] : []),
    ...(packages > 0 ? [`Packages staged at the version the machine runs, loaded in every job but those whose trigger turns packages off: ${names(plan.packages, plan.packagesMore)}.`] : []),
    ...(plan.blocked > 0 ? [`${plural(plan.blocked, "admin extension")} ${plan.blocked === 1 ? "is" : "are"} never copied: it could start paid jobs from inside one.`] : []),
    ...(plan.disabled > 0 ? [`${plural(plan.disabled, "extension")} turned off in the machine's pi settings ${plan.disabled === 1 ? "stays" : "stay"} behind.`] : []),
    "Its sign-ins, settings and sessions are never copied.",
    ...(plan.running ? ["An import is going there now: confirming starts no second one."] : []),
  ];
}

// ---- host-upgrade (PR 8) ------------------------------------------------------------------------------------------------

/** Two releases in order: the worker's one rule (`updates.mjs` `compareVersions`). */
export const compareRelease = compareVersions;
const isRelease = (v) => typeof v === "string" && UPGRADE_VERSION_RE.test(v);
const PI_PACKAGE = "@earendil-works/pi-coding-agent";
const WORKER_PACKAGE = "@edgehero/pi-dispatch";
const pluralJobs = (n) => plural(n, "job");

/** An entry check's refusal in the #1354 words (`looseSetupAdvice`), with what the plan says is loose and its mode. */
export function upgradeLooseWords(host, loose) {
  if (!loose || typeof loose !== "object") return `${host}'s installed pi-dispatch is not one only its account can change, so the console does not upgrade it. Nothing was installed.`;
  const mode = Number(loose.mode).toString(8).padStart(3, "0");
  if (loose.inside) {
    const what = loose.rel ? `In ${host}'s deployment folder, ${loose.rel}` : `${host}'s deployment folder`;
    return `${what} can be written by its group or others (mode ${mode}), so another account could change what its services run. npm installs that way under a umask of 002, which Debian and Ubuntu give a user with a group of their own. On ${host}, run chmod -R go-w on the deployment folder, and umask 022 before any later npm install there, then preview again. Nothing was installed.`;
  }
  return `A folder above ${host}'s deployment folder can be written by its group or others (mode ${mode}), so another account could change what its services run. On ${host}, run chmod go-w on that folder, then preview again. Nothing was installed.`;
}

/** How an upgrade the host tried last ended, by its closed state and reason. */
function lastWords(last) {
  if (!last) return null;
  // Said as what is in the folder now (security review of PR 8): installed or not, all of it or part.
  const words = {
    "refused:foreign-package": "was not installed: the registry resolved another tarball than this preview bound, so the folder was put back as it was",
    "refused:process-failed": "was not installed: npm could not resolve or install it, and the folder kept what it had",
    "refused:process-timeout": "was not installed: npm did not finish in ten minutes and was stopped before it changed the folder",
    "unknown:process-timeout": "did not finish in ten minutes: npm was stopped part way, so preview again to see which versions the folder holds",
    "partial:process-failed": "stopped part way: some packages are at the new release and some are not, and nothing was restarted; upgrading to the same release finishes it",
    "partial:foreign-package": "was installed, but the lockfile npm wrote does not name what this preview bound, so nothing was restarted; the files run at the worker's next restart",
    "partial:unsafe-entry": "was installed, but its group or others can change what it installed, so nothing was restarted; the files run at the worker's next restart",
    "partial:manager-unavailable": "was installed and the worker asked to restart, but the receiver's service manager did not restart the receiver",
  };
  const said = last.state === "applied" ? "was installed and the worker asked to restart" : words[`${last.state}:${last.reason}`] ?? "ended without being installed whole; preview again to see which versions the folder holds";
  return `Its last upgrade, to ${last.to}, ${said}.`;
}

/**
 * An upgrade's preview in words: the title, each package from and to, the exact pi the release pins, what the worker
 * does and what restarts, what is not restarted, the mixed-version rules that apply while the fleet moves (this
 * console's release against the target, the other hosts, the receivers, the job image), the newest published release
 * where it is newer still, how the last one ended, and its Undo.
 */
export function upgradeLines(host, plan, { to, consoleVersion = null, hosts = null } = {}) {
  const pkg = plan.packages.map((p) => `${p.name === PI_PACKAGE ? `pi (${p.name})` : p.name} ${p.from} to ${p.to}`);
  const listed = pkg.length === 1 ? pkg[0] : `${pkg.slice(0, -1).join(", ")} and ${pkg.at(-1)}`;
  const piLine = plan.pi && !plan.undo ? ` pi-dispatch ${to} pins pi at exactly ${plan.pi}.` : "";
  const lines = [
    plan.undo ? `Put ${host} back to ${to}` : `Upgrade ${host} to ${to}`,
    `${plan.undo ? "It puts back the versions its last upgrade replaced" : "Packages"}: ${listed}.${piLine}`,
    `${host}'s worker installs exactly these with npm in its deployment folder (exact versions, no install scripts, its files closed to its group and to others), then checks that what its services run belongs to its account alone.`,
  ];
  const worker = plan.jobs === 0 ? "then itself: it runs no job now, so it restarts as soon as the install is checked" : `then itself: it stops taking jobs at once and restarts once the ${pluralJobs(plan.jobs)} it runs finish, or after ${plan.deadlineMin} minutes`;
  lines.push(plan.receiver === "restart" ? `Then it restarts the receiver, ${worker}.` : `Then it restarts ${worker.slice(5)}.`);
  if (plan.receiver === "not-ours") lines.push(`The receiver service on ${host} is not this deployment's own, so it is not restarted and runs its old code until it is.`);
  if (plan.console) lines.push(`The console service on ${host} is not restarted by this, so it runs its old release until it is restarted on its own.`);
  // The mixed-version rules (docs/upgrading.md, "Mixed versions: what is safe"), as they apply to this fleet.
  if (isRelease(consoleVersion) && compareRelease(consoleVersion, to) < 0) lines.push(`This console runs ${consoleVersion}, older than ${to}: upgrade it too before anyone uses what ${to} adds, since an older console writes files the newer workers read.`);
  if (isRelease(consoleVersion) && compareRelease(consoleVersion, to) > 0) lines.push(`This console runs ${consoleVersion}, newer than ${to}: a job or a setting only ${consoleVersion} knows still waits on ${host} (newer-release).`);
  const others = Array.isArray(hosts) ? hosts.filter((h) => h?.name !== host && isRelease(h?.version) && h.version !== to) : [];
  if (others.length > 0) {
    const shown = others.slice(0, 5).map((h) => `${h.name} (${h.version})`).join(", ");
    lines.push(`Other machines run other releases: ${shown}${others.length > 5 ? ` and ${others.length - 5} more` : ""}. Until each moves, a worker older than ${to} defers what only ${to} writes, and doctor says the versions differ.`);
  }
  lines.push(plan.receiver === "restart" ? `Its receiver moves with it. A receiver elsewhere that stays older drops the run fields it does not know, and an upgraded worker refuses such a job before it spends (trigger-skew).` : `A receiver that stays older than the workers drops the run fields it does not know, and an upgraded worker refuses such a job before it spends (trigger-skew): move the receivers in the same window.`);
  lines.push("The job image is not part of this: the release's image goes first, since a newer worker settles a capped job on an older image at the floor (an overcharge, never an undercharge).");
  if (isRelease(plan.latest) && compareRelease(plan.latest, to) > 0) lines.push(`${plan.latest} is the newest published release; preview that one from ${host}'s page to go there instead.`);
  const last = plan.last && plan.last.state !== "applied" ? lastWords(plan.last) : null;
  if (last) lines.push(last);
  lines.push(plan.undo ? "Undo is not offered for this: upgrading again is the way forward." : `Undo puts back exactly the versions this replaces (${plan.packages.find((p) => p.name === WORKER_PACKAGE)?.from}). Money already spent stays spent.`);
  return lines;
}

/** `more` after what the preview says is done, which is its first four lines: before what it cannot undo. */
const afterFacts = (lines, more) => [...lines.slice(0, 4), ...more, ...lines.slice(4)];
/** The operations that stop the worker, and with it what waits on it for an answer. */
const STOPS_WORKER = Object.freeze(["host-restart", "host-backup", "host-restore"]);

/**
 * The upgrade's preview: the host's plan in words, refused where the host refuses, where a loose entry would make the
 * install untrustworthy (`unsafe-entry`, said the #1354 way), and where a body asks to go back that is not Undo's, or
 * Undo's that is not a going back. The ticket binds the plan's digest; the payload carries the worker's from and to,
 * for the Undo and the done line.
 */
async function upgradePreview(req, got, ctx) {
  const host = req.host;
  const to = req.input.version;
  if (got?.state === "unchanged") return { unchanged: hostReasonWords(got.reason, { host, op: "upgrade" }) };
  if (got?.state === "refused" && got.reason === "unsafe-entry") return { refusal: upgradeLooseWords(host, got.plan?.loose ?? null), status: 409 };
  if (got?.state === "refused" && got.reason === "unsupported") return { refusal: `${host}'s worker${got.version ? ` (version ${got.version})` : ""} cannot upgrade itself from the console: it is from before Upgrade, or runs on Windows. Nothing was changed.`, status: 409 };
  if (got?.transport === "child" || got?.state !== "planned" || !got.plan || !got.digest) {
    return refusalOf(got?.reason, hostReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op: "upgrade" }), got?.reason === "host-did-not-answer" ? 504 : 409);
  }
  // A going back is Undo's alone, and Undo's is a going back alone: the host allows a downgrade only to the versions its
  // last upgrade replaced, and this console only from the banner's Undo.
  if (got.plan.undo && !req.undo) return { refusal: `${to} is older than what ${host} runs. Going back is only the Undo of the upgrade that replaced it, from its banner. Nothing was changed.`, status: 409 };
  if (!got.plan.undo && req.undo) return { refusal: `There is no upgrade of ${host} to put back to ${to}. Nothing was changed.`, status: 409 };
  const own = got.plan.undo ? ownPasswordsBefore({ joinLines: ctx.a.joinLines ?? null, host, to, rows: await Promise.resolve().then(() => ctx.a.fleetUpgrade?.rows() ?? null).catch(() => null) }) : null;
  if (own?.refusal) return { ...own, status: 409 };
  let facts = null;
  try { facts = typeof ctx.a.upgradeFacts === "function" ? await ctx.a.upgradeFacts() : null; } catch { facts = null; }
  const from = got.plan.packages.find((p) => p.name === WORKER_PACKAGE)?.from ?? null;
  return {
    target: host,
    payload: { transport: "queue", host, op: "upgrade", input: req.input, digest: got.digest, undo: got.plan.undo, from, to },
    beforeDigest: got.digest,
    afterDigest: sha({ host, op: "upgrade", input: req.input }),
    summary: afterFacts(upgradeLines(host, got.plan, { to, consoleVersion: facts?.consoleVersion ?? null, hosts: facts?.hosts ?? null }), [...(own?.line ? [own.line] : []), ...await pausedCloseOf(ctx, host)]),
    danger: true,
  };
}

const CHECK_WORDS = Object.freeze({ passing: "pi-dispatch's checks on it pass", failing: "pi-dispatch's checks on it fail: the bump pull request lists what broke", pending: "pi-dispatch's checks on it are still running", unknown: "whether pi-dispatch's checks on it pass is not known" });
const PI_ENDING_WORDS = Object.freeze({ updated: (l) => `updated pi from ${l.before} to ${l.after}`, unchanged: (l) => `left pi at ${l.after ?? l.before ?? "the same version"}`, failed: () => "failed, and pi stayed as it was", "timed-out": () => "was stopped at its bound", stopped: () => "was stopped when the worker stopped" });

/** A pi update's preview: which pi, what is newer, pi-dispatch's checks on it, and that no job changes. */
function piUpdateLines(host, plan, now) {
  const newer = plan.newest !== null && plan.installed !== null && plan.newest !== plan.installed;
  return [
    `Update pi on ${host}`,
    `${host}'s worker runs pi update --all for the pi its account runs as its own${plan.installed ? `, now ${plan.installed}` : " (its version could not be read)"}: pi and every package it has installed, from the registry, as that account. It stops the update at ${plural(Math.round(plan.boundSec / 60), "minute")} if it has not finished.`,
    plan.newest === null ? "Its last look found no newest version to compare, so what it moves to is not known before it runs." : newer ? `The newest pi its last look found is ${plan.newest}${plan.checks ? `, and ${CHECK_WORDS[plan.checks] ?? CHECK_WORDS.unknown}` : ""}.` : `Its last look found ${plan.newest} newest, which it already runs; packages with a newer version are still updated.`,
    ...(plan.tested ? [`pi-dispatch is tested with pi ${plan.tested}.`] : []),
    "No job changes: every job runs the pi of its image, never this one, so a running job ends on the pi it started with. This changes the pi that /dispatch and a chat start on this machine, and what the next Import pi packages copies; jobs go on loading the staged packages until a person adopts a newer version on Updates.",
    ...(plan.last ? [`The last update asked here ${ageText(Math.max(0, now - plan.last.at))} ago ${(PI_ENDING_WORDS[plan.last.state] ?? PI_ENDING_WORDS.failed)(plan.last)}.`] : []),
    ...(plan.running ? ["An update is going there now: confirming starts no second one."] : []),
    "An update is not taken back from this page: pi keeps no copy of the version it replaced.",
  ];
}

const CANARY_ENDING_WORDS = Object.freeze({ completed: "every replay completed", partial: "not every replay completed: their runs say why, and a full limit, a pause window or a machine without room ends a canary early", refused: "refused before it paid", failed: "a replay failed: its run says why", "timed-out": "was stopped at its bound", stopped: "was stopped when the worker stopped, and gave the lease back" });
const CANARY_REASON_WORDS = Object.freeze({ busy: "another canary held the lease", "jobs-active": "jobs were running", paused: "the queue was paused", "no-sources": "it found no run to replay", stopped: "it was stopped", image: "the job image lacks what a canary needs", credential: "the provider key was missing", venue: "this deployment cannot run one", source: "a kept run could not be replayed", window: "a pause window was on", room: "the machine had no room for a replay", limit: "a limit had no room for a replay", limits: "the limits could not be read", other: "for a reason this page has no words for" });

/** A canary's preview: what it replays, what it holds, that it holds every start on the fleet, and how the last one ended. */
function canaryLines(host, plan, now) {
  const runs = Math.min(plan.count, plan.sources);
  const last = plan.last;
  return [
    `Run a canary of ${plan.model} for ${plan.role} on ${host}`,
    `${host}'s worker replays the ${plural(runs, "newest completed run")} of flow ${plan.flow} under role ${plan.role} it kept${plan.sources < plan.count ? ` (it can replay ${plan.sources}, fewer than the ${plan.count} asked)` : ""}, each in a fresh workspace with ${plan.model} in that role, one at a time. The role map is not changed.`,
    `Each replay holds 1 job slot and at most ${usd(plan.shareMicros)}; together at most ${usd(plan.capMicros)}, the cap. It counts in the limits of the run's own repository, project and models, and a full one ends the canary.`,
    `While it runs it holds every start on the whole fleet (the deployment's canary lease), and it refuses to start while any job runs. It stops at ${plural(plan.boundMin, "minute")} if it has not finished, as each replay stops at 30.`,
    "If its worker stops or restarts, the canary stops its replay's container and gives the lease back before the worker goes.",
    "Its replays show on this page as each one finishes; completion is the recorded outcome, not a judgement of quality.",
    ...(last ? [`The last canary asked there (${last.model} for ${last.role}, flow ${last.flow}) ${ageText(Math.max(0, now - last.at))} ago ${CANARY_ENDING_WORDS[last.state] ?? "ended"}${last.state === "refused" && last.reason ? `: ${CANARY_REASON_WORDS[last.reason] ?? CANARY_REASON_WORDS.other}` : ""}.`] : []),
    ...(plan.running ? ["A canary is going there now: confirming starts no second one."] : []),
  ];
}

/**
 * The staged packages a pi update would move on its host, each newer version with its canary's verdict where one ran
 * (the Updates page's own rows); empty where the page's facts could not be read.
 */
async function packageCanaryLines(ctx) {
  let facts = null;
  try { facts = await ctx.a.updates?.read?.(); } catch { facts = null; }
  const rows = Array.isArray(facts?.packages) ? facts.packages.filter((p) => typeof p?.newest === "string" && p.newest !== p.version) : [];
  if (rows.length === 0) return [];
  const verdict = (p) => (p.state === "canary-completed" ? "its canary completed" : p.state === "canary-failed" ? "its canary failed" : "no canary of it has run");
  return [`Staged packages with a newer version, which the machine's own pi may move to: ${rows.slice(0, 8).map((p) => `${p.name} ${p.newest} (${verdict(p)})`).join(", ")}${rows.length > 8 ? ` and ${rows.length - 8} more` : ""}.`];
}

function byOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return /^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) ? name : "console";
}

export const HOST_ACTIONS = HOST_ACTION_NAMES.map((name) => ({
  // Issue #1293 (PR 6c): a canary is paid: the confirm says so and its reserve, and never a danger confirm besides.
  name, kind: name, paid: name === "host-canary", bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const req = requestOf(name, body);
    if (req.refusal) return req;
    const op = OP_OF[name];
    const got = await ctx.a.hostRequests.askHost({ host: req.host, op, phase: "plan", input: req.input, by: byOf(ctx) });
    if (name === "host-upgrade") return upgradePreview(req, got, ctx);
    if (got?.transport === "child") {
      // This console's own host, whose worker cannot answer a queue: the setup child, its grant and its private preview.
      if (!ctx.a.setup) return { refusal: hostReasonWords("host-takes-no-requests", { host: req.host }), status: 409 };
      const out = await ctx.a.setup.preview(got.operation, {}, { session: ctx.session, signal: ctx.signal });
      if (out?.refusal) return out;
      if (out?.unchanged) return out;
      const title = name === "host-restart" ? `Restart the worker on ${req.host} now` : out.summary?.[0];
      return { ...out, payload: { ...out.payload, transport: "child", operation: got.operation, host: req.host, op }, target: req.host, beforeDigest: sha({ host: req.host, op, child: got.operation }), afterDigest: sha({ host: req.host, op, input: req.input }), danger: name === "host-restart" || name === "receiver-restart", summary: [title, `${req.host}'s worker cannot take a request now, so this console's setup child does it here, as Set up does.`, ...(out.summary ?? []).slice(1)] };
    }
    if (got?.state === "unchanged" && got.reason === "running" && RUNNING_WORDS[name]) return { unchanged: RUNNING_WORDS[name](req.host) };
    if (got?.state === "unchanged") return { unchanged: hostReasonWords(got.reason, { host: req.host, op }) };
    if (got?.state !== "planned" || !got.plan || !got.digest) {
      return refusalOf(got?.reason, hostReasonWords(got?.reason ?? "unavailable", { host: req.host, version: got?.version ?? null, op }), got?.reason === "host-did-not-answer" ? 504 : 409);
    }
    if (name === "egress-start" && got.plan.running) return { unchanged: hostReasonWords("already-running", { host: req.host }) };
    if (name === "host-import-pi" && got.plan.running) return { unchanged: `An import is already going on ${req.host}; its staged packages show on Connections when it finishes.` };
    const at = typeof ctx.now === "function" ? ctx.now() : Date.now();
    // Issue #1322 (PR 11): whether the host is this console's own, which a backup stops too.
    let self = false;
    try { self = (name === "host-backup" || name === "host-restore") && ctx.a.hostRequests.self?.() === req.host; } catch { self = false; }
    const summary = name === "host-backup" ? backupLines(req.host, got.plan, { self, now: at }) : name === "host-restore" ? restoreLines(req.host, got.plan, { self, now: at }) : planLines(name, req.host, got.plan, at);
    // Issue #1293 (PR 6c): the staged packages a pi update may move, with their canaries' verdicts, before its last line.
    if (name === "host-pi-update") summary.splice(summary.length - 1, 0, ...(await packageCanaryLines(ctx)));
    if (STOPS_WORKER.includes(name)) summary.splice(2, 0, ...(await pausedCloseOf(ctx, req.host)));
    return {
      // A canary's reserve: the cap across its replays, each holding its share (`reserveText`'s canary words).
      ...(name === "host-canary" ? { reserve: { canary: true, dollarsMicros: got.plan.capMicros, shareMicros: got.plan.shareMicros, runs: Math.min(got.plan.count, got.plan.sources) } } : {}),
      target: req.host,
      payload: { transport: "queue", host: req.host, op, input: req.input, digest: got.digest },
      beforeDigest: got.digest,
      afterDigest: sha({ host: req.host, op, input: req.input }),
      summary,
      // An import that stages code loading in every job is a widening. A removal is a danger confirm by its write rule, and so
      // is a restore; a backup that interrupts the running jobs is one by its preview (issue #1322 PR 11).
      danger: name === "receiver-restart" || (name === "host-restart" && req.input.mode === "now") || (name === "host-import-pi" && got.plan.extensions.length + got.plan.extensionsMore + got.plan.packages.length + got.plan.packagesMore > 0) || name === "host-restore" || (name === "host-backup" && req.input.jobs === "interrupt" && got.plan.jobs.length + got.plan.jobsMore > 0),
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    if (p.transport === "child") {
      const out = await ctx.a.setup.apply(p.operation, entry, { session: ctx.session });
      if (out?.ok) ctx.a.hostRequests.note?.({ host: p.host, op: p.op });
      return out;
    }
    const got = await ctx.a.hostRequests.askHost({ host: p.host, op: p.op, phase: "apply", input: p.input, expected: p.digest, by: byOf(ctx) });
    // A removal answers each container's outcome: said per container, whether it removed them all or not.
    if (name === "host-leftover-remove" && Array.isArray(got?.plan?.leftovers) && ["applied", "partial", "refused"].includes(got.state) && got.reason !== "plan-stale") {
      const done = leftoverOutcomes(p.host, got.plan.leftovers);
      if (got.state === "applied") return { ok: true, state: "applied", host: p.host, op: p.op, removed: got.plan.leftovers.map((r) => r.name) };
      return { invalid: done, ...(got.state === "partial" ? { partial: true } : {}) };
    }
    if (got?.state === "applied") return { ok: true, state: "applied", host: p.host, op: p.op };
    // Another one, confirmed since the preview, is said as what it is, as a preview says it.
    if (got?.reason === "running" && RUNNING_WORDS[name]) return { invalid: RUNNING_WORDS[name](p.host) };
    const words = hostReasonWords(got?.reason ?? "unavailable", { host: p.host, version: got?.version ?? null, op: p.op });
    if (got?.state === "partial" || got?.state === "unknown") return { invalid: got.reason === "host-did-not-answer" ? `${p.host}'s worker did not answer in time, so whether it acted is not known; the request expires two minutes after it was asked. Look again on its page.` : words, partial: true };
    return { invalid: words };
  },
}));

/** What a run already going says, for the operations a person may start twice. */
const RUNNING_WORDS = Object.freeze({
  "host-pi-update": (host) => `An update of pi is already going on ${host}; Updates shows what changed when it finishes.`,
  "host-canary": (host) => `A canary is already going on ${host}; its replays show on Models as each one finishes.`,
});

const OUTCOME_WORDS = Object.freeze({ removed: "removed", held: "left alone: a job took it since the preview", running: "not removed: its runtime would not remove it", unknown: "not known: its runtime did not answer" });
/** What a removal did, per container. */
function leftoverOutcomes(host, rows) {
  return `On ${host}: ${rows.map((r) => `${r.name} ${OUTCOME_WORDS[r.outcome] ?? "not known"}`).join("; ")}. Look again on its page.`;
}

const upgradeUndo = (out) => (out?.payload?.undo ? "This is the way back already; upgrading again is the way forward." : `Upgrade ${out?.target ?? "the machine"} back to ${out?.payload?.from ?? "the versions it replaced"}`);
const DOCTOR_UNDO = "Doctor changes nothing on the machine, so there is nothing to put back; a later run replaces its result.";
const RESTART_UNDO = "A restart cannot be taken back. Jobs it interrupted are not started again by this console; a durable run recovers on its own.";
export const HOST_WRITE_RULES = Object.freeze({
  "host-doctor": { fields: ["host"], danger: false, undo: () => DOCTOR_UNDO, inverse: () => null, confirmLabel: () => "Run doctor", done: (out) => `Started doctor on ${out.target}; its result shows here when it publishes` },
  "host-restart": { fields: ["host", "mode", "deadlineMin"], danger: false, undo: () => RESTART_UNDO, inverse: () => null, confirmLabel: (out) => (out.danger ? "Restart now" : "Restart when its jobs finish"), done: (out) => `Asked ${out.target}'s worker to restart; Fleet shows it back when its start time changes` },
  "receiver-restart": { fields: ["host"], danger: true, undo: () => "A restart cannot be taken back.", inverse: () => null, confirmLabel: () => "Restart the receiver", done: (out) => `${out.target}'s service manager restarted the receiver. Connections shows its beat once it is back; one that stops again at boot drops off the list.` },
  "host-upgrade": { fields: ["host", "version", "undo"], danger: true, undo: upgradeUndo, inverse: (out) => (out?.payload?.undo || !out?.payload?.from ? null : { action: "host-upgrade", body: { host: out.target, version: out.payload.from, undo: true } }), confirmLabel: (out) => (out?.payload?.undo ? "Put it back" : "Upgrade"), done: (out) => (out?.payload?.undo ? `Asked ${out.target}'s worker to put back ${out.payload.to}: it installs, checks, restarts its receiver and then itself once its jobs finish. Fleet shows ${out.payload.to} when it is back.` : `Asked ${out.target}'s worker to upgrade to ${out?.payload?.to}: it installs, checks, restarts its receiver and then itself once its jobs finish. Fleet shows ${out?.payload?.to} when it is back; if it does not come back, preview the upgrade again to see how it ended.`) },
  "egress-start": { fields: ["host"], danger: false, undo: () => "Stopping the proxy is left to the machine: this page cannot tell that no job still needs it.", inverse: () => null, confirmLabel: () => "Start the proxy", done: (out) => `Started the egress proxy on ${out.target}` },
  "host-leftover-remove": { fields: ["host", "name", "all"], danger: true, undo: () => "A removed container cannot be brought back; what ran in it ended with it.", inverse: () => null, confirmLabel: (out) => (out.payload?.input?.all ? "Remove them" : "Remove it"), done: (out) => (out.payload?.input?.all ? `Removed the leftovers on ${out.target}; the machine budget gives their room back within seconds` : `Removed ${out.payload?.input?.name ?? "the leftover"} on ${out.target}; the machine budget gives its room back within seconds`) },
  "host-pi-update": { fields: ["host"], danger: false, undo: () => "An update is not taken back from this page: pi keeps no copy of the version it replaced.", inverse: () => null, confirmLabel: () => "Update pi", done: (out) => `Started pi update on ${out.target}; Updates shows what changed when it finishes` },
  "host-canary": { fields: ["host", "role", "model", "flow", "count", "capUsd"], danger: false, undo: () => "Money a replay spent stays spent. The role map is not changed, so there is nothing to put back.", inverse: () => null, confirmLabel: (out) => (Number.isSafeInteger(out.reserve?.dollarsMicros) ? `Run the canary for up to ${usd(out.reserve.dollarsMicros)}` : "Run the canary (reserve unknown)"), done: (out) => `Started a canary on ${out.target}; its replays show on Models as each one finishes` },
  // Issue #1322 (PR 11): a backup copies and changes nothing it copies; a restore puts a host's state back and is not
  // taken back here. Both stop the host's services while they run, so both say when the host's card shows the ending.
  "host-backup": { fields: ["host", "jobs", "sessions"], danger: false, undo: () => "A backup changes nothing it copies, so there is nothing to put back. A backup folder is removed on the machine.", inverse: () => null, confirmLabel: (out) => (out.danger ? "Back up now, interrupting the jobs" : "Back up now"), done: (out) => `Asked ${out.target}'s worker to back up. Its services stop while it copies; its Backup card says how it ended once they are back` },
  "host-restore": { fields: ["host", "backup", "jobs"], danger: true, undo: () => "A restore is not taken back from this page: Back up now first to keep what is there now.", inverse: () => null, confirmLabel: () => "Restore", done: (out) => `Asked ${out.target}'s worker to restore ${out.payload?.input?.backup ?? "the backup"}. Its services stop while it puts the files back; its Backup card says how it ended once they are back` },
  "host-import-pi": { fields: ["host"], danger: false, undo: () => "The import replaces the overlay's copy each time; to change what jobs load, change the machine's own pi setup and import again.", inverse: () => null, confirmLabel: () => "Import", done: (out) => `Started the import on ${out.target}; its staged packages show on Connections when it finishes` },
});
