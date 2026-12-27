/**
 * Setup (issue #774; since issue #1365 the WorkSetup card): the live checklist with a button on every step, the services of this
 * console's own machine, a model key, a first automation, and a viewer's link.
 *
 *   p-wsu-list      Getting ready: the eight steps, judged from heartbeat and doctor, each with its button;
 *   p-wsu-services  the services on this machine: what each is, how it stands, and what a person can do to it;
 *   p-wsu-ask       the Assistant, to do it with;
 *   p-wsu-github    the GitHub App, made from this page (#1265);
 *   p-wsu-model     a model: a write-only provider key, or a subscription's sign-in;
 *   p-wsu-first     a first automation, from a recipe;
 *   p-wsu-viewer    a viewer's one-use link.
 *
 * A panel is drawn once per role, so none holds a sign-in name, an address or a key. A command is only ever folded under a button,
 * or under the line that says why there is none.
 */
import { relayStateText } from "./credentials.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { field } from "./config-ui.mjs";
import { ageText, canAct, hostOperation, hostSealBlocked, settingHosts, timeHtml } from "./common.mjs";
import { exactTimeHtml } from "../when.mjs";
import { acts, note, tableOf } from "./fleet-parts.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { providerKeyEditor } from "./provider-keys.mjs";
import { providerInventoryView } from "../../provider-inventory.mjs";
import { heldModelsView } from "../../held-models.mjs";
import { SETUP_PROGRESS_STAGES, SETUP_PROGRESS_STATES, SETUP_REASON_TEXT, SETUP_SERVICE_STATES, SETUP_STATES, setupState } from "../../setup-view.mjs";
import { SETUP_REASON_WORDS } from "../../setup-reason-words.mjs";
import { FIRST_RUN_COMMANDS, doctorHostsOf, firstRunCommandHint, forgesAsked, stepSentenceText } from "../../doctor-view.mjs";
import { githubAppReasonWords } from "../github-app-words.mjs";
import { TRIGGER_RECIPES } from "../../trigger-recipes.mjs";
import { hrefOf } from "../addresses.mjs";
import { askPanel } from "./first-run.mjs";

/** One action: a button alone, or a form with fields, whose controls stand apart from each other as every card's do. */
function actForm(action, { fields = null, hidden = [], label, icon = null, kind = null }) {
  const kinds = [...(kind === null ? [] : [kind]), "sm"];
  if (fields === null) return ui.actForm({ action, hidden, label, icon, kind: kinds });
  return html`<form class="act wf-cardform" data-action="${action}" autocomplete="off"><fieldset data-config-controls disabled>${hidden.map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}${fields}<div class="tk__acts">${ui.btn({ label, type: "submit", kind: kinds, icon })}</div></fieldset></form>`;
}

export const SETUP_DESCRIPTION = "Finish each step here, with a button. The terminal way stays folded under each one.";
/** The card's own words, for the ledger, the docs and the tests. */
export const SETUP_WORDS = Object.freeze({
  judged: "Judged from each machine's heartbeat and doctor, live. A step can read Ready, Starting, Check, Not known, stale or timed out.",
  previews: "Each previews first: the service file, jobs in line it would take, schedules it arms, and what starting it could spend.",
  start: "Starting a worker takes the jobs in line and what comes later. Stop and Restart can interrupt a job, and undo no spending.",
  uninstall: "Uninstall takes away that one service. The queue, the proxy, your files and what waits in line stay.",
  noKey: "Saving a key makes no paid call. Doctor says whether a job would find it, and the first run whether the provider takes it.",
  subscription: "Check your provider's terms for your plan first.",
  recipe: "Each opens a filled-in form. Its preview shows the change to the triggers file before anything is saved.",
  viewer: "A viewer sees where work is and what it delivered, not titles or text.",
  viewerRole: "An operator does these steps. Their progress shows here.",
  readOnly: "This console is read-only, so it changes nothing here. The commands under each step still work on the machine.",
  noGrant: "No page can switch this on: whoever starts the console decides whether it may set its machine up.",
});
export const SETUP_GITHUB_NOTICE = Object.freeze([
  "GitHub's own form asks you to confirm the App, and its key is written on this machine only after a second Confirm here.",
  "Give your receiver's public address, or choose no webhook when the poller brings its events.",
]);
// The deployment folder's wrapper, then the installed binary, the pair the sign-in page offers (signin.mjs): a local
// install has no `pi-dispatch` on its PATH, so a bare one would fail for the install the Quickstart makes.
export const SETUP_BOOTSTRAP_COMMAND = Object.freeze(["./pi-dispatch", "up", "--console"]);
export const SETUP_BOOTSTRAP_INSTALLED = Object.freeze(["./node_modules/.bin/pi-dispatch", "up", "--console"]);
const GRANT_COMMAND = Object.freeze(["pi-dispatch", "service", "install", "--console", "--host-setup"]);

