/**
 * What a person asks of one machine about itself (issue #1361, `REQ-OPERATOR-CONSOLE-ACTIONS`, `INT-HOST-REQUESTS`): entries of
 * the one action table, each a person's alone (`action-policy.mjs`), previewed, confirmed and audited as every other
 * (`host-actions.mjs` has the pipeline's words). The rules are the machine's own worker's (`worker/src/machine-*.mjs`): this file
 * asks, says the plan in words, and carries the Confirm.
 *
 *   host-rename         the machine takes another name (a danger confirm)
 *   host-name           this console's own machine, which has no name yet, keeps the one it goes by (its setup child writes it)
 *   host-retire         the machine leaves the fleet for good (a danger confirm)
 *   host-jobs-move      the jobs in line for a machine, given to the others, while it stays as it is (issue #1715)
 *   host-retire-gone    the same as host-retire for a machine that is gone, done by this console without it, only while it has no live row
 *   host-image-pull     the official job image of one release
 *   host-proxy-reload   the egress proxy reads its rules and lists again
 *   host-proxy-rules    the rules this release ships, the operator's own lines kept (a danger confirm: it cuts tunnels)
 *   host-log-read       the end of the worker's log, for ten minutes on this console (`hostRequests.serviceLog`)
 *   host-venue-check    doctor's live check of one venue
 *   host-agent-try      the trial of an agent that is not pi, on a stand-in model (issue #1320)
 *   host-metrics-timer  the metrics timer on or off
 *   valkey-listen       the address Valkey listens on besides 127.0.0.1, on its own machine alone and by no request (a danger confirm)
 *
 * Issue #1362, what a person manages on one machine: `host-settings-read` and `host-global-read` (its settings, its global files, kept ten
 * minutes on this console), `host-bundle-try` (one secret bundle's names), `host-updates-look` (the look for newer packages, now) and
 * `host-global-write` (the persona, a skill or the model providers). Connecting a forge carries a secret: `forge-connect.mjs`.
 *
 * THE CONFIRM. Each apply carries `confirm: { at, name }`, made here, at the person's Confirm, and nowhere else. The worker
 * refuses an apply without it. It proves nothing against somebody who can write to Valkey (OQ-063).
 */
import { parseModelEndpoints } from "@edgehero/pi-dispatch/model-endpoints";
import { parsePrivateEndpoints } from "@edgehero/pi-dispatch/private-endpoints";
import { createHash } from "node:crypto";
import { MACHINE_LIMITS, RETIRE_JOBS, UPGRADE_VERSION_RE, hostInputOf, machineName, textDigest } from "@edgehero/pi-dispatch/setup-contract";
import { TRIAL_AGENTS, TRIAL_AGENT_NAMES, TRIAL_FAULTS } from "@edgehero/pi-dispatch/agent-trial-record";
import { QUEUE } from "@edgehero/pi-dispatch/queue";
import { publishRedactor } from "@edgehero/pi-dispatch/doctor-results";
import { globalTextProblem } from "@edgehero/pi-dispatch/machine-manage";
import { hostReasonWords } from "./host-actions.mjs";
import { goneLoginLines, keptLoginLines, readLeavingLogins } from "./login-leaving.mjs";
import { ageText } from "./panels/common.mjs";
import { plural } from "../words.mjs";
import { pausedCloseOf } from "./paused-close.mjs";

const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const askedBy = (ctx) => (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(ctx.session?.name ?? "") ? ctx.session.name : "console");
const nowOf = (ctx) => Number(typeof ctx.now === "function" ? ctx.now() : Date.now());

export const MACHINE_ACTION_OPS = Object.freeze({
  "host-rename": "rename", "host-retire": "retire", "host-image-pull": "image-pull", "host-proxy-reload": "proxy-reload", "host-proxy-rules": "proxy-rules",
  "host-log-read": "service-log", "host-venue-check": "venue-check", "host-agent-try": "agent-try", "host-metrics-timer": "metrics-timer",
  "host-settings-read": "settings-read", "host-bundle-try": "bundle-try", "host-updates-look": "updates-look", "host-global-read": "global-files", "host-global-write": "global-write",
  "host-endpoint-set": "endpoint-set",
});
export const MACHINE_ACTION_NAMES = Object.freeze([...Object.keys(MACHINE_ACTION_OPS), "host-name", "valkey-listen", "host-retire-gone", "host-jobs-move"]);

