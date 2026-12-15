/** #774: the full first-run page. Shared panels hold roles and published facts, never a private result or credential. */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { actForm, field } from "./config-ui.mjs";
import { ageText, canAct, hostOperation, hostSealBlocked, settingHosts, timeHtml } from "./common.mjs";
import { setupState, SETUP_STATES, SETUP_PROGRESS_STATES, SETUP_PROGRESS_STAGES, SETUP_REASON_TEXT } from "../../setup-view.mjs";
import { FIRST_RUN_COMMANDS, firstRunCommandHint, stepSentenceText } from "../../doctor-view.mjs";
import { githubAppReasonWords } from "../github-app-words.mjs";
import { TRIGGER_RECIPES } from "../../trigger-recipes.mjs";
import { setupProviderKeys } from "./provider-keys.mjs";
import { heldModelsView } from "../../held-models.mjs";
import { hrefOf } from "../addresses.mjs";

export const SETUP_DESCRIPTION = "Finish supported steps here. The terminal way remains available for every step.";
export const SETUP_GITHUB_NOTICE = "Create the GitHub App on this page: GitHub's own form asks you to confirm it, and its key is written on this host only after a second Confirm. Give your receiver's public address, or choose no webhook when the poller brings the events.";
export const SETUP_PROVIDER_NOTICE = "A configured API key or managed subscription is judged by doctor. An ordinary pi OAuth login is not unattended service authentication.";
export const SETUP_START_NOTICE = "Starting a worker admits queued jobs and future matching events. Its preview names current manual jobs, armed schedules and reserve estimates. Stop or restart can interrupt work; it cannot undo spending.";
// The deployment folder's wrapper, then the installed binary, the pair the sign-in page offers (signin.mjs): a local
// install has no `pi-dispatch` on its PATH, so a bare one would fail for the install the Quickstart makes.
export const SETUP_BOOTSTRAP_COMMAND = Object.freeze(["./pi-dispatch", "up", "--console"]);
export const SETUP_BOOTSTRAP_INSTALLED = Object.freeze(["./node_modules/.bin/pi-dispatch", "up", "--console"]);

const parts = sentence => (sentence ?? []).map(part => typeof part === "string" ? part : part?.code ? html`<span class="code">${part.code}</span>` : part?.b ? html`<b>${part.b}</b>` : Number.isFinite(part?.age) ? ageText(part.age) : "");
const stateOf = view => setupState(view.data?.snapshot ?? null, { role: view.role, deployment: view.data?.deployment, facts: view.data?.setup, now: view.now ?? 0, files: view.data?.files ?? null });
// Issue #844: a step that could not be read says "Not known" where one a read judged says "Check".
const wordOf = step => step.unread === true ? { ...SETUP_STATES[step.state], word: "Not known" } : SETUP_STATES[step.state];
const allowed = (view, state, action) => view.role === "operator" && !view.readOnly && state.facts.actions.includes(action);
function action(view, state, name, label) {
  return allowed(view, state, name) ? actForm(name, { label }) : null;
}
/**
 * Issue #1293: a step's commands, folded below its buttons (`kit.fallback`, "Or on the host"): each step is a button where
 * this console runs on its host, and the command waits in the fold for a host the console cannot reach. Doctor is a
 * button below the steps (`doctorAction`), its command folded there, so no step lists it.
 */
function terminal(view, step) {
  if (view.role !== "operator") return null;
  const commands = (step.commands ?? []).filter((argv) => !(argv.length === 2 && argv[0] === "pi-dispatch" && argv[1] === "doctor"));
  if (step.id === "trigger") commands.push(["/dispatch"]);
  if (!commands.length) return null;
  // A command with a placeholder in it says what to put there, as the fold's own line under it.
  const hint = commands.map((argv) => firstRunCommandHint(argv)).find((h) => h !== null) ?? null;
  return ui.fallback(commands.map((argv) => [...argv]), { host: hint === null ? null : stepSentenceText(hint) });
}
/**
 * Issue #1293: Run doctor on this console's own host. Under the setup grant, the setup child's doctor (`setup-doctor`);
 * otherwise the host request (`host-doctor`) to the worker this deployment names (`doctorSelf`), which runs the full doctor.
 * Its command folds below either, and a read-only console says why it offers none.
 */
