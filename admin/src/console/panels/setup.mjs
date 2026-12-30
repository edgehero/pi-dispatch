/**
 * Set up by hand (issue #774; since issue #1762 behind Do it by hand of the WorkSetupCalm card, and what the address shows once pi-dispatch is
 * set up). While nothing stands, `/setup` asks its one question instead (`panels/setup-talk.mjs`), and these stand empty.
 *
 *   p-wsuc-app    the GitHub App while it is made from this page (#1265), empty otherwise;
 *   p-wsuc-hand   the list: each step that is left with its button, what is there, a viewer's link and doctor;
 *   p-wsuc-model  a model: a subscription's sign-in, or a write-only provider key;
 *   p-wsuc-rest   the services, doctor, a first automation, the GitHub App, a viewer's one-use link, the Assistant, and the same in a terminal.
 *
 * A panel is drawn once per role, so none holds a sign-in name, an address or a key. A command is only ever folded.
 */
import { relayStateText } from "./credentials.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { field } from "./config-ui.mjs";
import { ageText, canAct, hostOperation, hostSealBlocked, settingHosts, timeHtml } from "./common.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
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
import { askBody } from "./first-run.mjs";
import { setupIsQuiet } from "./setup-talk.mjs";

/** One action: a button alone, or a form with fields, whose controls stand apart from each other as every card's do. */
function actForm(action, { fields = null, hidden = [], label, icon = null, kind = null }) {
  const kinds = [...(kind === null ? [] : [kind]), "sm"];
  if (fields === null) return ui.actForm({ action, hidden, label, icon, kind: kinds });
  return html`<form class="act wf-cardform" data-action="${action}" autocomplete="off"><fieldset data-config-controls disabled>${hidden.map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}${fields}<div class="tk__acts">${ui.btn({ label, type: "submit", kind: kinds, icon })}</div></fieldset></form>`;
}