const VENUES = Object.freeze({ local: "Docker", docker: "Docker", podman: "Podman", openshell: "OpenShell", "openshell-bind": "OpenShell (bind)" });
const venueText = (v) => VENUES[v] ?? v;
const proxiesText = (list) => list.map(venueText).join(" and ");
const jobsText = (jobs, more) => `${jobs.map((j) => `${j.id} (${ageText(j.ageSec * 1000)})`).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;

/** What is still bound to a machine, in a person's words, with what settles each. */
export const BOUND_WORDS = Object.freeze({
  running: ["job runs", "jobs run", "let it finish, or cancel it"],
  queued: ["job is in line for it", "jobs are in line for it", "move or cancel them"],
  pinned: ["job in line may run on it alone", "jobs in line may run on it alone", "cancel it, or let it run there first"],
  retrying: ["lost job waits for it to come back", "lost jobs wait for it to come back", "cancel it, or let it run again"],
  preparing: ["sandbox is being prepared", "sandboxes are being prepared", "let it finish"],
  resident: ["always-on automation runs on it", "always-on automations run on it", "give it another machine in the triggers file"],
  automation: ["automation that is on names it", "automations that are on name it", "switch it off, or change its machine (run.worker) on its page"],
  // Nothing in the console ends one: it goes at its own time, or at the worker's start after the hours were lowered (sandbox-store.mjs).
  sandbox: ["finished run's workspace is kept on it", "finished runs' workspaces are kept on it", "wait until its time is over, or lower the hours a finished run's workspace is kept, in the machine's Settings, and restart its worker; a pinned one stays until its pin is over"],
  recovery: ["run's checkpoint is kept on it", "runs' checkpoints are kept on it", "let it recover, or cancel it"],
  subscription: ["plan is signed in on it", "plans are signed in on it", "take it out on Connections first, then add it where its work goes on"],
  "mcp-sign-in": ["MCP server is signed in from it", "MCP servers are signed in from it", "name another machine in the server's signIn in mcp.json and sign in there, or take the entry out"],
  approval: ["run waits for an approval there", "runs wait for an approval there", "answer it on To do"],
  question: ["question waits for an answer there", "questions wait for an answer there", "answer it on To do"],
  "folder-task": ["task on a folder is open there", "tasks on a folder are open there", "close it first"],
});
export function boundLines(bound) {
  return bound.map(({ what, count, names }) => {
    const [one, many, then] = BOUND_WORDS[what];
    return `${count} ${count === 1 ? one : many}: ${names.join(", ")}${count > names.length ? ` and ${count - names.length} more` : ""}. To settle it: ${then}.`;
  });
}

/** The rows that hold `op`: a retirement waits for the jobs that run, and moves those in line where it was asked to. */
const holding = (op, plan) => (plan?.bound ?? []).filter(({ what }) => op !== "retire" || !(what === "running" || (what === "queued" && plan.jobs === "move")));

const PROXY_BY_HAND = "By hand on that machine: pi-dispatch up says that the file differs, asks before it takes the new one, and keeps yours beside it; then put your own change into the new file.";
const verbOf = Object.freeze({ rename: "renamed", retire: "retired" });

/** What a refusal says, by its closed reason and operation; every other reason has the host operations' own words. */
export function machineReasonWords(reason, { host = "the machine", version = null, op = null, plan = null } = {}) {
  const older = `${host}'s worker${version ? ` (version ${version})` : ""} is from before the console could ask this: upgrade it first. Nothing was changed.`;
  const own = {
    "not-confirmed": `${host}'s worker did not get a Confirm of this moment for this machine, so it did nothing. Check that both clocks are right, then preview it again.`,
    "not-named": `${host} has no name of its own yet (PI_WORKER_NAME), so other machines cannot tell it apart. Give it one first, from a console on that machine itself. Nothing was changed.`,
    "holds-valkey": `${host} holds the Valkey every machine reads, so it is not ${verbOf[op] ?? "changed"} from here. Nothing was changed.`,
    "valkey-unknown": `Whether ${host} holds the fleet's Valkey could not be told just now, and a machine that does is never ${verbOf[op] ?? "changed"}. Nothing was changed; try again.`,
    "machine-bound": `${host} still has work, so it is not ${verbOf[op] ?? "changed"}. ${holding(op, plan).length > 0 ? boundLines(holding(op, plan)).join(" ") : "Look at its page."} Nothing was changed.`,
    "bound-unread": `What still belongs to ${host} could not be read whole just now, so nothing was changed. Try again. If its PI_SANDBOX_DIR is set, that folder has to be there.`,
    "name-taken": "That name is this machine's own already, or another machine still goes by it: one that runs, or one with work that waits for it. Choose another. Nothing was changed.",
    "name-shadowed": `${host}'s service gets its name from somewhere other than the .env in its deployment folder, so a new name there would change nothing. Take PI_WORKER_NAME out of the service's own settings first. Nothing was changed.`,
    "machine-changing": `${host} is being renamed or retired already, or is live again. Wait until its page says it is done. Nothing was changed.`,
    "fleet-upgrading": "An upgrade of the fleet is open, and it counts on every machine it has. Let it finish, or end it on Fleet, and then ask this again. Nothing was changed.",
    "disk-held": `${host}'s disk is so full that it starts no jobs, so no image is pulled onto it. Clean its disk first. Nothing was changed.`,
    "pull-failed": `${host} could not pull the image. Its worker's log says why.`,
    "proxy-not-running": `No egress proxy of this deployment runs on ${host}. Start it first. Nothing was changed.`,
    "proxy-lines-unplaced": `${host}'s egress-proxy.conf has a line of your own that has no sure place in the new rules: it stands above every line pi-dispatch shipped, or gives a name the new rules use for something else. ${PROXY_BY_HAND} Nothing was changed.`,
    "proxy-rules-yours": `${host}'s egress-proxy.conf was changed by hand in what pi-dispatch shipped, so this release's rules are not put over it: that would undo your change. No longer as shipped: ${(plan?.yours ?? []).join("; ") || "a line of it"}. ${PROXY_BY_HAND} Nothing was changed.`,
    "proxy-rules-unknown": `Which release ${host}'s egress-proxy.conf came from cannot be told, so what in it is your own is not known either. ${PROXY_BY_HAND} Nothing was changed.`,
    "venue-unknown": `${host} runs no such venue. Nothing was asked.`,
    "no-metrics-command": `${host}'s release has no metrics command yet, so there is nothing for a timer to run. Nothing was changed.`,
    "logs-unreadable": `${host}'s worker could not read its own log just now. Nothing was changed.`,
    "bundle-unknown": `${host}'s triggers file binds no such bundle. Copy the triggers file there first. Nothing was asked.`,
    "bundles-unread": `${host}'s triggers file could not be read, so which bundles it has is not known. Nothing was asked.`,
    "look-off": `${host} does not look for newer packages: turn PI_UPDATES_LOOK on there first, and restart its worker. Nothing was asked.`,
    "no-overlay-dir": `${host} names no global pi folder that is there (PI_GLOBAL_PI_DIR), so no job there gets a persona, skills or providers of its own. Set it first. Nothing was changed.`,
    "global-unsafe": `That file on ${host}, or a folder it is in, is a link, or another account can change it. So it is not written from here. Nothing was changed.`,
    "global-secret": "That text holds what looks like a key or a token. Every job can read these files, so none belongs in them: name an environment variable instead, such as $MY_KEY, and store the key under Secrets. Nothing was changed.",
    "global-invalid": "That is not a file pi would load. A skill starts with --- lines that give its description, and a name, if any, that is its folder's; the model providers are JSON as pi's models.json; none is empty or over 48 KB. Nothing was changed.",
    "endpoints-unread": `${host}'s endpoint files (model-endpoints.json, private-endpoints.json) do not load, or one is a link, so nothing was written over them. pi-dispatch doctor on that machine says what is wrong.`,
    "endpoint-invalid": `${host} does not take that address: the port is its proxy's, its Valkey's or, for a private device, 80 or 443; or its release has other rules. Nothing was changed.`,
    "endpoint-taken": `${host} has that name or that address already, as a model server or a private device. One server has one name, and is one or the other. Nothing was changed.`,
    "endpoint-not-rendered": plan === null ? `${host} could not make its proxy's rules of that, so its file is as it was. Run pi-dispatch egress render there: it says why.` : `${host} could not make its proxy's rules of that, nor the old ones again. Run pi-dispatch egress render there now: it says why.`,
    "endpoint-no-rules": `${host}'s folder has no rules file for its proxy yet (model-endpoints.conf). Run pi-dispatch init there first: it makes only what is missing. Nothing was changed.`,
    "skill-holds-more": `The skill's folder on ${host} has other files too, which are not shown here, so it is not removed. Remove it there. Nothing was changed.`,
  };
  if (reason === "unsupported" || reason === "invalid-request") {
    if (op === "service-log" && reason === "unsupported") return `${host}'s worker keeps no log this can read, or is from before the console could ask for one.`;
    if (op === "image-pull" && reason === "unsupported") return older;
    return older;
  }
  if (op === "counted-dollars" && reason === "logs-unreadable") return `${host}'s worker could not read its run records just now. Nothing was changed.`;
  if (op === "counted-dollars" && reason === "unavailable") return `${host}'s worker could not add up what its runs spent just now. Nothing was changed; try again.`;
  if (op === "agent-try" && reason === "venue-unknown") return `${host} runs its jobs without Docker or Podman, and a trial needs one of them. Nothing was started.`;
  if (op === "image-pull" && reason === "images-unread") return `The image is on ${host}, but it could not be put on the list of images that may be cleaned up later, so jobs still use the old one. Pull it again.`;
  if (op === "image-pull" && reason === "not-newer") return `That release is older than ${host}'s own, so its image is not pulled there: a newer worker settles a capped job on an older image at the floor. Nothing was changed.`;
  if (op === "image-pull" && reason === "not-published") return "pi-dispatch published no such release, so there is no image of it to pull. Nothing was changed.";
  if (op === "retire" && reason === "no-detached-run") return `${host} has no service manager that can finish this once its worker is gone (Windows, or no systemd-run). Retire it there: stop and uninstall its services, then retire its name here once its worker is gone. Nothing was changed.`;
  if (op === "retire" && reason === "foreign-service") return `The worker's service on ${host} is not one this deployment installed, so it is not removed from here. Nothing was changed.`;
  if (op === "metrics-timer" && reason === "foreign-service") return `${host} has a timer of that name that pi-dispatch did not make, so it is left alone. Nothing was changed.`;
  return own[reason] ?? hostReasonWords(reason, { host, version, op });
}

/** A changed global file, as the form sends it: the digest of the text it was made from, and the new one with a browser's line ends undone. */
function globalWriteOf(host, { file, name, was, text, remove }, no) {
  const at = { file, ...(file === "skill" ? { name } : {}), was: was === "" || was === undefined ? null : was };
  if (remove === "1" || remove === true) return hostInputOf("global-write", { ...at, becomes: null }) ? { host, input: { ...at, becomes: null } } : no("name the file and what it holds now");
  if (typeof text !== "string") return no("text must be the file's new text");
  const lines = text.replace(/\r\n?/g, "\n");
  const whole = lines === "" || lines.endsWith("\n") ? lines : `${lines}\n`;
  const input = { ...at, becomes: textDigest(whole) };
  if (input.becomes === input.was) return { unchanged: "That is what the file holds already." };
  if (!hostInputOf("global-write", input)) return no(file === "skill" ? "a skill's name is lowercase letters, digits and dashes, and it goes with what the file holds now" : "name the file and what it holds now");
  return { host, input, text: whole };
}