function doctorAction(view, state) {
  if (allowed(view, state, "setup-doctor")) return html`${actForm("setup-doctor", { label: "Preview running doctor" })}${ui.fallback([["pi-dispatch", "doctor"]])}`;
  const self = view.data?.snapshot?.doctorSelf;
  return hostOperation(view, { action: "host-doctor", host: typeof self === "string" && self !== "" ? self : null, label: "Preview running doctor", icon: "rerun", argv: ["pi-dispatch", "doctor"], cls: "su-small" });
}
function recipes(view) {
  if (view.role !== "operator" || view.readOnly) return html`<p class="su-small">An operator can add a first trigger in the trigger editor.</p>`;
  return html`<div class="su-rec">${Object.entries(TRIGGER_RECIPES).map(([id, recipe]) => html`<a class="su-r" href="${hrefOf("trigger-add", { recipe: id })}">${ui.tile("idle", { icon: recipe.icon, sm: true })}<b>${recipe.title}</b><span>${recipe.description}</span></a>`)}</div><p class="su-small"><a class="link" href="${hrefOf("trigger-add")}">Start from scratch</a> in the trigger editor. Preview the exact added lines before saving.</p>`;
}
function serviceActions(view, state, service) {
  return html`<div class="su-act">${["install", "start", "stop", "restart"].map(verb => action(view, state, `setup-${service}-${verb}`, verb === "install" ? `Preview installing and starting the ${service}` : `Preview ${verb === "start" ? "starting" : verb === "stop" ? "stopping" : "restarting"} the ${service}`))}</div>`;
}
function stepBody(view, state, step) {
  if (step.id === "worker") return html`<p class="su-small">${SETUP_START_NOTICE}</p>${step.state === "starting" ? action(view, state, "setup-worker-stop", "Preview stopping the worker") : serviceActions(view, state, "worker")}`;
  if (step.id === "egress") return html`<p class="su-small">${state.facts.allowlistCount === null ? view.data?.snapshot ? "The allowlist count is not published." : "The allowlist count is not known." : `${state.facts.allowlistCount} hosts in this deployment's allowlist.`} OpenShell uses gateway policy. Unsafe or shared proxy changes require the terminal.</p><div class="su-act">${action(view, state, "setup-egress-start", "Preview starting the egress proxy")}<a class="btn btn--ghost" href="${hrefOf("connections")}#p-egress">Review the allowlist</a></div>`;
  if (step.id === "provider") return html`<p class="su-small">${SETUP_PROVIDER_NOTICE}</p>${setupProviderKeys(view)}<a class="link" href="${hrefOf("connections")}#p-subscription-auth">Review subscription authentication</a>`;
  if (step.id === "trigger") return recipes(view);
  // Issue #1265: the GitHub App is made on this page (`setupGithubApp`); the receiver's service is buttons, its command folded.
  if (step.id === "forge") return html`<p class="su-small">${SETUP_GITHUB_NOTICE}</p><p class="su-small"><a class="link" href="#p-setup-github">Create the GitHub App</a> · <a class="link" href="${hrefOf("connections")}">Review Connections</a></p>${view.role === "operator" ? html`<details class="su-term"><summary>Receiver service</summary>${serviceActions(view, state, "receiver")}${ui.fallback([["pi-dispatch", "service", "install", "--receiver"]])}</details>` : null}`;
  return null;
}
function stepHtml(view, state, step, index) {
  const word = wordOf(step);
  const progress = step.progress;
  return html`<li class="su-step">${ui.tile(word.status, { icon: step.state === "starting" ? "running" : step.state === "ready" ? "done" : step.id === "forge" ? "git" : step.id === "provider" ? "key" : "attention" })}<div class="su-step__b"><p class="su-step__t"><span class="su-n">${index + 1}</span>${step.title}${ui.chip(word.word, { status: word.status })}</p><p class="su-step__s">${parts(step.sentence)}</p>${progress ? html`<p class="su-small" role="status">${SETUP_PROGRESS_STATES[progress.state][1]}${progress.stage ? `: ${SETUP_PROGRESS_STAGES[progress.stage]}` : null}${progress.reason ? ` ${SETUP_REASON_TEXT[progress.reason]}` : null}</p>` : null}${stepBody(view, state, step)}${terminal(view, step)}</div></li>`;
}
export function setupMain(view) {
  const state = stateOf(view), starting = state.steps.filter(step => step.state === "starting").length;
  const width = (100 - 0.8 * (state.total - 1)) / state.total;
  const bar = html`<svg class="su-bar" height="10" role="img" aria-label="${state.steps.map(step => `${step.title}: ${wordOf(step).word}`).join(", ")}">${state.steps.map((step, i) => html`<rect class="${`su-seg tone-${SETUP_STATES[step.state].status}${["to-do", "optional"].includes(step.state) ? " su-seg--todo" : ""}`}" x="${(i * (width + 0.8)).toFixed(2)}%" y="0" width="${width.toFixed(2)}%" height="10" rx="5"/>`)}</svg>`;
  const otherProgress = state.facts.progress.filter(item => item.step === "doctor" || state.steps.some(step => step.id === item.step && step.state === "ready"));
  const operationNotes = otherProgress.length ? html`<ol class="su-prog2" aria-label="Setup operation results" aria-live="polite">${otherProgress.map(item => html`<li>${ui.icon(item.state === "starting" ? "hourglass" : item.state === "applied" ? "done" : "attention", { size: "sm" })}<span>${item.step === "doctor" ? "Doctor" : "Host operation"}: ${SETUP_PROGRESS_STATES[item.state][1]}. ${item.stage ? SETUP_PROGRESS_STAGES[item.stage] : null}${item.reason ? ` ${SETUP_REASON_TEXT[item.reason]}` : null}</span></li>`)}</ol>` : null;
  const doctorUnread = !view.data?.snapshot || Boolean(view.data.snapshot.doctor?.unreachable);
  const from = state.doctor ? html`from doctor on ${state.doctor.host}${state.doctor.at === null ? null : html`, ${timeHtml(state.doctor.at, view.now)}`}` : doctorUnread ? "the doctor results could not be read" : "waiting for a published doctor result";
  return ui.card({ title: "Getting ready", sub: from, body: html`<div class="su-prog"><p><b class="su-big">${state.ready}</b> of ${state.total} ready${starting ? ` · ${starting} starting` : null}${state.unknown > 0 ? ` · ${state.unknown} not known` : null}</p>${bar}<p class="muted">This page updates from published facts. Starting a process alone never makes a step Ready.</p></div>${view.role === "operator" && !view.readOnly && !state.facts.enabled ? ui.banner({ status: "attention", title: "Use the terminal on the deployment host", body: state.facts.reason, sm: true }) : null}${view.readOnly ? html`<p class="su-small">This console is read-only. Use the terminal alternatives to change the deployment.</p>` : null}<ol class="su-steps">${state.steps.map((step, index) => step.state === "ready" ? null : stepHtml(view, state, step, index))}</ol>${operationNotes}<div class="su-act">${doctorAction(view, state)}</div>` });
}
export function setupReady(view) {
  const state = stateOf(view);
  return ui.card({ title: "Ready", sub: `${state.ready} of ${state.total}`, body: html`<ul class="su-done">${state.steps.filter(step => step.state === "ready").map(step => html`<li>${ui.tile("ok", { icon: "done", sm: true })}<b>${step.title}</b><span>${parts(step.sentence)}</span>${step.id === "worker" && view.role === "operator" && !view.readOnly && state.facts.actions.some(name => name.startsWith("setup-worker-")) ? html`<details class="su-term"><summary>Manage this service</summary>${serviceActions(view, state, step.id)}</details>` : null}</li>`)}</ul>${view.role === "operator" ? html`<p class="su-small"><a class="link" href="${hrefOf("devices")}#p-dev-invite">Invite a viewer on Access</a>: a one-use link that signs someone in to watch.</p>` : null}` });
}
/**
 * The bootstrap (`up --console`): what put this console on its host with its steps granted. Issue #1293: with the host
 * setup grant every step below is a button here, and the bootstrap's command folds below the line that says so; without
 * it the line says why, and the same fold holds the bootstrap, the folder's wrapper first, then the installed binary, then
 * pi's guided setup.
 */