const parts = (sentence) => (sentence ?? []).map((part) => (typeof part === "string" ? part : part?.code ? html`<span class="code">${part.code}</span>` : part?.b ? html`<b>${part.b}</b>` : Number.isFinite(part?.age) ? ageText(part.age) : ""));
const stateOf = (view) => setupState(view.data?.snapshot ?? null, { role: view.role, deployment: view.data?.deployment, facts: view.data?.setup, now: view.now ?? 0, files: view.data?.files ?? null });
// Issue #844: a step that could not be read says "Not known" where one a read judged says "Check".
const wordOf = (step) => (step.unread === true ? "Not known" : SETUP_STATES[step.state].word);
const allowed = (view, state, action) => canAct(view) && state.facts.actions.includes(action);
const operator = (view) => view.role === "operator";
const selfOf = (view) => { const self = view.data?.snapshot?.doctorSelf; return typeof self === "string" && self !== "" ? self : null; };
/** A setup operation as a button, or null where this console does not offer it. */
const doing = (view, state, name, label, options = {}) => (allowed(view, state, name) ? actForm(name, { label, ...options }) : null);

/** A step's commands, folded under its row (#1293). Doctor is a button in the services, so no step lists it. */
function terminal(view, step) {
  if (!operator(view)) return null;
  const commands = (step.commands ?? []).filter((argv) => !(argv.length === 2 && argv[0] === "pi-dispatch" && argv[1] === "doctor"));
  if (step.id === "trigger" && step.state !== "ready") commands.push(["/dispatch"]);
  if (!commands.length) return null;
  const hint = commands.map((argv) => firstRunCommandHint(argv)).find((h) => h !== null) ?? null;
  return ui.fallback(commands.map((argv) => [...argv]), { host: hint === null ? null : stepSentenceText(hint) });
}
/** Whether a step was judged on another machine than this console's own, whose services the setup child cannot reach. */
const elsewhere = (view, step) => typeof step.host === "string" && step.host !== "" && step.state !== "ready" && step.state !== "optional" && step.host !== selfOf(view);
/** The one button of a step, or null: a step that is ready asks for nothing, but for a model, which may change. */
function stepButton(view, state, step) {
  if (!canAct(view)) return null;
  if (elsewhere(view, step) && ["worker", "egress", "provider"].includes(step.id)) return null;
  const to = (href, label, icon, kind = null) => ui.btn({ href, label, icon, kind: [...(kind === null ? [] : [kind]), "sm"] });
  if (step.id === "worker") {
    if (step.state === "starting") return doing(view, state, "setup-worker-stop", "Stop", { icon: "pause", kind: "ghost" });
    if (step.state === "ready") return null;
    const service = state.facts.services?.worker?.state;
    if (service === "not-installed") return doing(view, state, "setup-worker-install", "Install and start", { icon: "play", kind: "primary" });
    return service === "stopped" ? doing(view, state, "setup-worker-start", "Start", { icon: "play", kind: "primary" }) : null;
  }
  if (step.id === "egress") return step.state === "ready" || step.state === "optional" ? null : doing(view, state, "setup-egress-start", "Start the proxy", { icon: "play", kind: step.state === "not-yet" ? "primary" : null });
  if (step.id === "provider") return step.state === "ready" ? to("#p-wsu-model", "Change", "edit", "ghost") : to("#p-wsu-model", "Add a model", "key", step.state === "not-yet" ? "primary" : null);
  if (step.id === "forge") {
    if (step.state === "ready") return null;
    const asked = forgesAsked(view.data?.snapshot?.triggers?.triggers);
    return asked.other && !asked.github ? to(hrefOf("connections"), "Connections", "git") : to("#p-wsu-github", "Connect GitHub", "git");
  }
  if (step.id === "trigger") return step.state === "ready" ? null : to("#p-wsu-first", "Choose one", "plus");
  return null;
}
const stepMark = (step) => (step.unread === true ? ui.mark() : step.state === "ready" ? ui.mark("ready") : step.state === "starting" ? ui.icon("running", { size: "sm" }) : step.state === "to-do" || step.state === "optional" ? ui.icon("clock", { size: "sm" }) : ui.mark("fix"));
/** What an operation this console started did, under its step: still going, or how it ended. */
function progressLine(view, progress) {
  if (!progress) return null;
  const said = SETUP_PROGRESS_STATES[progress.state][1];
  const stage = progress.stage === null ? null : SETUP_PROGRESS_STAGES[progress.stage];
  return html`<small role="status">${said}${stage === null || progress.state !== "starting" ? null : `: ${stage}`}${progress.atMs === null ? null : html`, ${exactTimeHtml(progress.atMs)}`}${progress.reason === null ? null : ` ${SETUP_REASON_TEXT[progress.reason]}`}</small>`;
}
function stepRow(view, state, step) {
  const word = step.state === "ready" ? null : `${wordOf(step)}: `;
  // A step another machine's doctor judged is done there: its proxy its own worker starts, asked from here; the rest on the machine.
  const there = !operator(view) || !elsewhere(view, step) ? null
    : step.id === "egress" ? hostOperation(view, { action: "egress-start", host: step.host, label: "Start its egress proxy", icon: "running", argv: [...FIRST_RUN_COMMANDS.up], cls: "wf-sys__l" })
      : ["worker", "provider"].includes(step.id) ? html`<small>That is ${step.host}, not this console's machine, so this step is done there. <a class="link" href="${hrefOf("host-settings", { name: step.host })}">Its settings</a></small>` : null;
  return html`<li class="su-s" data-setup-step="${step.id}" data-state="${step.unread === true ? "unread" : step.state}">${stepMark(step)}<span><b>${step.title}</b><small>${word}${parts(step.sentence)}</small>${step.state === "starting" ? null : progressLine(view, step.progress)}${there}${there !== null && step.id === "egress" ? null : terminal(view, step)}</span><span>${stepButton(view, state, step)}</span></li>`;
}
export function setupList(view) {
  const state = stateOf(view), starting = state.steps.filter((step) => step.state === "starting").length;
  const sub = `${state.ready} of ${state.total} ready${starting ? `, ${starting} starting` : ""}${state.unknown > 0 ? `, ${state.unknown} not known` : ""}`;
  const unread = !view.data?.snapshot || Boolean(view.data.snapshot.doctor?.unreachable);
  const doctor = state.doctor ? html`Doctor last ran on ${state.doctor.host}${state.doctor.at === null ? null : html`, ${timeHtml(state.doctor.at, view.now)}`}.` : unread ? "The doctor results could not be read." : "Doctor has not run yet.";
  const who = operator(view) ? (view.readOnly ? html`<p class="wf-say">${SETUP_WORDS.readOnly}</p>` : null) : html`<p class="wf-say">${SETUP_WORDS.viewerRole}</p>`;
  return wfCard({ title: "Getting ready", sub, body: html`${who}<ol class="su-list">${state.steps.map((step) => stepRow(view, state, step))}</ol><p class="wf-say">${state.sub}</p>${note(doctor)}${note(SETUP_WORDS.judged)}` });
}