/** `host:port` as a person types it, an IPv6 address in brackets, or null. */
const addressOf = (v) => {
  const got = /^(\[[0-9A-Fa-f:.]{2,64}\]|[^\s:/\[\]]{1,253}):(\d{1,5})$/.exec(typeof v === "string" ? v.trim() : "");
  return got === null ? null : { host: got[1], port: Number(got[2]) };
};
/** One model server or private device, as its form sends it: judged here by the rules of its file, so a mistake is named before it is asked of a machine. */
function endpointOf(host, { list, id, address, slots, keyless, remove }, no) {
  const parse = { model: parseModelEndpoints, private: parsePrivateEndpoints }[list];
  if (!parse) return no("list must be model or private");
  if (typeof id !== "string" || !/^[a-z0-9-]{1,32}$/.test(id)) return no("name must be 1 to 32 of a to z, 0 to 9 and -");
  if (remove === "1" || remove === true) return { host, input: { list, id, endpoint: null } };
  const at = addressOf(address);
  if (at === null) return no("the address is a host name or an IP address and its port, such as 10.0.0.7:11434, with no https:// before it");
  const typedSlots = slots === undefined || slots === "" ? null : /^\d{1,2}$/.test(String(slots).trim()) ? Number(slots) : NaN;
  if (Number.isNaN(typedSlots)) return no("jobs at once is a whole number from 1 to 64");
  if (list === "model" && typedSlots === null) return no("say how many jobs may use the model server at once, from 1 to 64");
  const free = list === "model" && (keyless === "1" || keyless === true);
  let row;
  try { [row] = parse(JSON.stringify({ version: 1, endpoints: [{ id, ...at, ...(typedSlots === null ? {} : { slots: typedSlots }), ...(free ? { keyless: true } : {}) }] }), "", {}); } catch (error) {
    return no(String(error?.message ?? "the address is not one an endpoint may have").replace(/^(?:model|private) endpoint (?:at index 0|"[^"]*"): /, "").replace(/: ?$/, ""));
  }
  return { host, input: { list, id, endpoint: { host: row.host, port: row.port, slots: row.slots ?? null, keyless: row.keyless === true } } };
}

/** The body's host and the operation's input, read by name so a preview reads exactly its fields, or a refusal. */
function requestOf(name, body) {
  const no = (refusal) => ({ refusal: `${refusal}; nothing was changed`, status: 400 });
  const whole = (v) => (typeof v === "number" ? v : typeof v === "string" && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : NaN);
  const host = body.host;
  const to = name === "host-rename" ? body.to : undefined;
  const jobs = name === "host-retire" ? body.jobs ?? "none" : undefined;
  const deadlineMin = name === "host-retire" ? whole(body.deadlineMin ?? 30) : undefined;
  const release = name === "host-image-pull" ? body.release : undefined;
  const venue = name === "host-venue-check" ? body.venue : undefined;
  const agent = name === "host-agent-try" ? body.agent : undefined;
  const on = name === "host-metrics-timer" ? body.on : undefined;
  const every = name === "host-metrics-timer" ? body.everyMin : undefined;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return no("host must be a worker name");
  if (name === "host-rename") return machineName(to) ? { host, input: { to } } : no("the new name is 1 to 64 letters, digits, dots, dashes and underscores, starts with a letter or a digit and does not end in .json or .log");
  if (name === "host-retire") {
    if (!RETIRE_JOBS.includes(jobs)) return no("jobs must be none or move");
    return Number.isSafeInteger(deadlineMin) && deadlineMin >= 1 && deadlineMin <= MACHINE_LIMITS.deadlineMaxMin ? { host, input: { jobs, deadlineMin } } : no(`the deadline is a whole number of minutes from 1 to ${MACHINE_LIMITS.deadlineMaxMin}`);
  }
  if (name === "host-image-pull") return typeof release === "string" && UPGRADE_VERSION_RE.test(release) ? { host, input: { release } } : no("the release is one exact version, such as 5.9.0");
  if (name === "host-agent-try") return TRIAL_AGENT_NAMES.includes(agent) ? { host, input: { agent } } : no("agent must name one that can be tried");
  if (name === "host-venue-check") return typeof venue === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(venue) ? { host, input: { venue } } : no("venue must name one of the machine's venues");
  if (name === "host-log-read") return { host, input: { service: "worker" } };
  if (name === "host-bundle-try") return hostInputOf("bundle-try", { bundle: body.bundle }) ? { host, input: { bundle: body.bundle } } : no("bundle must name one of the machine's secret bundles");
  if (name === "host-endpoint-set") return endpointOf(host, { list: body.list, id: body.id, address: body.address, slots: body.slots, keyless: body.keyless, remove: body.remove }, no);
  if (name === "host-global-write") return globalWriteOf(host, { file: body.file, name: body.name, was: body.was, text: body.text, remove: body.remove }, no);
  if (name === "host-metrics-timer") {
    const wanted = on === true || on === "1" ? true : on === false || on === "0" ? false : null;
    if (wanted === null) return no("on is 1 or 0");
    if (!wanted) return { host, input: { on: false } };
    const everyMin = whole(every ?? 5);
    return MACHINE_LIMITS.everyMin.includes(everyMin) ? { host, input: { on: true, everyMin } } : no(`every is one of ${MACHINE_LIMITS.everyMin.join(", ")} minutes`);
  }
  return { host, input: {} };
}

const audited = (name) => `Audited as ${name}, with your name.`;
const END = Object.freeze({ applied: "it worked", partial: "it was done in part", refused: "it was not done", unknown: "how it ended is not known" });
/** Why a trial there ended without a result, in the words its command has for it. */
const trialFault = (reason) => (Object.hasOwn(TRIAL_FAULTS, reason ?? "") ? TRIAL_FAULTS[reason] : reason === "worker-stopping" ? "Its worker stopped while it went on." : reason ? `Run pi-dispatch agent try on the machine itself to see why.` : null);
const lastText = (last, now, what, why = null) => (last === null ? [] : [`${what} ${ageText(Math.max(0, now - last.at))} ago: ${END[last.state]}${last.reason === null || last.reason === "ready" || why !== null ? "" : ` (${last.reason})`}.${why === null ? "" : ` ${why}`}`]);
const timerText = (t) => (t.on ? `on, every ${plural(t.everyMin ?? 0, "minute")}` : "off");

/** What becomes of the jobs in line for a machine that leaves: none of these is one that machine alone may run, which holds it. */
const movedText = (n) => (n === 0 ? "No job is in line for it." : `${plural(n, "job")} in line for it ${n === 1 ? "goes to a machine that can run it" : "go to machines that can run them"}: the shared queue, or a machine's own line where not every machine can.`);
const failedText = (n) => (n > 0 ? [`${plural(n, "failed job")} on its queue ${n === 1 ? "is" : "are"} removed with it. ${n === 1 ? "Its run record stays, but it" : "Their run records stay, but they"} cannot be tried or run again after this: do that first where you still want ${n === 1 ? "it" : "them"}.`] : []);
/** Why a retirement was called off, for the machine's page (`host:retired:<host>`, its `off`). */
export const RETIRE_OFF_WORDS = Object.freeze({
  deadline: "It was called off: a job still ran at the deadline. Nothing was ended, and the machine works on.",
  "machine-bound": "It was called off: a job, or something else that belongs to the machine, came while it waited. The machine works on. Preview it again to see what.",
  "bound-unread": "It was called off: what belongs to the machine could not be read just before the end. The machine works on; try again.",
  "job-interrupted": "It was called off: the worker ended while a job ran. The machine works on.",
  journal: "It was called off: the machine could not write down how far it was. The machine works on; look at its disk.",
});

/** Why jobs there do not use the image that is pulled, and what a person does; null where they do. */
const leftImageWords = ({ setting, release }) => (setting?.kind === "custom" ? `Jobs there run ${setting.value}, an image of your own, and go on running it: PI_JOB_IMAGE is not changed. Build yours on the new image and set it yourself.`
  : setting?.kind === "default" ? `Jobs there run ${setting.value}, and nothing on that machine proves that it is the official image: it was built there, or where it came from could not be read. So they go on running it and PI_JOB_IMAGE is not changed. To use the official one, set PI_JOB_IMAGE to ghcr.io/edgehero/pi-job:${release} there and restart the worker.` : null);

/** What a clean-up or a pull of the job image does to the jobs there, by whether the machine starts none now for its disk (true), does (false) or did not say (null). */
export const JOBS_MEANWHILE = Object.freeze({
  true: "No new job starts there now. Once there is room, the jobs that wait start by themselves, paid ones too.",
  false: "Jobs go on meanwhile.",
  null: "Jobs that run go on. Whether the machine starts new ones now could not be read: if its disk holds them back, they start by themselves once there is room, paid ones too.",
});
const endpointText = (e) => `${e.host}:${e.port}, ${e.slots === null ? "no bound on jobs at once" : `${plural(e.slots, "job")} at once`}${e.keyless ? ", no key" : ""}`;
/** A model server is every job's to reach; a private device is one automation's at a time, by its grant. */
function endpointLines(host, { list, id, before, after }) {
  const what = list === "model" ? `the model server ${id}` : `the private device ${id}`;
  const moved = before !== null && after !== null && (before.host !== after.host || before.port !== after.port);
  return [
    `${after === null ? "Take away" : before === null ? "Add" : "Change"} ${what} on ${host}`,
    ...(before === null ? [] : [`Now: ${endpointText(before)}`]),
    ...(after === null ? [] : [`${before === null ? "It is" : "After this"}: ${endpointText(after)}`]),
    ...(after === null
      ? [list === "model" ? "No job there reaches it any more. A job whose model is on it is refused before it starts." : "No job there reaches it any more. An automation granted it is refused before it starts, until it is taken off there."]
      : before === null || moved
        ? [list === "model" ? `Every job on ${host} may then reach ${after.host} on port ${after.port}, whatever its project. Declare only a server you would let any job talk to.` : `Only a job of an automation that is granted ${id} may reach it. You grant it on the automation's Edit tab, under May reach.`]
        : []),
    `${host} makes its proxy's rules again and the proxy reads them. No open connection ends. A job that runs keeps the number of jobs it started with.`,
    audited("host-endpoint-set"),
  ];
}
const globalText = ({ file, name }) => ({ persona: "the persona", models: "the model providers", skill: `the skill ${name}` })[file];
/** The preview's words for a machine's plan: the title first, then what it does, what it leaves, and what cannot be undone. */
export function machineLines(name, host, plan, now = Date.now(), held = null, mine = undefined) {
  if (name === "host-rename") {
    return [
      `Rename ${host} to ${plan.to}`,
      `Its worker writes the new name into its .env, waits for the jobs it runs, starts again as ${plan.to}, and then moves its own queue, whether that is paused, and what else in Valkey carries the name.`,
      "Nothing is bound to it now. If something is by the time it starts, the worker keeps both until that is settled: no job is lost and no queue is left unread.",
      plan.automations > 0 ? `${plural(plan.automations, "automation")} in its triggers file ${plan.automations === 1 ? "names" : "name"} ${host}. This does not change the file: give ${plan.automations === 1 ? "it" : "them"} the new name afterwards, or ${plan.automations === 1 ? "it does" : "they do"} not run.` : mine?.length > 0 ? "No automation in its own triggers file names it." : "No automation in its triggers file names it. A file on another machine may.",
      ...(mine === null ? [`The triggers file of this console's own machine could not be read, so whether it names ${host} is not known.`]
        : mine?.length > 0 ? [`In the triggers file of this console's own machine, ${mine.slice(0, MACHINE_LIMITS.boundNames).join(", ")}${mine.length > MACHINE_LIMITS.boundNames ? ` and ${mine.length - MACHINE_LIMITS.boundNames} more` : ""} ${mine.length === 1 ? "names" : "name"} ${host}. This does not change that file either: give ${mine.length === 1 ? "it" : "them"} the new name afterwards, or ${mine.length === 1 ? "its jobs wait" : "their jobs wait"} for a machine that is not there.`] : []),
      `Runs it did before keep the name ${host}: the files they kept can then only be opened on that machine.`,
      ...(plan.receiver === "restart" ? ["Its receiver starts again too."] : plan.receiver === "not-ours" ? ["Its receiver is not this deployment's service, so start it again yourself: until then it answers under the old name."] : []),
      ...(plan.console ? ["Restart the console on that machine yourself afterwards: it knows its own name only from its start."] : []),
      "If this is cut short, its worker goes on with it when it starts again: pi-dispatch service restart, in its deployment folder.",
      audited(name),
    ];
  }
  if (name === "host-retire") {
    const running = plan.bound.find((b) => b.what === "running")?.count ?? 0;
    const queued = plan.bound.find((b) => b.what === "queued")?.count ?? 0;
    return [
      `Retire ${host}: it leaves the fleet for good`,
      `Its worker takes no new job now${running > 0 ? ` and waits up to ${plural(plan.deadlineMin, "minute")} for the ${plural(running, "job")} it runs. Past that nothing is ended: the retirement is called off and it goes on working` : ""}.`,
      movedText(queued),
      ...failedText(plan.failed),
      `Then it stops and removes its worker's service${plan.proxies.length > 0 ? `, its egress proxy (${proxiesText(plan.proxies)})` : ""}${plan.timer ? ", its metrics timer" : ""}, its queue and what else in Valkey carries its name.`,
      `It leaves its deployment folder, images, logs and run records${plan.receiver ? ", and its receiver, which goes on taking webhooks" : ""}${plan.console ? `${plan.receiver ? "," : ", and"} its console` : ""}. It never touches Valkey itself.`,
      "This cannot be taken back. To use the machine again, install the service there again.",
      "If this is cut short, run pi-dispatch machine finish in its deployment folder.",
      audited(name),
    ];
  }
  if (name === "host-image-pull") {
    const image = `the job image of release ${plan.release}`;
    return [
      plan.present ? `Use ${image} on ${host}` : `Pull ${image} on ${host}`,
      plan.present ? "The image is on it already." : `Its worker pulls the official image into ${proxiesText(plan.venues)}. That can take minutes and a few GB of disk. ${JOBS_MEANWHILE[String(held)]}`,
      plan.repoint ? "PI_JOB_IMAGE then names it. Jobs use it from the worker's next start." : leftImageWords(plan) ?? "PI_JOB_IMAGE names it already.",
      "An automation that names an image of its own keeps it.",
      ...lastText(plan.last, now, `The last pull, of ${plan.last?.release}, was`),
      audited(name),
    ];
  }
  if (name === "host-proxy-reload") return [`Reload the egress proxy on ${host}`, `${proxiesText(plan.proxies)}: the proxy reads its rules and lists again. No open connection ends.`, audited(name)];
  if (name === "host-proxy-rules") {
    const running = plan.jobs.length + plan.jobsMore;
    return [
      `Take this release's proxy rules on ${host}`,
      `The rules its release ships replace egress-proxy.conf: ${plural(plan.added, "line")} new, ${plural(plan.removed, "line")} gone. ${plan.own === 0 ? "You have no lines of your own in it." : `Your own ${plural(plan.own, "line")} ${plan.own === 1 ? "is" : "are"} kept.`} The old file stays beside it, as egress-proxy.conf.bak- and the time.`,
      ...(plan.own === 0 ? [] : [`With an acl, http_access or include line of your own in it, ${host} cannot prove that the lists hold. It then refuses a job whose project or automation allows or blocks a host, and every job while everyone's block list has one.`]),
      plan.fresh.length === 0 ? "No acl or http_access line is new." : `New acl and http_access lines: ${plan.fresh.join("; ")}.`,
      ...(plan.gone.length === 0 ? [] : [`Gone acl and http_access lines: ${plan.gone.join("; ")}.`]),
      `The proxy (${proxiesText(plan.proxies)}) starts again, which ends every open connection through it. ${running === 0 ? "No job runs there now." : `It cuts the ${plural(running, "job")} that ${running === 1 ? "runs" : "run"} there now: ${jobsText(plan.jobs, plan.jobsMore)}. A model call that is cut may fail its job.`}`,
      audited(name),
    ];
  }
  if (name === "host-settings-read") return [`Read the settings of ${host}`, `Its worker reads its .env and its runtime settings. A secret is only named as set, never read out. The answer stays on this console for ten minutes, on no disk.`, audited(name)];
  if (name === "host-bundle-try") return [`Try the secret bundle ${plan.bundle} on ${host}`, "Its worker asks the bundle's resolver there, as a job's start does, and names the variables it gives. No value is shown, kept or sent. It starts no job and costs nothing.", audited(name)];
  if (name === "host-updates-look") return [`Look for newer packages on ${host} now`, `${plan.running ? "A look is going on there already." : "Its worker asks the npm registry about each pinned package, as it does once a day."} It installs nothing.`, audited(name)];
  if (name === "host-global-read") return [`Read the global files of ${host}`, "Its worker reads the persona, the skills and the model providers every job there gets. One that holds what looks like a key is named and not read out. The answer stays on this console for ten minutes, on no disk.", audited(name)];
  if (name === "host-endpoint-set") return endpointLines(host, plan);
  if (name === "host-global-write") return [
    `${plan.after === "gone" ? "Remove" : plan.before === null ? "Add" : "Change"} ${globalText(plan)} on ${host}`,
    `Every job on ${host} gets it from its next start, whatever its project, and paid jobs too. Jobs that run keep what they have.`,
    ...(plan.after === "gone" ? [] : ["What it says is an instruction to every agent there. Keep keys and tokens out of it: every job can read it."]),
    audited(name),
  ];
  if (name === "host-log-read") return [`Read the end of the worker's log on ${host}`, `Its worker reads the last ${MACHINE_LIMITS.logLines} lines ${plan.source === "journal" ? "from the system's journal" : "of its log file"}, takes out what looks like a secret, and sends them here. This console shows them for ten minutes and keeps no copy.`, "A log may hold text of issues and names of repositories.", audited(name)];
  if (name === "host-agent-try") { const agent = TRIAL_AGENTS[plan.agent]; return [
    `Try ${agent.label} ${plan.version} on ${host} now`,
    `Its worker builds an image from ${host}'s own job image, with ${agent.label} from ${agent.maker} in it (about 400 MB, once), and runs it in one container on a stand-in model.`,
    "That container has no network, no login, no token and no repository of yours, so a trial costs nothing. It changes no choice of yours: it is what this machine needs to have passed before a job can run with it.",
    ...(plan.running ? ["A trial is going there now: confirming starts no second one."] : []), ...lastText(plan.last, now, `The last trial there, of ${TRIAL_AGENTS[plan.last?.agent]?.label ?? "an agent"}, was`, trialFault(plan.last?.reason)), audited(name),
  ]; }
  if (name === "host-venue-check") return [`Check ${venueText(plan.venue)} on ${host} now`, `Its worker runs doctor's live check of that venue alone${/^openshell/.test(plan.venue) ? ": it asks OpenShell and its gateway, starts no sandbox" : ": it starts a small container there"}, and stops after ${plan.boundSec} seconds at most. No model is called.`, ...(plan.running ? ["A check is going there now: confirming starts no second one."] : []), ...lastText(plan.last, now, `The last check, of ${venueText(plan.last?.venue)}, was`), audited(name)];
  return [`Turn the metrics timer ${plan.after.on ? "on" : "off"} on ${host}`, `It is ${timerText(plan.before)} and becomes ${timerText(plan.after)}. ${plan.after.on ? "The timer writes the numbers to a file in the deployment folder, for a collector to read. It sends nothing anywhere." : "The last file it wrote stays."}`, audited(name)];
}

export const LOOK_AGAIN = (host) => `${host}'s worker did not answer in time, so whether it acted is not known; the request expires two minutes after it was asked. Look again on its page.`;

/** This console's own file of terminal targets (sandbox-hosts.json) goes by a machine's name too. */
const targetOf = (ctx, host) => { try { return ctx.a.sandboxes?.targetOf?.(host) ?? null; } catch { return null; } };
const moveTarget = (ctx, from, to) => { try { ctx.a.sandboxes?.moveTarget?.(from, to); } catch { /* the page of the new name offers to set it */ } };
const TARGET_WORDS = Object.freeze({ rename: "How this console opens a terminal there goes along to the new name.", retire: "This console forgets how to open a terminal there. Should the retirement be called off, set that again on its page." });
const withTarget = (op, target, lines) => (target === null || !TARGET_WORDS[op] ? lines : [...lines.slice(0, -1), TARGET_WORDS[op], lines.at(-1)]);

/**
 * Why a machine that is live is not retired although it agrees: this console's own triggers file names it, which that machine cannot
 * see. The same row as for one that is gone. Null where nothing does; a file that does not read is no such answer.
 */
async function namedHere(ctx, host, op) {
  if (op !== "retire" || !ctx.a.goneMachines?.automations) return null;
  let names;
  try { names = await ctx.a.goneMachines.automations(host); } catch { return { refusal: `The triggers file of this console's own machine could not be read, and it may still send work to ${host}. So nothing was changed. See that file, then try again.`, status: 503 }; }
  if (names.length === 0) return null;
  return { refusal: `The triggers file of this console's own machine still sends work to ${host}, so it is not retired. ${boundLines([{ what: "automation", count: names.length, names: names.slice(0, MACHINE_LIMITS.boundNames) }]).join(" ")} Nothing was changed.`, status: 409 };
}

/** For a rename: the automations of this console's own triggers file that name `host`, null where it does not read, undefined where this console has none. */
async function namesHere(ctx, host, op) {
  if (op !== "rename" || !ctx.a.goneMachines?.automations) return undefined;
  // On that machine itself it is the file its worker counted.
  try { if (ctx.a.hostRequests.self?.() === host) return undefined; } catch { /* its own name is not known: said all the same */ }
  try { return await ctx.a.goneMachines.automations(host); } catch { return null; }
}

/** What looks like a secret, with this deployment's own values where its `.env` reads; the machine judges with its own. */
export const redactOf = (ctx) => {
  const shapes = publishRedactor([]);
  return (text) => { try { return ctx.a.redactSecrets ? ctx.a.redactSecrets(shapes(text)) : shapes(text); } catch { return shapes(text); } };
};
/** The text a global file had, for Undo, where this console read that very text: `{ text }` (null: there was none), or null where it is not known. */
function globalBefore(ctx, host, { file, name, was }) {
  if (was === null) return { text: null };
  const shown = ctx.a.hostRequests.answer?.("global-files", host)?.shown;
  const had = file === "skill" ? shown?.skills.find((s) => s.name === name) : shown?.[file];
  return had?.digest === was && typeof had.text === "string" ? { text: had.text } : null;
}

/** A plan of an endpoint that lets a job reach what it could not before: a new address, or a key no longer asked for. */
const widensReach = ({ before, after }) => after !== null && (before === null || before.host !== after.host || before.port !== after.port || (after.keyless && !before.keyless));

const machineAction = (name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const req = requestOf(name, body);
    if (req.refusal || req.unchanged) return req;
    const { host, input, text } = req;
    const op = MACHINE_ACTION_OPS[name];
    // Judged here first, so a text with a key in it never leaves this console; the machine judges it again.
    const wrong = text === undefined ? null : globalTextProblem(input, text, { redact: redactOf(ctx) });
    if (wrong) return { refusal: machineReasonWords(wrong, { host, op }), status: 400 };
    const got = await ctx.a.hostRequests.askHost({ host, op, phase: "plan", input, by: askedBy(ctx) });
    if (got?.state === "unchanged") return { unchanged: op === "image-pull" ? (got.reason === "running" ? `A pull is going on ${host} already.` : leftImageWords(got.plan ?? {}) ? `${host} has that image already. ${leftImageWords(got.plan)}` : `${host} has that image and uses it already.`) : op === "agent-try" ? `A trial is going on ${host} already. Updates shows what it saw once it is done.` : op === "metrics-timer" ? `The metrics timer on ${host} is that already.` : op === "proxy-rules" ? `${host}'s proxy has this release's rules already.` : machineReasonWords(got.reason, { host, op }) };
    if (got?.reason === "machine-bound" && ["rename", "retire"].includes(op) && got.plan?.bound?.some((b) => b.what === "subscription")) {
      const lines = keptLoginLines(await readLeavingLogins(ctx), host, op), words = machineReasonWords("machine-bound", { host, op, plan: got.plan }), end = " Nothing was changed.";
      return { refusal: `${words.slice(0, -end.length)}${lines.map((line) => ` ${line}`).join("")}${end}`, status: 409 };
    }
    if (got?.state !== "planned" || !got.plan || !got.digest) return { refusal: machineReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op, plan: got?.plan ?? null }), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
    const here = await namedHere(ctx, host, op);
    if (here) return here;
    const lines = withTarget(op, targetOf(ctx, host), machineLines(name, host, got.plan, nowOf(ctx), op === "image-pull" ? (await ctx.a.hostRequests.diskHeld?.(host)) ?? null : null, await namesHere(ctx, host, op)));
    // Either stops the worker, which closes what waits there for an answer.
    if (op === "rename" || op === "retire") lines.splice(2, 0, ...(await pausedCloseOf(ctx, host)));
    return {
      target: host,
      payload: { transport: "queue", host, op, input, digest: got.digest, ...(["metrics-timer", "endpoint-set"].includes(op) ? { before: got.plan.before } : {}), ...(op === "global-write" ? { ...(text === undefined ? {} : { text }), before: globalBefore(ctx, host, input) } : {}) },
      beforeDigest: got.digest, afterDigest: sha({ host, op, input }),
      summary: lines,
      danger: ["rename", "retire", "proxy-rules"].includes(op) || (op === "endpoint-set" && widensReach(got.plan)),
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    const here = await namedHere(ctx, p.host, p.op);
    if (here) return { invalid: here.refusal };
    const got = await ctx.a.hostRequests.askHost({ host: p.host, op: p.op, phase: "apply", input: { ...p.input, ...(p.text === undefined ? {} : { text: p.text }), confirm: { at: nowOf(ctx), name: p.host } }, expected: p.digest, by: askedBy(ctx) });
    if (got?.state === "applied" || got?.state === "unchanged") {
      if (["rename", "retire"].includes(p.op)) moveTarget(ctx, p.host, p.op === "rename" ? p.input.to : null);
      return { ok: true, state: "applied", host: p.host, op: p.op };
    }
    if (got?.reason === "host-did-not-answer") return { invalid: got.withdrawn ? `${p.host}'s worker did not take the request, so it was taken back. Nothing was done.` : LOOK_AGAIN(p.host), ...(got.withdrawn ? {} : { partial: true }) };
    return { invalid: machineReasonWords(got?.reason ?? "unavailable", { host: p.host, version: got?.version ?? null, op: p.op, plan: got?.plan ?? null }), ...(got?.state === "partial" || got?.state === "unknown" ? { partial: true } : {}) };
  },
});

