/**
 * Back up now and Restore in words (issue #1322 and #1293 PR 11, `REQ-OPERATOR-CONSOLE-ACTIONS`, `REQ-BACKUP-RESTORE`):
 * a host's plan for either as the preview says it, and a run's ending as the Backup card says it. A leaf, so the action
 * module and the Updates page's card read one set of words. Every fact here is a closed word, a count, a time or an id the
 * host's own contract allows (`setup-contract.mjs` `backupPlanOk`, `backup-record.mjs`): nothing in them is a path, a
 * message or a job's text.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { BACKUP_ENDING_REASONS, BACKUP_LIMITS, BACKUP_RUN_STATES } from "@edgehero/pi-dispatch/setup-contract";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { FORGE_LABELS } from "../words.mjs";
import { html } from "./html.mjs";
import { ageText, timeHtml } from "./panels/common.mjs";
import { plural } from "../words.mjs";

/** What each writer is, as a person reads it. */
export const BACKUP_WRITER_WORDS = Object.freeze({ worker: "the worker", receiver: "the receiver", "receiver-container": "the receiver container", console: "the console", "sandbox-gateway": "the sandbox gateway" });
/** What each secret store holds, as a person reads it. */
export const BACKUP_SECRET_WORDS = Object.freeze({ env: "the .env", "subscription-auth": "the subscription sign-ins", "mcp-auth": "the sign-ins to MCP servers", "agent-auth": "the sign-in of Google's own agent for jobs", "host-seal-key": "the host's seal key", "console-tokens": "the console's sign-in tokens", "forge-keys": "the forge keys", "valkey-env": "Valkey's password" });
/** How a run ended, by its state and reason: what happened and what to do, never a command's message. */
export const BACKUP_ENDING_WORDS = Object.freeze({
  usage: "the command was not asked as it takes it",
  cancelled: "nobody confirmed it",
  "folder-not-empty": "its folder already held something",
  "folder-unusable": "its folder could not be used",
  "folder-in-store": "the folder for backups lies inside a folder a backup copies",
  "env-unsafe": "the deployment's .env could not be read as its services read it",
  "setup-busy": "an upgrade, a pi update or a setup step held the deployment then",
  "unsafe-deployment": "another account can change the deployment folder, so its setup lock could not be taken",
  "valkey-unknown": "whether the host runs the deployment's Valkey could not be told",
  "valkey-absent": "the backup holds a Valkey volume, and the host runs no Valkey of this deployment",
  "jobs-unread": "which jobs ran could not be read",
  "jobs-running": "jobs ran and nothing said to wait for them or interrupt them",
  "drain-failed": "the host's queues could not be paused",
  "drain-timeout": "its jobs were still running when the wait ran out",
  "writer-system-unit": "a writer runs as a system service, which it never stops",
  "writer-unknown": "whether a writer ran could not be read from its service manager",
  "writer-did-not-stop": "a writer did not stop",
  "writers-running": "a writer someone runs by hand was still running",
  "valkey-did-not-stop": "the deployment's Valkey did not stop",
  "valkey-volume-busy": "another container still had Valkey's volume",
  "archive-failed": "Valkey's volume could not be archived",
  "copy-failed": "a file could not be copied",
  "start-failed": "not everything started again: start the rest on the host",
  "backup-unreadable": "the backup's manifest could not be read",
  "backup-newer": "a newer pi-dispatch wrote the backup",
  "backup-unsafe": "the backup's manifest names a file outside its folder",
  "checksum-mismatch": "a file of the backup no longer matches its manifest",
  "restore-failed": "putting the files back failed part way: restore it again before starting anything",
  "doctor-failed": "everything was put back and started, and doctor did not pass: Fleet says what it found",
  "not-started": "its service manager never started it",
  interrupted: "its process went away, or it ran past its deadline, before it said how it ended: look on the host",
  // The security review of PR 11: a target folder that is there already, and a manifest that changed since the preview.
  "folder-exists": "its folder was there already, so nothing was written into it",
  "manifest-changed": "the backup's manifest changed after the preview, so nothing was put back: preview it again",
  // PR 10's other safety refusals.
  "folder-unsafe": "its folder, or one above it, is not this account's own",
  "entry-unsafe": "a file of the backup is a link, not a plain file, or another account's",
  "entry-changed": "a file of the backup changed after it was checked, so nothing more was put back: restore again from a backup you trust",
  "key-path-refused": "the backup would put a forge key where no .env names a key path",
  "tokens-unreadable": "the console's tokens file could not be read, so which tokens were revoked since could not be told",
});
if (Object.keys(BACKUP_ENDING_WORDS).sort().join() !== [...BACKUP_ENDING_REASONS].sort().join()) throw new Error("a backup's ending has no sentence");
const STATE_WORDS = Object.freeze({ starting: "is starting", running: "is running", completed: "completed", refused: "was refused", failed: "failed", unknown: "ended in a way not known" });
if (Object.keys(STATE_WORDS).sort().join() !== [...BACKUP_RUN_STATES].sort().join()) throw new Error("a backup's state has no words");