// ---- services ----------------------------------------------------------------------------------------------------------------

/** The refusals a person meets on this page, whole, in the words of the preview that gives them. */
export const SETUP_REFUSALS = Object.freeze([
  ["setup-busy", "Another setup operation is running"], ["unsafe-entry", "The worker's files can be changed by others"], ["foreign-service", "The service is not this deployment's"],
  ["manager-unavailable", "The service manager does not answer"], ["unsafe-dependencies", "What the worker needs is not safe to change here"], ["unsupported", "Windows, or a system service"],
]);
/** How the last doctor run started here ended, where it did not simply finish: it belongs to no step of the list. */
function doctorEnd(view, state) {
  const last = state.facts.progress.filter((item) => item.step === "doctor").at(-1) ?? null;
  return last === null || last.state === "applied" ? null : html`<p class="wf-say">${ui.mark("fix")} <span><b>Doctor</b> ${progressLine(view, last)}</span></p>`;
}
/** Run doctor on this console's own machine: its setup child's where it is granted, else the request to its worker. */
function doctorAction(view, state) {
  if (allowed(view, state, "setup-doctor")) return acts([doing(view, state, "setup-doctor", "Run doctor", { icon: "doctor" })]);
  const host = selfOf(view);
  return hostOperation(view, { action: "host-doctor", host, label: "Run doctor", icon: "doctor", argv: [...FIRST_RUN_COMMANDS.doctor], cls: "wf-sys__l" });
}
/** The worker's or the receiver's row: what its service manager says, and the operations that state allows. */
function serviceRow(view, state, which, title, seen) {
  const service = state.facts.services?.[which] ?? null;
  const step = which === "worker" ? "worker" : "forge";
  const progress = state.facts.progress.filter((item) => item.step === step).at(-1) ?? null;
  const starting = progress?.state === "starting";
  const said = starting ? "starting" : service === null ? seen ?? (state.facts.enabled ? "being read" : "not known from here") : SETUP_SERVICE_STATES[service.state];
  const why = service?.reason ? html`. ${SETUP_REASON_WORDS[service.reason]}` : null;
  const act = (verb, label, options) => doing(view, state, `setup-${which}-${verb}`, label, options);
  const going = () => [act("stop", "Stop", { icon: "pause", kind: "ghost" }), act("restart", "Restart", { icon: "rerun", kind: "ghost" })];
  const buttons = starting ? going() : service === null || service.state === "refused" ? []
    : service.state === "not-installed" ? [act("install", "Install and start", { icon: "play" })]
      : [...(service.state === "running" ? going() : [act("start", "Start", { icon: "play" })]), act("uninstall", "Uninstall", { icon: "cancel", kind: "ghost" })];
  return [title, html`${said}${why}`, buttons.some(Boolean) ? html`<span class="formrow">${buttons}</span>` : ""];
}
/** The level doctor last gave a check on this machine, or null. */
function doctorLevel(view, test) {
  const self = selfOf(view);
  const row = doctorHostsOf(view.data?.snapshot).find((r) => !r.unreadable && (self === null || r.name === self));
  const levels = (Array.isArray(row?.checks) ? row.checks : []).filter((c) => typeof c?.id === "string" && test(c)).map((c) => c.level);
  return levels.length === 0 ? null : levels.includes("fail") ? "fail" : levels.includes("warn") ? "warn" : "ok";
}
const beats = (read) => {
  if (!read || !Array.isArray(read.hosts)) return "not known just now";
  const names = read.hosts.filter((h) => typeof h?.name === "string" && !h.unreadable).map((h) => h.name);
  return names.length > 0 ? `running on ${names.join(", ")}` : read.complete === false ? "not known: only a part of the heartbeats was read" : null;
};
export function setupServices(view) {
  const state = stateOf(view);
  const host = selfOf(view);
  const egress = state.steps.find((step) => step.id === "egress");
  const queue = state.steps.find((step) => step.id === "queue");
  const intake = view.data?.intake ?? null;
  const own = state.facts.console;
  const hostRow = (view.data?.snapshot?.hostBudgets ?? []).find?.((h) => h?.name === host) ?? null;
  const keeper = doctorLevel(view, (c) => /keeper/i.test(`${c.id} ${c.label ?? ""}`));
  const restart = own?.managed && canAct(view) ? ui.actForm({ action: "console-restart", label: "Restart", kind: ["sm", "ghost"], icon: "rerun" }) : "";
  const rows = [
    serviceRow(view, state, "worker", "Worker", hostRow ? "running" : null),
    serviceRow(view, state, "receiver", "Receiver", beats(intake?.receivers)?.replace(/^not known.*/, "") || null),
    ["Egress proxy", html`${egress.unread ? "not known" : egress.state === "ready" ? "running" : egress.state === "not-yet" ? "not running" : "not known until doctor runs"}. <a class="link" href="${hrefOf("network")}">${state.facts.allowlistCount === null ? "How many hosts it lets jobs reach is not known" : `Jobs reach ${state.facts.allowlistCount} hosts`}</a>`, egress.state === "ready" ? "" : doing(view, state, "setup-egress-start", "Start", { icon: "play" }) ?? ""],
    ["Valkey, the queue", queue.state === "ready" ? "answers" : "does not answer", ""],
    ["This console", own === null ? "running" : `running${own.version === null ? "" : ` ${own.version}`}, ${own.managed ? "as a service" : "in a terminal"}`, restart],
    // Issue #1311: no install or upgrade sets it up, so its state is said here and its command folds below.
    ["Model relay", html`${hostRow === null ? "not known until the worker runs" : relayStateText(hostRow.modelRelay)}. <a class="link" href="${hrefOf("settings-credentials")}">What jobs hold</a>`, ""],
    ["Network keeper", keeper === null ? "only for rootless Podman; doctor names none here" : keeper === "ok" ? "running" : "doctor has something to say about it", ""],
    ["GitHub poller", beats(intake?.pollers) ?? "none runs: only for GitHub without a webhook", ""],
    ["Watch collector", "says nothing of itself; its sources are under Automations, Watch", ""],
  ];
  const off = state.facts.enabled || !operator(view) ? null
    : html`<p class="wf-say">${ui.mark("fix")} <span><b>This console may not set its machine up.</b> ${state.facts.reason} ${state.facts.reasonCode === null || state.facts.reasonCode === undefined ? SETUP_WORDS.noGrant : null}</span></p>`;
  // What folds under the buttons: the same, in a terminal, and what no button here does.
  const more = [
    ["pi-dispatch", "service", "install"], ["pi-dispatch", "service", "install", "--receiver"], ["pi-dispatch", "service", "install", "--relay"], ["pi-dispatch", "up"], ["pi-dispatch-receiver", "poll"], ["pi-dispatch-receiver", "watch"], ["pi-dispatch", "service", "uninstall"],
    ...(state.facts.enabled ? [] : [[...SETUP_BOOTSTRAP_COMMAND], [...SETUP_BOOTSTRAP_INSTALLED], [...GRANT_COMMAND]]),
  ];
  const linger = "On Linux a user service stops when you sign out, unless an administrator once runs loginctl enable-linger with your account's name. No button can do that.";
  const refusals = html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>When a step is refused</b><span>and what to do</span></summary><div class="wf-fold__b"><ul class="wf-next">${SETUP_REFUSALS.map(([reason, title]) => html`<li>${ui.mark("fix")}<span><b>${title}</b><small>${SETUP_REASON_WORDS[reason]}</small></span></li>`)}</ul></div></details>`;
  const table = tableOf("Services", ["Service", "State", { name: "What you can do" }], rows, { stack: true });
  if (!operator(view)) return wfCard({ title: host === null ? "Services" : `Services on ${host}`, body: table });
  return wfCard({
    title: host === null ? "Services" : `Services on ${host}`,
    body: html`${off}${table}${[SETUP_WORDS.previews, SETUP_WORDS.start, SETUP_WORDS.uninstall].map((said) => note(said))}${doctorAction(view, state)}${doctorEnd(view, state)}${refusals}${ui.fallback(more, { host: linger })}`,
  });
}

// ---- a model, a first automation, a viewer -----------------------------------------------------------------------------------

export function setupModel(view) {
  if (!operator(view)) return null;
  const raw = view.data?.setup?.providerKeys;
  const held = raw ? heldModelsView({ inventory: raw }).held : null;
  const inventory = providerInventoryView(raw);
  const has = held === null ? "not known: the keys could not be read" : held.length === 0 ? "none yet" : [...new Set(held.map((m) => m.provider))].join(", ");
  const links = html`<a class="btn btn--sm" href="${hrefOf("connections")}#p-wce-subs">${ui.icon("key", { size: "sm" })}Sign in with ChatGPT or Claude</a><a class="btn btn--sm btn--ghost" href="${hrefOf("connections")}#p-provider-keys">Every key</a><a class="btn btn--sm btn--ghost" href="${hrefOf("models-edit")}">Strong and cheap model</a>`;
  return wfCard({
    title: "Sign in to a model",
    body: html`${props([["Set up now", has], ["Used by default", inventory.defaultProvider ?? "not published"], ["Saved", `write-only${selfOf(view) === null ? "" : ` on ${selfOf(view)}`}: never shown again, never in a chat`]])}${providerKeyEditor(view, inventory)}<div class="tk__acts">${links}</div>${note(SETUP_WORDS.noKey)}${note(SETUP_WORDS.subscription)}`,
  });
}

/** What happens next (#1365): the automations there are, when each schedule next starts, and where to start one now. */
function whatNext(view) {
  const s = view.data?.snapshot;
  const triggers = Array.isArray(s?.triggers?.triggers) ? s.triggers.triggers : [];
  if (triggers.length === 0) return null;
  const nextOf = (t) => (Array.isArray(s.schedulers) ? s.schedulers.find((x) => x?.key === t.id) : null)?.next ?? null;
  const rows = triggers.slice(0, 5).map((t, i) => {
    const index = Number.isSafeInteger(t?.index) ? t.index : i;
    const name = typeof t?.name === "string" && t.name !== "" ? t.name : typeof t?.id === "string" && t.id !== "" ? t.id : `Automation ${index + 1}`;
    const when = t?.off === true ? "off" : t?.type === "cron" ? (Number.isFinite(nextOf(t)) ? html`next ${timeHtml(nextOf(t), view.now)}` : "its next start is not known yet: a worker sets it") : "starts when its event comes";
    return html`<li>${ui.icon(t?.type === "cron" ? "clock" : "tag", { size: "sm" })}<span><b><a class="link" href="${hrefOf("trigger", { index })}">${name}</a></b><small>${when}${t?.type === "cron" && canAct(view) ? html` · <a class="link" href="${hrefOf("trigger-history", { index })}">Start it now</a>` : null}</small></span></li>`;
  });
  const more = triggers.length - rows.length;
  return html`<h3 class="wf-h3">What happens next</h3><ul class="wf-next">${rows}</ul>${more > 0 ? note(html`And ${more} more under <a class="link" href="${hrefOf("automation")}">Automations</a>.`) : null}`;
}

export function setupFirst(view) {
  if (!operator(view)) return null;
  const open = canAct(view);
  const row = ([id, recipe]) => html`<li>${ui.icon(recipe.icon, { size: "sm" })}<span><b>${open ? html`<a class="link" href="${hrefOf("trigger-add", { recipe: id })}">${recipe.title}</a>` : recipe.title}</b><small>${recipe.description}</small></span></li>`;
  return wfCard({
    title: "A first automation",
    body: html`${whatNext(view)}<ul class="wf-next">${Object.entries(TRIGGER_RECIPES).map(row)}</ul>${open ? html`<div class="tk__acts">${ui.btn({ href: hrefOf("starters"), label: "Choose a starter", icon: "plus", kind: ["sm"] })}${ui.btn({ href: hrefOf("trigger-add"), label: "Start from scratch", icon: "edit", kind: ["sm", "ghost"] })}</div>` : null}${note(open ? SETUP_WORDS.recipe : "This console is read-only, so it adds none.")}`,
  });
}

/** A viewer's one-use link. Its form's answer is private to the session that asked (`data-setup-private`). */
export function setupViewer(view) {
  if (!operator(view)) return null;
  const state = stateOf(view);
  const fold = ui.fallback([[...FIRST_RUN_COMMANDS.token]], { host: stepSentenceText(firstRunCommandHint(FIRST_RUN_COMMANDS.token)) });
  const link = ["Their link", "private, works once, for 60 seconds"];
  const revoke = html`${SETUP_WORDS.viewer} Revoke on <a class="link" href="${hrefOf("devices")}">Access</a>.`;
  if (!allowed(view, state, "setup-viewer-add")) return wfCard({ title: "Add a viewer", body: html`${props([link])}${note(view.readOnly ? "This console is read-only, so it invites no one." : "This console may not set its machine up, so a viewer is added on the machine.")}${note(revoke)}${fold}` });
  return wfCard({ title: "Add a viewer", body: html`${props([link])}<div data-setup-private="viewer">${actForm("setup-viewer-add", { label: "Preview", icon: "eye", fields: field("name", "Name", { required: true, max: 32 }) })}</div>${note(revoke)}${fold}` });
}

/** The GitHub App's step in words, by the setup's step: what is done and what comes next. */
const GITHUB_STEP_WORDS = Object.freeze({
  waiting: "Waiting for GitHub: create the App in the tab its form opened. GitHub then sends that tab back to this host, and the next step shows here.",
  created: "GitHub created the App. Nothing is written on this host yet.",
  written: "The App's key is written on this host. Install the App on the repositories its jobs work on, then read its installation back.",
  installed: "The App is installed, and its installation id written on this host. Restart the worker and the receiver from this host's page to use it.",
});
const SHAPE_WORDS = Object.freeze({ webhook: "the jobs' App, with a webhook", "no-webhook": "the jobs' App, no webhook", "merge-identity": "the merge identity's App" });

/**
 * Issue #1265 (closes `OQ-054`): the GitHub App, made from this page. With no setup running, the forms that start one:
 * the jobs' App (its receiver's address, or no webhook for the poller) and the merge identity's (issue #834), each
 * previewed and then confirmed as Create on GitHub, which writes nothing. A running one shows its step and the next
 * button: the pasted address GitHub sent the browser back to (a browser not on this host), Write the key, Install on
 * GitHub (a new tab), the installation id read back, and the key to other hosts, sealed to each host's key, a host that
 * publishes none with its reason and the fold. `setup github`'s command folds below, for a console without the grant.
 */
export function setupGithubApp(view) {
  const facts = view.data?.setup?.githubApp ?? { available: false, flow: null };
  const flow = facts.flow;
  const self = view.data?.snapshot?.doctorSelf;
  const host = typeof self === "string" && self !== "" ? self : "this host";
  const fold = ui.fallback([[...FIRST_RUN_COMMANDS.github]], { host: stepSentenceText(firstRunCommandHint(FIRST_RUN_COMMANDS.github)) });
  if (view.role !== "operator") {
    if (!flow) return null;
    return wfCard({ title: "GitHub App", sub: SHAPE_WORDS[flow.shape], body: html`<p class="wf-sys__l">${flow.running ? GITHUB_STEP_WORDS[flow.step] ?? "" : "The last setup ended."}${flow.app ? ` The App is ${flow.app.slug}.` : null}</p>` });
  }
  const ended = flow && !flow.running ? html`<p class="wf-sys__l" role="status">The last setup${flow.app ? `, of ${flow.app.slug} (id ${flow.app.id}),` : ""} ended: ${githubAppReasonWords(flow.ended ?? "session-ended", { host })}</p>` : null;
  if (view.readOnly) return wfCard({ title: "GitHub App", body: html`<p class="wf-sys__l">This console is read-only, so it creates no GitHub App.</p>${fold}` });
  if (!facts.available) return wfCard({ title: "GitHub App", body: html`<p class="wf-sys__l">This console cannot make a GitHub App, so it is made on the machine itself.</p>${fold}` });
  if (!flow || !flow.running) {
    const shapes = [{ value: "webhook", label: "Its webhook goes to my receiver" }, { value: "no-webhook", label: "No webhook: the poller brings its events" }];
    const nameHint = "Optional: GitHub's App names are unique; by default pi-dispatch and this host's name.";
    const jobs = actForm("github-app-create", { label: "Preview creating the App", fields: html`${field("shape", "Its events", { options: shapes, value: "webhook" })}${field("webhookUrl", "Your receiver's public address, for the webhook", { placeholder: "https://", max: 512 })}${field("org", "An organization (optional)", { max: 39, hint: "Leave empty to create it under the GitHub account the browser is signed in to." })}${field("name", "Its name (optional)", { max: 64, hint: nameHint })}` });
    const merge = html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>The merge identity's App</b></summary><div class="wf-fold__b"><p class="wf-sys__l">A second App, held by the worker alone, that approves and merges what a merge grant's gate decided: no events and no webhook.</p>${actForm("github-app-create", { label: "Preview creating it", hidden: [["shape", "merge-identity"]], fields: html`${field("org", "An organization (optional)", { max: 39, id: "gh-merge-org" })}${field("name", "Its name (optional)", { max: 64, id: "gh-merge-name", hint: nameHint })}` })}</div></details>`;
    return wfCard({ title: "GitHub App", sub: `on ${host}`, body: html`${ended}${SETUP_GITHUB_NOTICE.map((said) => html`<p class="wf-sys__l">${said}</p>`)}${jobs}${merge}${fold}` });
  }
  const id = [["id", flow.id]];
  const who = html`<p class="wf-sys__l">${flow.person} started it${Number.isSafeInteger(flow.startedAt) ? html` ${timeHtml(flow.startedAt, view.now)}` : null}: ${flow.name}, ${SHAPE_WORDS[flow.shape]}${flow.org ? `, for ${flow.org}` : ""}. Only that sign-in takes its next step.</p>`;
  const refused = flow.refusals.length > 0 ? html`<p class="wf-sys__l" role="status">${flow.refusals.length === 1 ? "A way back was refused" : `${flow.refusals.length} ways back were refused`}: ${githubAppReasonWords(flow.refusals.at(-1), { host })}</p>` : null;
  const stop = actForm("github-app-end", { label: flow.step === "installed" ? "Preview finishing the setup" : "Preview stopping the setup", hidden: id });
  const app = flow.app ? html`<p class="wf-sys__l">The App is ${ui.outLink({ href: `https://github.com/apps/${flow.app.slug}`, label: flow.app.slug })}, id ${flow.app.id}${flow.app.owner ? `, owned by ${flow.app.owner}` : ""}.</p>` : null;
  let next = null;
  if (flow.step === "waiting") {
    next = actForm("github-app-callback", { label: "Preview handing it over", hidden: id, fields: field("address", "The address GitHub sent your browser back to", { max: 2048, placeholder: `http://127.0.0.1:${flow.port ?? ""}/callback?code=`, hint: `Only where your browser is not on ${host}: GitHub's tab then fails to load, and its address starts http://127.0.0.1:${flow.port ?? ""}/callback. Copy the whole address from that tab.` }) });
  } else if (flow.step === "created") {
    next = actForm("github-app-write", { label: "Preview writing the key", hidden: id });
  } else if (flow.step === "written" || flow.step === "installed") {
    const install = flow.app ? html`<p class="wf-sys__l">${ui.outLink({ href: `https://github.com/apps/${flow.app.slug}/installations/new`, label: "Install the App on GitHub", btn: "sm" })}</p>` : null;
    const inst = actForm("github-app-installation", { label: "Preview reading the installation", hidden: id, fields: field("installation", "Its installation (optional)", { max: 20, hint: "Only where GitHub lists the App on more than one account: the number the preview names." }) });
    const pem = flow.app ? `${flow.shape === "merge-identity" ? "merge-app" : "github-app"}-${flow.app.slug}.pem` : "the key file";
    const others = settingHosts(view).filter((h) => h !== self);
    const share = others.length === 0 ? null : html`<div><p class="wf-sys__l">Other hosts whose jobs use the App need its key too, sealed to each host's own key on the way:</p><ul class="wf-next">${others.map((h) => {
      const blocked = hostSealBlocked(view, h);
      return html`<li>${blocked === null ? html`<b class="wf-mono">${h}</b> ${actForm("github-app-share", { label: "Preview copying the key", hidden: [...id, ["host", h]] })}` : html`<div><p class="wf-sys__l">${blocked} Upgrade its worker from its page, or copy the key file there yourself.</p>${ui.fallback([["scp", pem, `${h}:<deployment folder>/`]])}</div>`}</li>`;
    })}</ul></div>`;
    next = html`${install}${inst}${share}`;
  }
  return wfCard({ title: "GitHub App", sub: `on ${host}`, body: html`<p class="wf-sys__l" role="status">${GITHUB_STEP_WORDS[flow.step] ?? ""}</p>${who}${app}${refused}${next}${stop}` });
}

export const SETUP_PANELS = Object.freeze([["p-wsu-list", setupList], ["p-wsu-services", setupServices], ["p-wsu-ask", (view) => askPanel(view, { id: "wsu-say" })], ["p-wsu-github", setupGithubApp], ["p-wsu-model", setupModel], ["p-wsu-first", setupFirst], ["p-wsu-viewer", setupViewer]]);