/** The preview's words for a machine that is gone: what this console does itself, and what it cannot reach. */
export function goneLines(host, facts, valkey = null, logins = []) {
  const queued = facts.bound.find((b) => b.what === "queued")?.count ?? 0;
  const kept = facts.bound.find((b) => b.what === "recovery");
  return [
    `Retire ${host}, a machine that is gone`,
    `Its worker does not report any more, so this console does it without that machine: it removes its queue and what else in Valkey carries its name.`,
    ...(valkey === null ? [] : [`Whether ${host} holds the Valkey every machine reads cannot be told from here. Valkey answers at ${valkey}: if that is ${host}, do not do this. That machine is on then, and only its worker does not report: start that instead.`]),
    ...(facts.cut.length > 0 ? [`${plural(facts.cut.length, "run")} it had begun and never ended ${facts.cut.length === 1 ? "is" : "are"} given up: ${facts.cut.slice(0, 5).join(", ")}. The next machine to take work ends ${facts.cut.length === 1 ? "it as failed and says so where it was" : "them as failed and says so where they were"} asked for; nothing runs again by itself. Look at what ${facts.cut.length === 1 ? "it" : "they"} did before you start ${facts.cut.length === 1 ? "it" : "them"} again.`] : []),
    movedText(queued),
    ...failedText(facts.failed),
    ...(kept ? [`${plural(kept.count, "run")} whose checkpoint is kept on it cannot recover any more: ${kept.names.join(", ")}.`] : []),
    ...logins,
    `Its services, folder and containers are still on that machine. If it is only switched off, do not do this: when it starts again it comes back as ${host}.`,
    "This cannot be taken back.",
    audited("host-retire-gone"),
  ];
}
const goneWords = (host, reason, facts) => (reason === "machine-changing" ? `${host}'s worker reports, so it is not gone: retire it from its page. Nothing was changed.` : machineReasonWords(reason, { host, op: "retire", plan: facts }));