export function setupStart(view) {
  const granted = setupState(view.data?.snapshot ?? null, { role: view.role, deployment: view.data?.deployment, facts: view.data?.setup, now: view.now ?? 0, files: view.data?.files ?? null }).facts.enabled;
  const operator = view.role === "operator"
    ? html`<p class="muted su-p">${granted ? "This console runs each step on this page on its own host: a worker, the egress proxy, a provider key, doctor and the GitHub App." : view.readOnly ? "This console is read-only, so it runs no step on its host. The bootstrap installs the services and grants a console its steps." : "This console has no host setup grant, so it runs no step on its host. The bootstrap installs the services and grants this console its steps."}</p>${ui.fallback([[...SETUP_BOOTSTRAP_COMMAND], [...SETUP_BOOTSTRAP_INSTALLED], ["/dispatch", "setup"]])}`
    : html`<p class="muted su-p">An operator runs the host bootstrap. You can watch its progress here.</p>`;
  return ui.card({ title: "The one command", body: html`${operator}<p class="su-small"><a class="link" href="${hrefOf("connections")}#p-provider-keys">Manage provider API keys</a>, also after setup is ready.</p><p class="su-small"><a class="link" href="/">Open the Overview</a></p>` });
}
/** Issue #1193: the way in, by phase: a model, the fleet chat, a starter, ready. */
export const SETUP_PHASES = Object.freeze(["login", "chat", "starter", "ready"]);
export const SETUP_WAY_WORDS = Object.freeze({
  login: "First, a model to work with: add a provider key below, or sign in with ChatGPT or Claude on Connections. The fleet chat needs one before it can help.",
  chat: "A model is ready. Switch on the fleet chat and it sets up the rest with you: what this deployment is for, where the work lives and which of your models does what. Or choose a starter yourself.",
  starter: "The fleet chat is on. Ask it to set you up, or choose a starter yourself and answer three questions on its page.",
  ready: "Set up. Your starters run on their own from here, and the fleet chat stays beside every page for questions and changes.",
  github: "GitHub events come next: create the GitHub App on this page. GitHub's own form asks you to confirm it, and its key is written on this host after a second Confirm.",
});