/** The card's own words, for the ledger, the docs and the tests. */
export const SETUP_WORDS = Object.freeze({
  hand: "Do it by hand",
  stays: "The same list is at this address once pi-dispatch is set up.",
  judged: "Judged from each machine's heartbeat and doctor, live.",
  previews: "Each previews first: the service file, jobs in line it would take, schedules it arms, and what starting it could spend.",
  start: "Starting a worker takes the jobs in line and what comes later. Stop and Restart can interrupt a job, and undo no spending.",
  uninstall: "Uninstall takes away that one service. The queue, the proxy, your files and what waits in line stay.",
  noKey: "Saving a key makes no paid call. Doctor says whether a job would find it, and the first run whether the provider takes it.",
  subscription: "Check your provider's terms for your plan first.",
  recipe: "Each opens a filled-in form. Its preview shows the change to the triggers file before anything is saved.",
  key: "Write-only: a key is never shown again, and never goes in a chat.",
  link: "It works once, for a day. They see where work is, and no titles or text.",
  viewerRole: "An operator does these steps. Their progress shows here.",
  readOnly: "This console is read-only, so it changes nothing here. The commands under Or in a terminal still work on the machine.",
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

/** A step's commands, for the fold of the terminal (#1293). Doctor is a button of its own, so no step lists it. */
function commandsOf(step) {
  const commands = (step.commands ?? []).filter((argv) => !(argv.length === 2 && argv[0] === "pi-dispatch" && argv[1] === "doctor"));
  return step.id === "trigger" && step.state !== "ready" ? [...commands, ["/dispatch"]] : commands;
}
/** Whether a step was judged on another machine than this console's own, whose services the setup child cannot reach. */
const elsewhere = (view, step) => typeof step.host === "string" && step.host !== "" && step.state !== "ready" && step.state !== "optional" && step.host !== selfOf(view);
/**
 * The one button of a step, or null: a step that is ready asks for nothing, but for a model, which may change. `lead` is the step that is
 * next, whose button is the page's one solid one.
 */
function stepButton(view, state, step, lead = false) {
  if (!canAct(view)) return null;
  if (elsewhere(view, step) && ["worker", "egress", "provider"].includes(step.id)) return null;
  const look = lead ? { kind: ["primary"] } : {};
  const to = (href, label, icon, kind = null) => ui.btn({ href, label, icon, kind: lead ? ["primary"] : [...(kind === null ? [] : [kind]), "sm"] });
  const operation = (name, label, options = {}) => (allowed(view, state, name) ? (lead ? ui.actForm({ action: name, label, ...options, ...look }) : actForm(name, { label, ...options })) : null);
  if (step.id === "worker") {
    if (step.state === "starting") return doing(view, state, "setup-worker-stop", "Stop", { icon: "pause", kind: "ghost" });
    if (step.state === "ready") return null;
    const service = state.facts.services?.worker?.state;
    if (service === "not-installed") return operation("setup-worker-install", "Install and start", { icon: "play" });
    return service === "stopped" ? operation("setup-worker-start", "Start the worker", { icon: "play" }) : null;
  }
  if (step.id === "egress") return step.state === "ready" || step.state === "optional" ? null : operation("setup-egress-start", "Start the proxy", { icon: "play" });
  if (step.id === "provider") return step.state === "ready" ? to("#p-wsuc-model", "Change", null, "ghost") : to("#p-wsuc-model", "Add a model", "key");
  if (step.id === "forge") {
    if (step.state === "ready") return null;
    const asked = forgesAsked(view.data?.snapshot?.triggers?.triggers);
    return asked.other && !asked.github ? to(hrefOf("connections"), "Connections", "git") : to(state.facts.githubApp.flow?.running ? "#p-wsuc-app" : "#su-github", "Connect GitHub", "git");
  }
  if (step.id === "trigger") return step.state === "ready" ? null : to("#su-first", "Choose one", lead ? "bolt" : null);
  return null;
}
const stepMark = (step) => (step.unread === true ? ui.mark() : step.state === "ready" ? ui.mark("ready") : step.state === "starting" ? ui.icon("running", { size: "sm" }) : ui.icon(STEP_ICONS[step.id], { size: "sm" }));
/** What an operation this console started did, under its step: still going, or how it ended. */
function progressLine(view, progress) {
  if (!progress) return null;
  const said = SETUP_PROGRESS_STATES[progress.state][1];
  const stage = progress.stage === null ? null : SETUP_PROGRESS_STAGES[progress.stage];
  return html`<small role="status">${said}${stage === null || progress.state !== "starting" ? null : `: ${stage}`}${progress.atMs === null ? null : html`, ${exactTimeHtml(progress.atMs)}`}${progress.reason === null ? null : ` ${SETUP_REASON_TEXT[progress.reason]}`}</small>`;
}
/** A step another machine's doctor judged is done there: its proxy its own worker starts, asked from here; the rest on that machine. */
function thereOf(view, step) {
  if (!operator(view) || !elsewhere(view, step)) return null;
  if (step.id === "egress") return hostOperation(view, { action: "egress-start", host: step.host, label: "Start its egress proxy", icon: "running", argv: [...FIRST_RUN_COMMANDS.up], cls: "wf-sys__l" });
  if (!["worker", "provider"].includes(step.id)) return null;
  return html`<small>That is ${step.host}, not this console's machine, so this step is done there. <a class="link" href="${hrefOf("host-settings", { name: step.host })}">Its settings</a></small>`;
}
/**
 * Why a step matters, in a sentence or two, and what doing it is called. A step's own sentence says how it stands; `left` says it in a few
 * words where the step waits for nothing but a person's choice, and nothing was found wrong.
 */
const STEP_ICONS = Object.freeze({ deployment: "folder", queue: "queue", token: "key", worker: "play", egress: "globe", provider: "key", trigger: "bolt", forge: "git" });
export const SETUP_STEPS = Object.freeze({
  deployment: Object.freeze({ next: "Find the deployment folder", why: "This console reads its files there.", ready: "pi-dispatch is found" }),
  queue: Object.freeze({ next: "Start the queue", why: "Everything waits in it, so nothing can start without it.", ready: "Its queue answers" }),
  token: Object.freeze({ next: "Sign in again", why: "This console could not say who you are.", ready: "You are signed in" }),
  worker: Object.freeze({ next: "Start the worker", why: "It does the jobs, so nothing starts until one runs.", ready: "A worker is running" }),
  egress: Object.freeze({ next: "Start the network proxy", why: "Every job goes out through it. Until it runs, a job is stopped before it spends anything.", ready: "The network proxy is running" }),
  provider: Object.freeze({ next: "Add a model", why: "A job needs one to work with: a key, or a subscription you have.", ready: "A model" }),
  trigger: Object.freeze({ next: "Choose a first automation", why: "It starts work by itself. You can also give pi a task without one.", left: "fix issues, tidy a folder, or answer @pi", ready: "A first automation" }),
  forge: Object.freeze({ next: "Connect GitHub", why: "Then pi can read your issues and open pull requests. Without it pi works in a folder.", left: "only for work on a forge", ready: "GitHub, or another forge" }),
});
/** What a step is called where it is left: a forge that is not GitHub is no GitHub to connect. */
const stepTitle = (view, step) => {
  if (step.id !== "forge") return SETUP_STEPS[step.id].next;
  const asked = forgesAsked(view.data?.snapshot?.triggers?.triggers);
  return asked.other && !asked.github ? "Connect your forge" : SETUP_STEPS.forge.next;
};
/**
 * The step that is a person's now: the first that is neither ready nor starting nor only for some work, in the order a job needs them. One
 * that could not be read comes after one that was: nothing says yet that it is to be done.
 */
export function nextStepOf(steps) {
  const open = steps.filter((step) => step.state !== "ready" && step.state !== "starting" && step.state !== "optional");
  return open.find((step) => step.unread !== true) ?? open[0] ?? null;
}
const saidOf = (step) => html`<small>${step.state === "ready" ? null : `${wordOf(step)}: `}${parts(step.sentence)}</small>`;
const attrsOf = (step) => html` data-setup-step="${step.id}" data-state="${step.unread === true ? "unread" : step.state}"`;
/** A step that is left, in the few words it has for that; its own sentence where doctor or a read has something to say of it. */
const leftSaid = (step) => (SETUP_STEPS[step.id].left !== undefined && step.unread !== true && (step.state === "optional" || step.id === "trigger") ? html`<small>${SETUP_STEPS[step.id].left}</small>` : saidOf(step));
/** One step as a line: its mark, what it is called, how it stands, and its button. */
function stepLine(view, state, step, lead = false) {
  const ready = step.state === "ready";
  const title = ready ? SETUP_STEPS[step.id].ready : step.state === "starting" ? step.title : stepTitle(view, step);
  const small = ready ? (step.id === "token" ? html`<small>${operator(view) ? (view.readOnly ? "to look only: this console is read-only" : "and may change things") : "to look along"}</small>` : ["worker", "trigger", "provider"].includes(step.id) ? saidOf(step) : null) : leftSaid(step);
  return html`<li${attrsOf(step)}><a>${stepMark(step)}<span>${title}${lead && !small ? html`<small>${SETUP_STEPS[step.id].why}</small>` : null}${small}${step.state === "starting" ? null : progressLine(view, step.progress)}${ready ? null : thereOf(view, step)}</span></a>${stepButton(view, state, step, lead)}</li>`;
}
const stepLines = (rows) => html`<ul class="cl cl--say cl--act">${rows}</ul>`;
const startingOf = (state) => state.steps.filter((step) => step.state === "starting").length;

/** The steps nobody asks about once each is there: where pi-dispatch is, its queue, who you are, the worker and the network proxy. */
const BASE = Object.freeze(["deployment", "queue", "token", "worker", "egress"]);
/**
 * `p-wsuc-hand`, Do it by hand: every step that is left with its button, the one that is a person's now first and with why it matters, what is
 * there in a few lines, and the three things that need no step before them. A viewer reads the states alone.
 */
export function setupHand(view) {
  const state = stateOf(view), next = nextStepOf(state.steps), starting = startingOf(state), left = state.total - state.ready;
  const sub = [left === 0 ? "nothing left" : `${left} of ${state.total} left`, starting > 0 ? `${starting} starting` : null, state.unknown > 0 ? `${state.unknown} not known` : null].filter(Boolean).join(", ");
  const base = state.steps.filter((step) => BASE.includes(step.id)), there = base.every((step) => step.state === "ready");
  const own = services(view), ghost = (href, label) => (operator(view) ? ui.btn({ href, label, kind: ["sm", "ghost"] }) : null);
  const line = (mark, title, small, button, attrs = null) => html`<li${attrs}><a>${mark}<span>${title}<small>${small}</small></span></a>${button}</li>`;
  const ready = there ? line(ui.mark("ready"), "Its queue, the network proxy and the worker", selfOf(view) === null ? "running" : `running on ${selfOf(view)}`, ghost("#su-services", own.title)) : null;
  // The step that is next leads the list; the others keep the order a job needs them in.
  const steps = [...(next === null ? [] : [next]), ...state.steps.filter((step) => step !== next && !(there && BASE.includes(step.id)))];
  const undo = view.data?.setupTalk?.undoable === true && canAct(view) ? line(ui.icon("done", { size: "sm" }), "What the questions set up", "its projects, limits and automations", ui.actForm({ action: "setup-talk-undo", label: "Undo all of it", kind: ["sm", "ghost"] })) : null;
  const more = operator(view) ? [line(ui.icon("eye", { size: "sm" }), "Let someone look along", "a link that works once", ui.btn({ href: "#su-viewer", label: "Make a link", kind: ["sm"] })), line(ui.icon("beat", { size: "sm" }), "Run doctor", "it checks all of this again", ghost("#su-doctor", "Run doctor"))] : [];
  const who = operator(view) ? (view.readOnly ? note(SETUP_WORDS.readOnly) : null) : note(SETUP_WORDS.viewerRole);
  return wfCard({ title: SETUP_WORDS.hand, sub, body: html`${stepLines([...steps.map((step) => stepLine(view, state, step, step === next)), ready, undo, ...more])}${who}${canAct(view) && view.data?.setupTalk?.state === "open" ? note(SETUP_WORDS.stays) : null}` });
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
/** The services of this console's own machine: what each is, how it stands and what a person can do to it, with how many do not run. */
function services(view) {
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
    ["Egress proxy", html`${egress.held ? LEFT_OUT_TEXT : egress.unread ? "not known" : egress.state === "ready" ? "running" : egress.state === "not-yet" ? "not running" : "not known until doctor runs"}. <a class="link" href="${hrefOf("network")}">${state.facts.allowlistCount === null ? "How many hosts it lets jobs reach is not known" : `Jobs reach ${state.facts.allowlistCount} hosts`}</a>`, egress.state === "ready" ? "" : doing(view, state, "setup-egress-start", "Start", { icon: "play" }) ?? ""],
    ["Valkey, the queue", queue.state === "ready" ? "answers" : "does not answer", ""],
    ["This console", own === null ? "running" : `running${own.version === null ? "" : ` ${own.version}`}, ${own.managed ? "as a service" : "in a terminal"}`, restart],
    // Issue #1311: no install or upgrade sets it up, so its state is said here and its command folds below.
    ["Model relay", html`${hostRow === null ? (host === null && view.role === "agent" ? "not in an agent's read" : "not known until the worker runs") : relayStateText(hostRow.modelRelay, hostRow)}. <a class="link" href="${hrefOf("settings-credentials")}">What jobs hold</a>`, ""],
    ["Network keeper", view.role === "agent" && doctorHostsOf(view.data?.snapshot).length > 0 ? LEFT_OUT_TEXT : keeper === null ? "only for rootless Podman; doctor names none here" : keeper === "ok" ? "running" : "doctor has something to say about it", ""],
    ["GitHub poller", beats(intake?.pollers) ?? "none runs: only for GitHub without a webhook", ""],
    ["Watch collector", "says nothing of itself; its sources are under Automations, Watch", ""],
  ];
  const off = state.facts.enabled || !operator(view) ? null
    : html`<p class="wf-say">${ui.mark("fix")} <span><b>This console may not set its machine up.</b> ${state.facts.reason} ${state.facts.reasonCode === null || state.facts.reasonCode === undefined ? SETUP_WORDS.noGrant : null}</span></p>`;
  const refusals = html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>When a step is refused</b><span>and what to do</span></summary><div class="wf-fold__b"><ul class="wf-next">${SETUP_REFUSALS.map(([reason, title]) => html`<li>${ui.mark("fix")}<span><b>${title}</b><small>${SETUP_REASON_WORDS[reason]}</small></span></li>`)}</ul></div></details>`;
  const table = tableOf("Services", ["Service", "State", { name: "What you can do" }], rows, { stack: true });
  return {
    title: host === null ? "Services" : `Services on ${host}`,
    small: servicesSaid(rows),
    body: operator(view) ? html`${off}${table}${[SETUP_WORDS.previews, SETUP_WORDS.start, SETUP_WORDS.uninstall].map((said) => note(said))}${refusals}` : table,
  };
}
/** How many of the four a job needs are said to run: the worker, the receiver, the proxy and the queue. What is not known is no count. */
function servicesSaid(rows) {
  const said = rows.slice(0, 4).map(([, state]) => String(state));
  const running = said.filter((text) => /^(running|answers)/.test(text)).length;
  const known = said.filter((text) => !/not known|being read/.test(text)).length;
  return `${running} of 4 running${known < 4 ? `, ${4 - known} not known` : ""}`;
}
/** Every command of the page, a step a line, and what no button here does. An operator's. */
function terminalBody(view) {
  const state = stateOf(view);
  const of = state.steps.map((step) => [step, commandsOf(step)]).filter(([, commands]) => commands.length > 0);
  const more = [
    ["pi-dispatch", "service", "install"], ["pi-dispatch", "service", "install", "--receiver"], ["pi-dispatch", "service", "install", "--relay"], ["pi-dispatch", "up"], ["pi-dispatch-receiver", "poll"], ["pi-dispatch-receiver", "watch"], ["pi-dispatch", "service", "uninstall"],
    ...(state.facts.enabled ? [] : [[...SETUP_BOOTSTRAP_COMMAND], [...SETUP_BOOTSTRAP_INSTALLED], [...GRANT_COMMAND]]),
  ];
  const linger = "On Linux a user service stops when you sign out, unless an administrator once runs loginctl enable-linger with your account's name. No button can do that.";
  const row = (title, commands, host) => html`<div><b>${title}</b>${ui.fallback(commands.map((argv) => [...argv]), { host })}</div>`;
  return html`${of.map(([step, commands]) => { const hint = commands.map((argv) => firstRunCommandHint(argv)).find((h) => h !== null) ?? null; return row(step.state === "ready" ? SETUP_STEPS[step.id].ready : stepTitle(view, step), commands, hint === null ? null : stepSentenceText(hint)); })}${row("The services", more, linger)}`;
}

// ---- a model, a first automation, a viewer -----------------------------------------------------------------------------------

export function setupModel(view) {
  if (!operator(view)) return null;
  const raw = view.data?.setup?.providerKeys;
  const held = raw ? heldModelsView({ inventory: raw }).held : null;
  const inventory = providerInventoryView(raw);
  const has = held === null ? "not known: the keys could not be read" : held.length === 0 ? "none yet" : [...new Set(held.map((m) => m.provider))].join(", ");
  const signIn = hrefOf("connections-subscriptions");
  const links = html`<a class="btn btn--sm btn--ghost" href="${hrefOf("connections")}#p-wcc-keyall">Every key</a><a class="btn btn--sm btn--ghost" href="${hrefOf("models-edit")}">Strong and cheap model</a>`;
  // The third button opens here: a fold that looks like the two beside it, and stays as the reader left it (`foldsIn`).
  const key = html`<details class="ways__d su-k" id="su-key"><summary class="btn btn--sm">${ui.icon("key", { size: "sm" })}<b>An API key</b></summary><div class="ways__b">${props([["Set up now", has], ["Used by default", inventory.defaultProvider ?? "not published"]])}${providerKeyEditor(view, inventory)}<div class="tk__acts">${links}</div>${note(SETUP_WORDS.noKey)}</div></details>`;
  return wfCard({
    title: held !== null && held.length > 0 ? "Add another model" : "Add a model",
    body: html`<div class="tk__acts">${ui.btn({ href: signIn, label: "Sign in with ChatGPT", icon: "plug", kind: ["sm"] })}${ui.btn({ href: signIn, label: "Claude subscription", icon: "plug", kind: ["sm"] })}${key}</div>${note(`${SETUP_WORDS.subscription} ${SETUP_WORDS.key}`)}`,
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

function firstBody(view) {
  const open = canAct(view);
  const row = ([id, recipe]) => html`<li>${ui.icon(recipe.icon, { size: "sm" })}<span><b>${open ? html`<a class="link" href="${hrefOf("trigger-add", { recipe: id })}">${recipe.title}</a>` : recipe.title}</b><small>${recipe.description}</small></span></li>`;
  return html`${whatNext(view)}<ul class="wf-next">${Object.entries(TRIGGER_RECIPES).map(row)}</ul>${open ? html`<div class="tk__acts">${ui.btn({ href: hrefOf("starters"), label: "Choose a starter", icon: "plus", kind: ["sm"] })}${ui.btn({ href: hrefOf("trigger-add"), label: "Start from scratch", icon: "edit", kind: ["sm", "ghost"] })}</div>` : null}${note(open ? SETUP_WORDS.recipe : "This console is read-only, so it adds none.")}`;
}

/** A viewer's one-use link, good for a day (issue #1734). Its form's answer is private to the session that asked (`data-setup-private`). */
function viewerBody(view) {
  const state = stateOf(view);
  const fold = ui.fallback([[...FIRST_RUN_COMMANDS.token]], { host: stepSentenceText(firstRunCommandHint(FIRST_RUN_COMMANDS.token)) });
  const said = note(html`${SETUP_WORDS.link} Revoke on <a class="link" href="${hrefOf("devices")}">Access</a>.`);
  if (!allowed(view, state, "setup-viewer-add")) return html`${note(view.readOnly ? "This console is read-only, so it invites no one." : "This console may not set its machine up, so a viewer is added on the machine.")}${fold}`;
  return html`<div data-setup-private="viewer">${actForm("setup-viewer-add", { label: "Make a link", icon: "eye", fields: field("name", "Name", { required: true, max: 32 }) })}</div>${said}${fold}`;
}

/** The GitHub App's step in words, by the setup's step: what is done and what comes next. */
const GITHUB_STEP_WORDS = Object.freeze({
  waiting: "Waiting for GitHub: create the App in the tab its form opened.",
  created: "GitHub created the App. Nothing is written on this host yet.",
  written: "Its key is on this host. Install the App on its repositories, then read that back.",
  installed: "It is installed on GitHub. Restart the worker and the receiver to use it.",
});
const SHAPE_WORDS = Object.freeze({ webhook: "the jobs' App, with a webhook", "no-webhook": "the jobs' App, no webhook", "merge-identity": "the merge identity's App" });

/**
 * Issue #1265 (closes `OQ-054`): the GitHub App, made from this page. With no setup running, the forms that start one stand under The rest of
 * it: the jobs' App (its receiver's address, or no webhook for the poller) and the merge identity's (issue #834), each previewed and then
 * confirmed as Create on GitHub, which writes nothing. A running one leads the page as a panel of its own (`setupGithubApp`), with its step
 * and the next button: the pasted address GitHub sent the browser back to (a browser not on this host), Write the key, Install on GitHub (a
 * new tab), the installation id read back, and the key to other hosts, sealed to each host's key, a host that publishes none with its reason
 * and the fold. `setup github`'s command folds below, for a console without the grant.
 */
const githubFlowOf = (view) => view.data?.setup?.githubApp?.flow ?? null;
function githubStart(view) {
  const facts = view.data?.setup?.githubApp ?? { available: false, flow: null }, flow = facts.flow, host = selfOf(view) ?? "this host";
  const fold = ui.fallback([[...FIRST_RUN_COMMANDS.github]], { host: stepSentenceText(firstRunCommandHint(FIRST_RUN_COMMANDS.github)) });
  const ended = flow && !flow.running ? html`<p class="wf-sys__l" role="status">The last setup${flow.app ? `, of ${flow.app.slug} (id ${flow.app.id}),` : ""} ended: ${githubAppReasonWords(flow.ended ?? "session-ended", { host })}</p>` : null;
  if (view.readOnly) return html`<p class="wf-sys__l">This console is read-only, so it creates no GitHub App.</p>${fold}`;
  if (!facts.available) return html`<p class="wf-sys__l">This console cannot make a GitHub App, so it is made on the machine itself.</p>${fold}`;
  const shapes = [{ value: "webhook", label: "Its webhook goes to my receiver" }, { value: "no-webhook", label: "No webhook: the poller brings its events" }];
  const nameHint = "Optional: GitHub's App names are unique; by default pi-dispatch and this host's name.";
  const jobs = actForm("github-app-create", { label: "Preview creating the App", fields: html`${field("shape", "Its events", { options: shapes, value: "webhook" })}${field("webhookUrl", "Your receiver's public address, for the webhook", { placeholder: "https://", max: 512 })}${field("org", "An organization (optional)", { max: 39, hint: "Leave empty to create it under the GitHub account the browser is signed in to." })}${field("name", "Its name (optional)", { max: 64, hint: nameHint })}` });
  const merge = html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>The merge identity's App</b></summary><div class="wf-fold__b"><p class="wf-sys__l">A second App, held by the worker alone, that approves and merges what a merge grant's gate decided: no events and no webhook.</p>${actForm("github-app-create", { label: "Preview creating it", hidden: [["shape", "merge-identity"]], fields: html`${field("org", "An organization (optional)", { max: 39, id: "gh-merge-org" })}${field("name", "Its name (optional)", { max: 64, id: "gh-merge-name", hint: nameHint })}` })}</div></details>`;
  return html`${ended}${SETUP_GITHUB_NOTICE.map((said) => html`<p class="wf-sys__l">${said}</p>`)}${jobs}${merge}${fold}`;
}
export function setupGithubApp(view) {
  const flow = githubFlowOf(view);
  if (flow === null || (!flow.running && operator(view))) return html``;
  if (!operator(view)) return wfCard({ title: "GitHub App", sub: SHAPE_WORDS[flow.shape], body: html`<p class="wf-sys__l">${flow.running ? GITHUB_STEP_WORDS[flow.step] ?? "" : "The last setup ended."}${flow.app ? ` The App is ${flow.app.slug}.` : null}</p>` });
  const self = selfOf(view), host = self ?? "this host";
  if (view.readOnly) return html``;
  const id = [["id", flow.id]];
  const refused = flow.refusals.length > 0 ? html`<p class="wf-sys__l" role="status">${flow.refusals.length === 1 ? "A way back was refused" : `${flow.refusals.length} ways back were refused`}: ${githubAppReasonWords(flow.refusals.at(-1), { host })}</p>` : null;
  const who = html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>Started by</b><span>${flow.person}</span></summary><div class="wf-fold__b"><p class="wf-sys__l">${flow.person} started it${Number.isSafeInteger(flow.startedAt) ? html` ${timeHtml(flow.startedAt, view.now)}` : null}: ${flow.name}, ${SHAPE_WORDS[flow.shape]}${flow.org ? `, for ${flow.org}` : ""}. Only that sign-in takes its next step.</p>${flow.step === "waiting" ? null : refused}</div></details>`;
  const stop = actForm("github-app-end", { label: flow.step === "installed" ? "Preview finishing the setup" : "Preview stopping", hidden: id });
  const app = flow.app ? html`<p class="wf-sys__l">The App is ${ui.outLink({ href: `https://github.com/apps/${flow.app.slug}`, label: flow.app.slug })}, id ${flow.app.id}${flow.app.owner ? `, owned by ${flow.app.owner}` : ""}.</p>` : null;
  let next = null;
  if (flow.step === "waiting") {
    next = actForm("github-app-callback", { label: "Preview handing it over", hidden: id, fields: field("address", "The address GitHub sent you back to", { max: 2048, placeholder: `http://127.0.0.1:${flow.port ?? ""}/callback?code=`, hint: `Only if your browser is not on ${host}: the failed tab's whole address.` }) });
  } else if (flow.step === "created") {
    next = actForm("github-app-write", { label: "Preview writing the key", hidden: id });
  } else if (flow.step === "written" || flow.step === "installed") {
    const install = flow.app ? html`<p class="wf-sys__l">${ui.outLink({ href: `https://github.com/apps/${flow.app.slug}/installations/new`, label: "Install the App on GitHub", btn: "sm" })}</p>` : null;
    const inst = actForm("github-app-installation", { label: "Preview reading the installation", hidden: id, fields: field("installation", "Its installation (optional)", { max: 20, hint: "Only with more than one account: the number the preview names." }) });
    const pem = flow.app ? `${flow.shape === "merge-identity" ? "merge-app" : "github-app"}-${flow.app.slug}.pem` : "the key file";
    const others = settingHosts(view).filter((h) => h !== self);
    const share = others.length === 0 ? null : html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>Its key on other machines</b><span>${others.length === 1 ? others[0] : `${others.length} machines`}</span></summary><div class="wf-fold__b"><p class="wf-sys__l">Other hosts whose jobs use the App need its key too, sealed to each host's own key on the way:</p><ul class="wf-next">${others.map((h) => {
      const blocked = hostSealBlocked(view, h);
      return html`<li>${blocked === null ? html`<b class="wf-mono">${h}</b> ${actForm("github-app-share", { label: "Preview copying the key", hidden: [...id, ["host", h]] })}` : html`<div><p class="wf-sys__l">${blocked} Upgrade its worker from its page, or copy the key file there yourself.</p>${ui.fallback([["scp", pem, `${h}:<deployment folder>/`]])}</div>`}</li>`;
    })}</ul></div></details>`;
    next = html`${install}${inst}${share}`;
  }
  return wfCard({ title: "GitHub App", sub: `on ${host}`, body: html`${flow.step === "waiting" && refused !== null ? refused : html`<p class="wf-sys__l" role="status">${GITHUB_STEP_WORDS[flow.step] ?? ""}</p>`}${app}${next}${stop}${who}` });
}

/**
 * `p-wsuc-rest`, The rest of it: what this page has besides its steps, each opening in place with its value now beside it. A viewer has the
 * services and when doctor last ran alone. A console that may not set its machine up says so with them, since that is what stays off.
 */
export function setupRest(view) {
  const state = stateOf(view), own = services(view);
  const row = { icon: "fleet", title: own.title, small: own.small, id: "su-services", body: own.body, live: true };
  const unread = !view.data?.snapshot || Boolean(view.data.snapshot.doctor?.unreachable);
  const last = state.doctor ? html`It last ran on ${state.doctor.host}${state.doctor.at === null ? null : html`, ${timeHtml(state.doctor.at, view.now)}`}.` : unread ? "The doctor results could not be read." : "Doctor has not run yet.";
  if (!operator(view)) return wfCard({ title: ui.REST_TITLE, body: ui.ways([row, { icon: "doctor", title: "Doctor", small: last }]) });
  const triggers = view.data?.snapshot?.triggers?.triggers, flow = githubFlowOf(view);
  const ask = askBody(view, { id: "su-say" });
  return wfCard({
    title: ui.REST_TITLE,
    body: ui.ways([
      row,
      { icon: "doctor", title: "Run doctor", small: "it checks all of this again", id: "su-doctor", body: html`${note(html`${last} ${SETUP_WORDS.judged}`)}${doctorAction(view, state)}${doctorEnd(view, state)}`, live: true },
      { icon: "bolt", title: "A first automation", small: Array.isArray(triggers) && triggers.length > 0 ? `${triggers.length} so far` : "fix issues, tidy a folder, or answer @pi", id: "su-first", body: firstBody(view) },
      flow?.running && !view.readOnly ? { icon: "git", title: "A GitHub App", small: "under way, on top of this page", href: "#p-wsuc-app" } : { icon: "git", title: "A GitHub App", small: "made from this page, for pi to work as", id: "su-github", body: githubStart(view) },
      { icon: "eye", title: "Let someone look along", small: "a link that works once", id: "su-viewer", body: viewerBody(view) },
      ask === null ? null : { icon: "comment", title: "Talk it through", small: "the Assistant does it with you", id: "su-ask", body: ask },
      { icon: "terminal", title: "Or in a terminal", small: null, id: "su-terminal", body: terminalBody(view) },
    ]),
  });
}

export const SETUP_PANELS = Object.freeze([["p-wsuc-app", setupGithubApp], ["p-wsuc-hand", setupHand], ["p-wsuc-model", setupModel], ["p-wsuc-rest", setupRest]].map(([id, render]) => Object.freeze([id, (view) => (setupIsQuiet(view) ? html`` : render(view))])));