/** `ctx.a.goneMachines`: `{ facts(host), retire({ host, jobs, by }) }` over the console's own Valkey client. */
const goneAction = {
  name: "host-retire-gone", kind: "host-retire-gone", paid: false, bulk: false, needs: ["goneMachines"],
  async preview(body, ctx) {
    const host = body.host;
    const jobs = body.jobs ?? "none";
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
    if (!RETIRE_JOBS.includes(jobs)) return { refusal: "jobs must be none or move; nothing was changed", status: 400 };
    let got;
    try { got = await ctx.a.goneMachines.facts(host, jobs); } catch { return { refusal: machineReasonWords("bound-unread", { host, op: "retire" }), status: 503 }; }
    if (got.unknown) return { refusal: `Nothing in this fleet goes by ${host}. Nothing was changed.`, status: 404 };
    if (got.refused) return { refusal: goneWords(host, got.refused, got.facts), status: 409 };
    const digest = sha({ host, jobs, facts: got.facts });
    return { target: host, payload: { host, jobs, digest }, beforeDigest: digest, afterDigest: sha({ host, retired: true }), summary: withTarget("retire", targetOf(ctx, host), goneLines(host, got.facts, got.valkeyMaybe ?? null, goneLoginLines(await readLeavingLogins(ctx), host))).map((l) => l.replace(" Should the retirement be called off, set that again on its page.", "")), danger: true };
  },
  async apply(entry, ctx) {
    const { host, jobs, digest } = entry.payload;
    let got;
    try {
      const fresh = await ctx.a.goneMachines.facts(host, jobs);
      if (fresh.unknown || fresh.refused || sha({ host, jobs, facts: fresh.facts }) !== digest) return { invalid: fresh.refused ? goneWords(host, fresh.refused, fresh.facts) : `What is left of ${host} changed since the preview, so nothing was done. Preview it again.` };
      got = await ctx.a.goneMachines.retire({ host, jobs, by: askedBy(ctx) });
    } catch { return { invalid: `Valkey did not answer while ${host} was being retired, so it may be done in part. Confirm it once more: it goes on where it was.`, partial: true }; }
    if (got.state === "applied") { moveTarget(ctx, host, null); return { ok: true, state: "applied", host }; }
    if (got.state === "partial" && got.reason === "machine-changing") return { invalid: `${host} reports again, so it is not gone: its retirement stopped there. Jobs that went to other machines stay there. Retire it from its own page.`, partial: true };
    if (got.state === "partial") return { invalid: got.stuck?.length > 0 ? `${host} is retired in part: ${got.stuck.slice(0, 5).join(", ")}${got.stuck.length > 5 ? ` and ${got.stuck.length - 5} more` : ""} did not go to another machine: only ${host} may run it, or it is in line on another queue too. Cancel it, then confirm this once more.` : `${host} is retired in part: a job came into line for it meanwhile. Confirm it once more.`, partial: true };
    return { invalid: goneWords(host, got.reason, got.facts) };
  },
};