/** A size in bytes, rounded for a person. */
export function sizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "an unknown size";
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n >= 10 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

/** A run's deadline in hours and minutes, as a person reads it. */
const deadlineText = () => {
  const minutes = Math.round(BACKUP_LIMITS.deadlineMs / 60_000);
  const hours = Math.floor(minutes / 60);
  return [hours > 0 ? plural(hours, "hour") : null, minutes % 60 > 0 ? plural(minutes % 60, "minute") : null].filter(Boolean).join(" ");
};
const deadlineLine = () => `It stops at its deadline, ${deadlineText()} after it starts, and starts everything again if it gets that far.`;
const listText = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const jobsText = (jobs, more) => `${jobs.map((j) => `${j.id} (${ageText(j.ageSec * 1000)})`).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
const dateText = (ms) => (Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC` : "an unknown time");

/**
 * How a host's last backup or restore is or ended, in a sentence: what, which backup, how, when, and for how long. `{ before, at,
 * after }`, the instant apart, since a page draws it as a time and a preview says it in words.
 */
function lastRunParts(last) {
  const what = last.op === "restore" ? `The last restore${last.backup ? `, of ${last.backup},` : ""}` : `The last backup${last.backup ? `, ${last.backup},` : ""}`;
  const how = STATE_WORDS[last.state] ?? "ended";
  // An interruption the command itself recorded started everything it had stopped again; one judged from outside did not say.
  const why = last.reason === "interrupted" && last.state !== "unknown" ? ": it was stopped (a signal or its deadline) and started everything it had stopped again" : last.reason ? `: ${BACKUP_ENDING_WORDS[last.reason] ?? "for a reason not known here"}` : "";
  const ended = Number.isFinite(last.endedAt);
  const at = ended ? last.endedAt : Number.isFinite(last.at) ? last.at : null;
  const stopped = Number.isSafeInteger(last.stoppedSec) ? ` The services were stopped for ${plural(last.stoppedSec, "second")}.` : "";
  const count = last.op === "backup" && last.state === "completed" && Number.isSafeInteger(last.entries) ? ` It holds ${plural(last.entries, "entry", "entries")}.` : "";
  const nothing = last.state === "refused" ? " Nothing changed." : "";
  return { before: `${what} ${how}${at === null ? "" : ended ? " " : ", asked "}`, at, after: `${why}.${nothing}${stopped}${count}` };
}

/** The sentence in words, for a preview: it is read once, with the bar it stands in. */
export function lastRunText(last, now) {
  if (!last) return null;
  const { before, at, after } = lastRunParts(last);
  return `${before}${at === null ? "" : `${ageText(Math.max(0, now - at))} ago`}${after}`;
}

/** The sentence on the Backup card, its instant as every page says one (issue #1325). */
export function lastRunHtml(last, now) {
  const { before, at, after } = lastRunParts(last);
  return html`${before}${at === null ? null : timeHtml(at, now)}${after}`;
}

/** What stops, and the console's own line where this console is one of them. */
function stopLines(host, plan, { self = false } = {}) {
  const writers = plan.writers.map((w) => BACKUP_WRITER_WORDS[w] ?? w);
  const lines = [writers.length > 0 ? `On ${host} it stops ${listText(writers)}, sees each one stopped, and starts them again in reverse once it is done.` : `No writer runs on ${host} now, so nothing of the deployment's services stops there.`];
  if (plan.writers.includes("console")) {
    lines.push(self ? `This console runs on ${host}, so it stops with them: this page loses its connection while the services are stopped, and comes back when the console starts again. Reload it then to read how it ended on the Backup card.` : `The console service on ${host} stops with them and starts again after.`);
  }
  return lines;
}