/**
 * The phase from what the page read: no model held (`login`), a starter applied (`ready`), a model and no fleet chat
 * declared (`chat`), the fleet chat declared (`starter`). Null where a read it needs failed or was not made: the panel then
 * says nothing rather than send a person a step back.
 */
export function setupPhase({ setup, fleetChat, starters }) {
  if (!setup || !setup.providerKeys) return null;
  if (heldModelsView({ inventory: setup.providerKeys }).held.length === 0) return "login";
  if ((starters?.applied ?? []).some((a) => a.state === "applied")) return "ready";
  const state = fleetChat?.state?.state ?? null;
  if (state === null || state === "unknown") return null;
  return state === "none" ? "chat" : "starter";
}

export function setupWay(view) {
  if (view.role !== "operator") return null;
  const d = view.data ?? {};
  const phase = setupPhase({ setup: d.setup, fleetChat: d.fleetChat, starters: d.starters });
  if (phase === null) return null;
  const labels = ["A model", "The fleet chat", "A starter", "Ready"];
  const at = SETUP_PHASES.indexOf(phase);
  const track = html`<ol class="sw-steps">${labels.map((label, i) => html`<li class="${i < at ? "sw-done" : i === at ? "sw-now" : "sw-next"}"${i === at ? html` aria-current="step"` : null}>${label}</li>`)}</ol>`;
  let body;
  if (phase === "login") body = html`<p>${SETUP_WAY_WORDS.login}</p><p><a class="link" href="${hrefOf("connections")}">Sign in with ChatGPT or Claude</a></p>`;
  else if (phase === "chat" && !canAct(view)) body = html`<p>${SETUP_WAY_WORDS.chat}</p><p class="note">This console takes no changes; switch the fleet chat on from a console that does.</p>`;
  else if (phase === "chat") {
    const models = heldModelsView({ inventory: d.setup.providerKeys }).roles.cheap ?? [];
    const options = models.length > 0 ? models.map((m) => html`<option value="${m}">${m}</option>`) : html`<option value="">No model to suggest: add a key first</option>`;
    body = html`<p>${SETUP_WAY_WORDS.chat}</p><form class="act sw-form" data-action="fleet-chat-declare" autocomplete="off"><fieldset data-config-controls disabled><div class="field"><label for="sw-model">The fleet chat's model</label><select class="select" id="sw-model" name="models" data-type="list" aria-describedby="sw-model-hint">${options}</select><p class="field__hint" id="sw-model-hint">A model you hold; a cheap one answers well. It holds at most $2 a day.</p></div>${ui.btn({ label: "Switch on the fleet chat", type: "submit", kind: "primary" })}</fieldset><p class="field__err" data-form-error hidden role="alert"></p></form><p><a class="link" href="${hrefOf("starters")}">Set up without the chat: choose a starter</a></p>`;
  } else if (phase === "starter") body = html`<p>${SETUP_WAY_WORDS.starter}</p><p><a class="link" href="/chat">Open the fleet chat</a> · <a class="link" href="${hrefOf("starters")}">Choose a starter</a></p>`;
  else {
    const applied = (d.starters?.applied ?? []).filter((a) => a.state === "applied");
    const label = (n) => (d.starters?.builtins ?? []).find((b) => b.name === n)?.label ?? n;
    body = html`<p>${SETUP_WAY_WORDS.ready}</p><ul class="sw-list">${applied.map((a) => html`<li>${label(a.name)}</li>`)}</ul><p>${SETUP_WAY_WORDS.github}</p><p><a class="link" href="#p-setup-github">Create the GitHub App</a></p>`;
  }
  return ui.card({ title: "Setting up", sub: `step ${at + 1} of 4`, body: html`${track}${body}` });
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
    return ui.card({ title: "GitHub App", sub: SHAPE_WORDS[flow.shape], body: html`<p class="su-small">${flow.running ? GITHUB_STEP_WORDS[flow.step] ?? "" : "The last setup ended."}${flow.app ? ` The App is ${flow.app.slug}.` : null}</p>` });
  }
  const ended = flow && !flow.running ? html`<p class="su-small" role="status">The last setup${flow.app ? `, of ${flow.app.slug} (id ${flow.app.id}),` : ""} ended: ${githubAppReasonWords(flow.ended ?? "session-ended", { host })}</p>` : null;
  if (view.readOnly) return ui.card({ title: "GitHub App", body: html`<p class="su-small">This console is read-only, so it creates no GitHub App.</p>${fold}` });
  if (!facts.available) return ui.card({ title: "GitHub App", body: html`<p class="su-small">This console has no host setup grant, so the GitHub App is created on the host.</p>${fold}` });
  if (!flow || !flow.running) {
    const shapes = [{ value: "webhook", label: "Its webhook goes to my receiver" }, { value: "no-webhook", label: "No webhook: the poller brings its events" }];
    const nameHint = "Optional: GitHub's App names are unique; by default pi-dispatch and this host's name.";
    const jobs = actForm("github-app-create", { label: "Preview creating the App", fields: html`${field("shape", "Its events", { options: shapes, value: "webhook" })}${field("webhookUrl", "Your receiver's public address, for the webhook", { placeholder: "https://", max: 512 })}${field("org", "An organization (optional)", { max: 39, hint: "Leave empty to create it under the GitHub account the browser is signed in to." })}${field("name", "Its name (optional)", { max: 64, hint: nameHint })}` });
    const merge = html`<details class="su-term"><summary>The merge identity's App</summary><p class="su-small">A second App, held by the worker alone, that approves and merges what a merge grant's gate decided: no events and no webhook.</p>${actForm("github-app-create", { label: "Preview creating the merge identity", hidden: [["shape", "merge-identity"]], fields: html`${field("org", "An organization (optional)", { max: 39, id: "gh-merge-org" })}${field("name", "Its name (optional)", { max: 64, id: "gh-merge-name", hint: nameHint })}` })}</details>`;
    return ui.card({ title: "GitHub App", sub: `on ${host}`, body: html`${ended}<p class="su-small">${SETUP_GITHUB_NOTICE}</p>${jobs}${merge}${fold}` });
  }
  const id = [["id", flow.id]];
  const who = html`<p class="su-small">${flow.person} started it${Number.isSafeInteger(flow.startedAt) ? html` ${timeHtml(flow.startedAt, view.now)}` : null}: ${flow.name}, ${SHAPE_WORDS[flow.shape]}${flow.org ? `, for ${flow.org}` : ""}. Only that sign-in takes its next step.</p>`;
  const refused = flow.refusals.length > 0 ? html`<p class="su-small" role="status">${flow.refusals.length === 1 ? "A way back was refused" : `${flow.refusals.length} ways back were refused`}: ${githubAppReasonWords(flow.refusals.at(-1), { host })}</p>` : null;
  const stop = actForm("github-app-end", { label: flow.step === "installed" ? "Preview finishing the setup" : "Preview stopping the setup", hidden: id });
  const app = flow.app ? html`<p class="su-small">The App is ${ui.outLink({ href: `https://github.com/apps/${flow.app.slug}`, label: flow.app.slug })}, id ${flow.app.id}${flow.app.owner ? `, owned by ${flow.app.owner}` : ""}.</p>` : null;
  let next = null;
  if (flow.step === "waiting") {
    next = actForm("github-app-callback", { label: `Preview handing it to ${host}`, hidden: id, fields: field("address", "The address GitHub sent your browser back to", { max: 2048, placeholder: `http://127.0.0.1:${flow.port ?? ""}/callback?code=`, hint: `Only where your browser is not on ${host}: GitHub's tab then fails to load, and its address starts http://127.0.0.1:${flow.port ?? ""}/callback. Copy the whole address from that tab.` }) });
  } else if (flow.step === "created") {
    next = actForm("github-app-write", { label: `Preview writing the key on ${host}`, hidden: id });
  } else if (flow.step === "written" || flow.step === "installed") {
    const install = flow.app ? html`<p class="su-small">${ui.outLink({ href: `https://github.com/apps/${flow.app.slug}/installations/new`, label: "Install the App on GitHub", btn: "sm" })}</p>` : null;
    const inst = actForm("github-app-installation", { label: "Preview reading the installation", hidden: id, fields: field("installation", "Its installation (optional)", { max: 20, hint: "Only where GitHub lists the App on more than one account: the number the preview names." }) });
    const pem = flow.app ? `${flow.shape === "merge-identity" ? "merge-app" : "github-app"}-${flow.app.slug}.pem` : "the key file";
    const others = settingHosts(view).filter((h) => h !== self);
    const share = others.length === 0 ? null : html`<div class="su-small"><p>Other hosts whose jobs use the App need its key too, sealed to each host's own key on the way:</p><ul class="su-done">${others.map((h) => {
      const blocked = hostSealBlocked(view, h);
      return html`<li>${blocked === null ? actForm("github-app-share", { label: `Preview copying the key to ${h}`, hidden: [...id, ["host", h]] }) : html`<p class="su-small">${blocked} Upgrade its worker from its page, or copy the key file there yourself.</p>${ui.fallback([["scp", pem, `${h}:<deployment folder>/`]])}`}</li>`;
    })}</ul></div>`;
    next = html`${install}${inst}${share}`;
  }
  return ui.card({ title: "GitHub App", sub: `on ${host}`, body: html`<p class="su-small" role="status">${GITHUB_STEP_WORDS[flow.step] ?? ""}</p>${who}${app}${refused}${next}${stop}` });
}

export const SETUP_PANELS = Object.freeze([["p-setup-way", setupWay], ["p-setup", setupMain], ["p-setup-github", setupGithubApp], ["p-setup-ready", setupReady], ["p-setup-start", setupStart]]);