/** The queue a job goes to, as a person knows it. */
const placeText = (to) => (to === QUEUE ? "the shared line" : to.slice(QUEUE.length + 1));
/** Each job by its id: a person confirms exactly these. */
const MOVE_IDS = 40;
const idsText = (ids) => `${ids.slice(0, MOVE_IDS).join(", ")}${ids.length > MOVE_IDS ? ` and ${ids.length - MOVE_IDS} more` : ""}`;
export function moveLinesOf(host, { goes, stays }) {
  const by = new Map();
  for (const { id, to } of goes) by.set(to, [...(by.get(to) ?? []), id]);
  return [
    `Move ${plural(goes.length, "job")} that ${goes.length === 1 ? "waits" : "wait"} for ${host}`,
    ...[...by].map(([to, ids]) => `${ids.length} to ${placeText(to)}: ${idsText(ids)}.`),
    ...(by.has(QUEUE) ? [`Every machine takes from the shared line, ${host} too while it works.`] : []),
    "Each keeps its place by its date and its tries. It may start there at once, and spend then, also where the line it was in is paused.",
    ...(stays.length > 0 ? [`${plural(stays.length, "job")} ${stays.length === 1 ? "stays" : "stay"}, ${idsText(stays)}: only ${host} may run ${stays.length === 1 ? "it" : "them"}. Cancel ${stays.length === 1 ? "it" : "them"}, or let ${stays.length === 1 ? "it" : "them"} run there.`] : []),
    `What ${host} runs now goes on, and so do its schedules. A job that comes later is placed as before.`,
    audited("host-jobs-move"),
  ];
}
const MOVE_HELD = Object.freeze({ "machine-changing": "is being renamed or retired, and that settles what waits for it. Nothing was moved.", "fleet-upgrading": "is in a fleet that is being upgraded. Move them once that is over. Nothing was moved." });
/** `ctx.a.goneMachines`' `waiting(host)` and `give(host, ids)`: the jobs are in Valkey and none has begun, so nothing is asked of the machine. */
const moveAction = {
  name: "host-jobs-move", kind: "host-jobs-move", paid: false, bulk: false, needs: ["goneMachines"],
  async preview(body, ctx) {
    const host = body.host;
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
    let got;
    try { got = await ctx.a.goneMachines.waiting(host); } catch { return { refusal: `What waits for ${host}, or which machines there are, could not be read. Nothing was moved.`, status: 503 }; }
    if (got.unknown) return { refusal: `Nothing in this fleet goes by ${host}. Nothing was moved.`, status: 404 };
    if (got.refused) return { refusal: `${host} ${MOVE_HELD[got.refused]}`, status: 409 };
    if (got.goes.length === 0) return { unchanged: got.stays.length === 0 ? `No job waits for ${host}.` : `No other machine may run what waits for ${host}.` };
    const goes = [...got.goes].sort((a, b) => (a.id < b.id ? -1 : 1));
    return { target: host, payload: { host, goes }, beforeDigest: sha({ host, goes }), afterDigest: sha({ host, moved: goes.length }), summary: moveLinesOf(host, { goes, stays: got.stays }), danger: false };
  },
  async apply(entry, ctx) {
    const { host, goes: read } = entry.payload;
    let got;
    try {
      const fresh = await ctx.a.goneMachines.waiting(host);
      if (fresh.unknown || fresh.refused) return { invalid: fresh.unknown ? `Nothing in this fleet goes by ${host} any more. Nothing was moved.` : `${host} ${MOVE_HELD[fresh.refused]}` };
      // What a person read is what goes: another place for one of them is another preview. One that began meanwhile is let go.
      const to = new Map(read.map((g) => [g.id, g.to]));
      const goes = fresh.goes.filter(({ id }) => to.has(id));
      if (goes.length === 0) return { invalid: `None of them waits for ${host} any more. Nothing was moved.` };
      if (goes.some((g) => g.to !== to.get(g.id))) return { invalid: "The machines changed since the preview, so a job would go somewhere else. Nothing was moved. Preview it again." };
      got = await ctx.a.goneMachines.give(host, goes.map(({ id }) => id));
    } catch { return { invalid: `Valkey did not answer while they were moved, so some may have gone. Look at ${host}'s jobs, and preview it again for the rest.`, partial: true }; }
    if (got.moved.length === 0) return { invalid: `None was moved: ${host} began with them, or each is in line on the other line too.` };
    if (got.moved.length < read.length) return { invalid: `${got.moved.length} of ${plural(read.length, "job")} moved. The rest had begun on ${host}, or ended, or did not go.`, partial: true };
    return { ok: true, state: "applied", host };
  },
};