/** What is done with the running jobs: a wait, with the shared queue paused, or an interruption. */
function jobLines(host, plan) {
  const running = plan.jobs.length + plan.jobsMore;
  if (running === 0) return [`${host}'s worker runs no job now.`];
  if (plan.mode === "drain") return [`${host}'s worker runs ${plural(running, "job")} now: ${jobsText(plan.jobs, plan.jobsMore)}. It waits up to ${plural(plan.drainMin, "minute")} for them first, with the shared queue paused, so no host starts a new job from it until everything has started again; past that it stops nothing and the run is refused.`];
  return [`It interrupts the ${plural(running, "job")} ${host}'s worker runs now, as a stop does: ${jobsText(plan.jobs, plan.jobsMore)}. A durable run recovers on its own; any other ends, and may need a re-run.`];
}

const MANAGER_WORDS = Object.freeze({ systemd: "a transient systemd unit of its own", launchd: "a launchd job of its own" });

/** Back up now's preview: what stops, the jobs, what it copies and keeps secret, where it goes, and the last one. */
export function backupLines(host, plan, { self = false, now = Date.now() } = {}) {
  const secret = plan.secret.map((s) => BACKUP_SECRET_WORDS[s] ?? s);
  return [
    `Back up ${host} now`,
    `${host}'s worker starts this deployment's own backup there as ${MANAGER_WORDS[plan.manager] ?? "a run of its own"}, which keeps running while the worker is stopped.`,
    ...stopLines(host, plan, { self }),
    ...jobLines(host, plan),
    plan.scope === "full" ? `${host} runs the deployment's Valkey (${plan.valkey === "podman" ? "Podman" : "Docker"}), so the backup is the full set: Valkey is stopped too while its volume is archived.` : `${host} does not run the deployment's Valkey, so it backs up its own files only; the host that runs Valkey takes the volume. Each host backs up its own files.`,
    `It copies ${plural(plan.entries, "file")} (${sizeText(plan.bytes)})${plan.scope === "full" ? " and the volume" : ""}, each with its time kept and its checksum in the manifest, ${plan.sessions ? "the sessions and checkpoints included" : "the sessions and checkpoints left out"}. The services stay stopped while it copies${plan.last?.op === "backup" && Number.isSafeInteger(plan.last.stoppedSec) ? `: the last backup kept them stopped for ${plural(plan.last.stoppedSec, "second")}` : ", for as long as that size takes"}.`,
    secret.length > 0 ? `Secret, to keep encrypted and never in a repository: ${listText(secret)}.` : "No entry it copies holds a secret.",
    `It writes a new folder, named for the time it starts, under the folder ${host}'s PI_BACKUP_DIR names${plan.backups > 0 ? `, beside the ${plural(plan.backups, "backup")} there` : ""}. Keep that folder private: it holds this deployment's secrets and its run history.`,
    deadlineLine(),
    ...(plan.last ? [lastRunText(plan.last, now)] : []),
    "A backup changes nothing it copies; the Backup card shows how it ended once the worker is back.",
  ];
}

const ONE_SHOT_TYPE = Object.freeze({ issue: "issue", pull_request: "pull request", comment: "comment", label: "label", cron: "cron", watch: "watch", after_merge: "after-merge" });
const WINDOW_WORDS = Object.freeze({ day: "the day's", week: "the week's", month: "the month's" });

/** Restore's preview: the backup, what it brings back (restore --check's list), what stops, and that it is not undone here. */
export function restoreLines(host, plan, { self = false, now = Date.now() } = {}) {
  const oneShots = plan.oneShots.map((o) => `${ONE_SHOT_TYPE[o.type] ?? "a"} trigger${o.number !== null ? ` on #${o.number}` : ""}${o.flow ? ` (flow ${o.flow})` : ""}`);
  const lines = [
    `Restore ${host} from ${plan.backup}`,
    `${host}'s worker starts this deployment's own restore there as ${MANAGER_WORDS[plan.manager] ?? "a run of its own"}: the backup of ${dateText(plan.at)}${plan.release ? `, written by pi-dispatch ${plan.release}` : ""}${plan.from ? ` on ${plan.from}` : ""}, ${plural(plan.entries, "entry", "entries")} (${sizeText(plan.bytes)}), every checksum matching its manifest.`,
    plan.volume ? (plan.valkey ? `It puts back the Valkey volume too: the queue, the spend counters and the wait list return to that time.` : `It holds a Valkey volume.`) : "It holds files only, no Valkey volume.",
    ...(plan.from && !plan.sameHost ? [`It was taken on ${plan.from}, so ${host} keeps its own seal key: what the console sealed to ${plan.from} stays sealed to it.`] : []),
    oneShots.length > 0 ? `One-shots that fire again, spent now and not in the backup: ${listText(oneShots)}${plan.oneShotsMore > 0 ? ` and ${plan.oneShotsMore} more` : ""}. Each fires on its next event: change or delete its automation on its page after the restore unless a second run is wanted.` : "No one-shot fires again.",
    // Issue #1359: what a person switched off since, which the restore leaves off.
    ...(Array.isArray(plan.staysOff) ? [`Automations that stay switched off, off here now and on in the backup: ${listText(plan.staysOff.map((t) => automationName(t, t.row - 1)))}${plan.staysOffMore > 0 ? ` and ${plan.staysOffMore} more` : ""}. Switch one on after the restore, on its page, if it should start runs again.`] : []),
    ...(Array.isArray(plan.offUnmatched) ? [`Automations that are off here now and could not be told for certain in the backup, newer than it or changed since: ${listText(plan.offUnmatched.map((t) => automationName(t, t.row - 1)))}${plan.offUnmatchedMore > 0 ? ` and ${plan.offUnmatchedMore} more` : ""}. Where the backup has one under another event, name or row, it comes back on: look at Automations after the restore.`] : []),
    // Issue #1309: what the backup's triggers.json and projects.json start by themselves and the files here do not.
    ...(Array.isArray(plan.followUps) ? [`Follow-ups that start again by themselves, each a paid run, off here now and on in the backup: ${listText(plan.followUps.map((f) => `${f.name !== undefined ? `${f.name}, ` : ""}row ${f.row}${f.flow ? `, flow ${f.flow}` : ""} on ${FORGE_LABELS[f.forge] ?? f.forge}`))}${plan.followUpsMore > 0 ? ` and ${plan.followUpsMore} more` : ""}. Turn them off again after the restore, on the automation's page or in the project's Settings.`] : []),
    plan.windows.length > 0 ? `Spend windows that under-count once its counters are back: ${listText(plan.windows.map((w) => `${WINDOW_WORDS[w.window] ?? w.window} by at least $${formatMicros(w.shortMicros)}`))}. Until each window ends, its cap lets that much more through.` : plan.notes.includes("no-counters") ? "The backup recorded no spend counters, so the windows are not judged." : "No spend window under-counts that this host's records show.",
    plan.held.length > 0 ? `Held jobs that come back, held in the backup and not now: ${plan.held.join(", ")}${plan.heldMore > 0 ? ` and ${plan.heldMore} more` : ""}.${plan.notes.includes("wait-list-unread") ? " The wait list now could not be read, so every held job of the backup is listed." : ""}` : "No held job comes back.",
    plan.newer > 0 ? `${plural(plan.newer, "run record")} newer than the backup ${plan.newer === 1 ? "stays" : "stay"} as ${plan.newer === 1 ? "it is" : "they are"}.` : "No run record is newer than the backup.",
    // The security review of PR 11: sign-in tokens the backup holds and this console has revoked since stay revoked.
    ...(plan.revoked.length + plan.revokedMore > 0 ? [`Console sign-in tokens the backup holds and that were revoked since stay revoked: ${plan.revokedMore > 0 ? `${plan.revoked.map((t) => `${t.name} (${t.role})`).join(", ")} and ${plan.revokedMore} more` : listText(plan.revoked.map((t) => `${t.name} (${t.role})`))}. Whoever held them does not get back in.`] : []),
    // Issue #1606: both copies of the count come back as they were that day.
    ...(plan.planCredits > 0 ? [`The API credit that comes with a plan closes for ${plural(plan.planCredits, "login")}: what was spent since the backup is not in it. Set what was spent on the Subscriptions page or with \`pi-dispatch auth credit-count\`, and it opens again.`] : []),
    ...stopLines(host, plan, { self }),
    ...jobLines(host, plan),
    `Then doctor runs there; Fleet shows its result.`,
    ...(plan.last ? [lastRunText(plan.last, now)] : []),
    `The run is bound to this backup's manifest as previewed: if it changes before the restore writes anything, the restore is refused. ${deadlineLine()}`,
    "A restore is not taken back from this page: Back up now first to keep what is there now.",
  ];
  return lines;
}