/**
 * A machine with no name (PI_WORKER_NAME) goes by its computer's own, and cannot be renamed until it has one. Its own console
 * writes that same name down through the setup child (`--host-setup`): nothing goes by another name after it, so nothing moves.
 */
const nameAction = {
  name: "host-name", kind: "host-name", paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const host = body.host;
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
    let self = null;
    try { self = ctx.a.hostRequests.self?.() ?? null; } catch { self = null; }
    if (self !== host || !ctx.a.setup) return { refusal: `Only a console on ${host} itself, started with --host-setup, can give it a name. Nothing was changed.`, status: 409 };
    const out = await ctx.a.setup.preview("setup-env-set", { key: "PI_WORKER_NAME", value: host }, { session: ctx.session, signal: ctx.signal });
    if (out?.refusal) return out;
    if (out?.unchanged) return { unchanged: `${host} has that name already.` };
    return {
      ...out, payload: { ...out.payload, host }, target: host, beforeDigest: sha({ host, named: false }), afterDigest: sha({ host, named: true }), danger: false,
      summary: [
        `Give ${host} its name`,
        `This writes PI_WORKER_NAME=${host} in its .env, the name it already goes by, so nothing moves.`,
        "Its worker reads it when it starts next. From then on it also takes work that is meant for it alone, and it can be renamed.",
        audited("host-name"),
      ],
    };
  },
  async apply(entry, ctx) {
    const out = await ctx.a.setup.apply("setup-env-set", entry, { session: ctx.session });
    return out?.ok ? { ...out, host: entry.payload.host } : out;
  },
};

/**
 * The address Valkey listens on besides 127.0.0.1, so that another machine can join. No host request: the setup child of a
 * console on Valkey's own machine does it (worker/src/valkey-listen.mjs), and nobody who can write to Valkey can ask for it.
 */
const LISTEN = "PI_VALKEY_LISTEN";
const listenAction = {
  name: "valkey-listen", kind: "valkey-listen", paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const address = body.address ?? "";
    if (typeof address !== "string" || !/^(?:\d{1,3}(?:\.\d{1,3}){3})?$/.test(address)) return { refusal: "address is one IPv4 address of this machine on a private network, or empty for 127.0.0.1 alone; nothing was changed", status: 400 };
    if (!ctx.a.setup) return { refusal: "Only a console on Valkey's own machine, started with --host-setup, can change where it listens. Nothing was changed.", status: 409 };
    let self = null;
    try { self = ctx.a.hostRequests.self?.() ?? null; } catch { self = null; }
    const op = address === "" ? "setup-env-unset" : "setup-env-set";
    const out = await ctx.a.setup.preview(op, { key: LISTEN, ...(address === "" ? {} : { value: address }) }, { session: ctx.session, signal: ctx.signal });
    if (out?.refusal) return out;
    const text = (a) => (a ? `127.0.0.1 and ${a}` : "127.0.0.1 alone");
    if (out?.unchanged) return { unchanged: `Valkey listens on ${text(address)} already.` };
    const before = out.envPlan.before.value ?? "";
    return {
      ...out, payload: { ...out.payload, op, before }, target: self ?? "this machine", beforeDigest: sha({ listen: before }), afterDigest: sha({ listen: address }), danger: true,
      summary: [
        address === "" ? "Close Valkey to other machines" : `Let other machines reach Valkey at ${address}`,
        `Now it listens on ${text(before)}. After this: ${text(address)}.`,
        ...(address === ""
          ? ["Every other machine loses the queue at once, and its worker waits until it can reach Valkey again."]
          : ["Whoever can reach that address and has the password can read every job, start jobs that cost money, and change the fleet. The password and the jobs cross that network unencrypted. Use a network you trust, or a VPN.", "Keep that address fixed on this machine: if it goes away, Valkey does not start after a reboot."]),
        "Valkey starts again, so it is away for a few seconds. Its queue is kept, and running jobs go on. If it does not come back, the old address is put back.",
        "If this is cut short, this console finishes it at its next start, and so does pi-dispatch up in the deployment folder.",
        audited("valkey-listen"),
      ],
    };
  },
  async apply(entry, ctx) {
    return ctx.a.setup.apply(entry.payload.op, entry, { session: ctx.session });
  },
};

export const MACHINE_ACTIONS = Object.freeze([...Object.keys(MACHINE_ACTION_OPS).map(machineAction), nameAction, listenAction, goneAction, moveAction]);

const none = () => null;
const rule = (fields, danger, undo, confirmLabel, done, inverse = none) => ({ fields, danger, undo: typeof undo === "function" ? undo : () => undo, inverse, confirmLabel, done });
const RETIRED = "A retired machine is not brought back from here: install the service there again.";
export const MACHINE_WRITE_RULES = Object.freeze({
  "host-rename": rule(["host", "to"], true, (out) => `Rename ${out.payload?.input?.to ?? "the machine"} back to ${out.target} once it runs under its new name`, () => "Rename it", (out) => `Asked ${out.target} to become ${out.payload?.input?.to ?? "its new name"}; Fleet shows it under that name once its worker has started again`),
  "host-name": rule(["host"], false, "Work may wait for the machine by its name, so taking it off is by hand: PI_WORKER_NAME in its .env.", () => "Give it its name", (out) => `${out.target} has its name; restart its worker to use it`),
  "host-retire": rule(["host", "jobs", "deadlineMin"], true, RETIRED, () => "Retire it", (out) => `${out.target} is leaving the fleet: it finishes its jobs first, and Fleet says how it ended`),
  "host-retire-gone": rule(["host", "jobs"], true, RETIRED, () => "Retire it", (out) => `Retired ${out.target}`),
  "host-jobs-move": rule(["host"], false, "They stay where they went: a job is not sent back.", () => "Move them", (out) => `Moved ${plural(out.payload?.goes?.length ?? 0, "job")} that waited for ${out.target}`),
  "host-image-pull": rule(["host", "release"], false, "Pull the release you had before to go back to its image.", () => "Pull the image", (out) => `${out.target} is pulling the job image of ${out.payload?.input?.release ?? "that release"}; its page says how it ended`),
  "host-proxy-reload": rule(["host"], false, "A reload changes no file, so there is nothing to put back.", () => "Reload the proxy", (out) => `The proxy on ${out.target} read its rules again`),
  "host-proxy-rules": rule(["host"], true, "The old rules stay beside the new ones, in the machine's deployment folder: egress-proxy.conf.bak- and the time.", () => "Take the new rules", (out) => `The proxy on ${out.target} runs this release's rules`),
  "host-log-read": rule(["host"], false, "A read changes nothing to take back.", () => "Read the log", (out) => `Read the end of the worker's log on ${out.target}; its page shows it for ten minutes`),
  "host-agent-try": rule(["host", "agent"], false, "A trial changes nothing of a job, so there is nothing to put back.", () => "Try it", (out) => `${out.target} is trying ${TRIAL_AGENTS[out.payload?.input?.agent]?.label ?? "it"}; Updates shows what it saw. If nothing is there in a few minutes, press Try again: it says how this one ended`),
  "host-venue-check": rule(["host", "venue"], false, "A check changes nothing, so there is nothing to put back.", () => "Check it", (out) => `${out.target} is checking ${venueText(out.payload?.input?.venue)}; its page says how it ended`),
  "valkey-listen": rule(["address"], true,
    (out) => (out.payload?.before ? `Let Valkey listen on ${out.payload.before} again` : "Close Valkey to other machines again"),
    (out) => (out.payload?.op === "setup-env-unset" ? "Close it" : "Open it"),
    (out) => (out.payload?.op === "setup-env-unset" ? "Valkey listens on 127.0.0.1 alone" : "Other machines can reach Valkey"),
    (out) => ({ action: "valkey-listen", body: { address: out.payload?.before ?? "" } })),
  "host-settings-read": rule(["host"], false, "A read changes nothing to take back.", () => "Read them", (out) => `Read the settings of ${out.target}; this console shows them for ten minutes`),
  "host-global-read": rule(["host"], false, "A read changes nothing to take back.", () => "Read them", (out) => `Read the global files of ${out.target}; this console shows them for ten minutes`),
  "host-bundle-try": rule(["host", "bundle"], false, "A try changes nothing, so there is nothing to put back.", () => "Try it", (out) => `${out.target} tried ${out.payload?.input?.bundle ?? "the bundle"}; Secrets shows what it gave`),
  "host-updates-look": rule(["host"], false, "A look changes nothing, so there is nothing to put back.", () => "Look now", (out) => `${out.target} is looking for newer packages; Updates shows what it finds`),
  "host-global-write": rule(["host", "file", "name", "was", "text", "remove"], false,
    (out) => (out.payload?.before ? (out.payload.before.text === null ? `Take ${globalText(out.payload.input)} away again` : `Put ${globalText(out.payload.input)} back as it was`) : "The text it had was not read here, so it cannot be put back from here."),
    (out) => (out.payload?.input?.becomes === null ? "Remove it" : "Save it"),
    (out) => `${out.payload?.input?.becomes === null ? "Removed" : "Saved"} ${globalText(out.payload?.input ?? {}) ?? "the file"} on ${out.target}; its next job gets it so`,
    (out) => {
      const { input, before } = out.payload ?? {};
      if (!before) return null;
      const body = { host: out.target, file: input.file, ...(input.file === "skill" ? { name: input.name } : {}), was: input.becomes ?? "" };
      return { action: "host-global-write", body: before.text === null ? { ...body, remove: "1" } : { ...body, text: before.text } };
    }),
  "host-endpoint-set": rule(["host", "list", "id", "address", "slots", "keyless", "remove"], false,
    (out) => (out.payload?.before === null ? `Take ${out.payload.input.id} away again` : `Put ${out.payload?.input?.id ?? "it"} back as it was`),
    (out) => (out.payload?.input?.endpoint === null ? "Take it away" : out.payload?.before === null ? "Add it" : "Save it"),
    (out) => `${out.payload?.input?.endpoint === null ? "Took away" : "Saved"} ${out.payload?.input?.id ?? "the endpoint"} on ${out.target}`,
    (out) => {
      const { input, before } = out.payload ?? {};
      const body = { host: out.target, list: input.list, id: input.id };
      return { action: "host-endpoint-set", body: before === null ? { ...body, remove: "1" } : { ...body, address: `${before.host}:${before.port}`, ...(before.slots === null ? {} : { slots: String(before.slots) }), ...(before.keyless ? { keyless: "1" } : {}) } };
    }),
  "host-metrics-timer": rule(["host", "on", "everyMin"], false,
    (out) => (out.payload?.before ? `Turn it back ${timerText(out.payload.before)}` : "Turn it back as it was"),
    (out) => (out.payload?.input?.on ? "Turn it on" : "Turn it off"),
    (out) => `The metrics timer on ${out.target} is ${out.payload?.input?.on ? "on" : "off"}`,
    // A timer somebody set by hand to another interval cannot be made here again, so it gets no Undo.
    (out) => {
      const before = out.payload?.before;
      if (!before || (before.on && !MACHINE_LIMITS.everyMin.includes(before.everyMin))) return null;
      return { action: "host-metrics-timer", body: { host: out.target, ...(before.on ? { on: "1", everyMin: String(before.everyMin) } : { on: "0" }) } };
    }),
});
