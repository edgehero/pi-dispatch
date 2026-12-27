/**
 * Home before the first task (issue #1365, the WorkFirstRun card): three steps to a first finished task, a task in a sentence, how
 * a task moves, and the Assistant to do it with. `firstRunState().applies` picks it; every panel stands on the page in both states,
 * empty where it does not apply, so the live stream turns a first run into Home without a reload.
 *
 *   p-wfr-steps  the three steps, each with what is left of it and its button;
 *   p-wfr-new    New task's composer;
 *   p-wfr-lanes  the six lanes a task moves through;
 *   p-wfr-ask    the Assistant: switched on here, or asked.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { BEAT_FRESH_MS, ageText, canAct } from "./common.mjs";
import { operatorOf } from "./fleet-parts.mjs";
import { wfCard } from "./automation-page.mjs";
import { homeComposer } from "./new-task.mjs";
import { fleetChatForm } from "./chat.mjs";
import { heldModelsView } from "../../held-models.mjs";
import { FIRST_RUN_COMMANDS, failsOnStepsAlone, firstRunState, forgeFound } from "../../doctor-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { needsCountOf, needsOf } from "./overview.mjs";
import { FIRST_RUN_SUB } from "../first-run-words.mjs";

/** The card's own words, for the ledger, the docs and the tests. */
export const FIRST_RUN_WORDS = Object.freeze({
  sub: FIRST_RUN_SUB,
  title: "Three steps to your first finished task",
  connect: "GitHub, GitLab, Forgejo, Azure DevOps or a plain folder: any of them works.",
  connectFolder: "Nothing here says yet where the work lives. Connect GitHub, choose your forge in step 2, or let pi work in a plain folder.",
  azure: "On Azure DevOps, start from scratch: it asks for the project too.",
  choose: "Pick one or more; you can add others later under Automations. Each says what it costs.",
  limit: "Shows a preview first, with every file. Its project may cost $5.00 a day until you change it.",
  task: "Write it in a sentence. pi drafts the issue, you confirm, and you watch it move across the board.",
  moves: "Most tasks go In line, Working, In review, Ready to merge. They stop at Needs you only when pi needs a decision. Merging is always yours.",
  ask: "The Assistant can do the setup with you: tell it what you work on, and it suggests what pi should do. It asks one thing at a time, and nothing starts before you confirm.",
  askNeeds: "The Assistant needs a model first. Add one in Setup.",
  watch: "An operator sets this up. What is done shows here as it happens.",
  readOnly: "This console is read-only, so these steps are done from one that takes changes.",
});
/** What the first run's project may cost a day, in the starter's own field. */
export const FIRST_RUN_CAP_USD = "5";
/**
 * What pi may do on its own, each one part of a starter this release ships: the other parts are left out, and the starter's own page
 * has them. No starter sorts new issues yet, so the card's Triage stands as answering the ones a person labels.
 */
export const FIRST_RUN_CHOICES = Object.freeze([
  Object.freeze({ starter: "dev-light", part: "fix", icon: "flows", title: "Fix issues with a label", text: ["Label an issue ", { code: "pi:fix" }, "; pi fixes it and opens a pull request. At most $3.00 a run."], leaveOut: Object.freeze(["comment", "tidy"]) }),
  Object.freeze({ starter: "support", part: "answer", icon: "comment", title: "Answer questions with a label", text: ["Label an issue ", { code: "pi:answer" }, "; pi answers it from the code and the docs, or hands it back. At most $1.00 a run."], leaveOut: Object.freeze(["faq-gaps", "desk"]) }),
  Object.freeze({ starter: "dev-team", part: "review", icon: "pr", title: "Review pull requests", text: ["pi reads each new change and leaves a review. GitHub only. At most $2.00 a run."], leaveOut: Object.freeze(["fix", "comment", "address-review", "tidy", "learn-rules", "triage"]) }),
]);
const LANES = Object.freeze([
  ["idle", "hourglass", "In line", "Started, waiting its turn"], ["running", "running", "Working", "pi is on it"], ["parked", "parked", "Needs you", "Tasks waiting for a person"],
  ["attention", "pr", "In review", "A pull request is open"], ["ok", "done", "Ready to merge", "Checks passed and approved"], ["ok", "done", "Done", "Merged or closed today"],
]);

export const firstRunOf = (view) => firstRunState(view?.data?.snapshot ?? null, { session: { role: view?.role ?? null }, deployment: view?.data?.deployment ?? null, freshMs: BEAT_FRESH_MS });
/** Whether it keeps an automation always on, other than the Assistant: such a deployment has chosen what pi does, with no trigger and no run to show for it. */
const keepsOneOn = (view) => (Array.isArray(view?.data?.snapshot?.residents?.rows) ? view.data.snapshot.residents.rows : []).some((r) => r && r.fleetChat !== true);
/** Whether Home is the first run's: never where its snapshot was not read. */
export const isFirstRun = (view) => Boolean(view?.data?.snapshot) && !keepsOneOn(view) && firstRunOf(view).applies;
/** A panel of Home as it is once the first task ran: nothing while the first run stands, unless `still` says it has something now. */
export const afterFirstRun = (render, still = null) => (view) => (isFirstRun(view) && !(typeof still === "function" && still(view)) ? html`` : render(view));
/** Work is under way before the first one ended, or may be, where the running jobs were not read: the lanes say which. */
export const workUnderWay = (view) => {
  const s = view?.data?.snapshot;
  return Boolean(s?.activeUnreachable) || (Array.isArray(s?.active) && s.active.length > 0) || (Array.isArray(s?.waiting?.rows) && s.waiting.rows.length > 0) || (Array.isArray(s?.parked) && s.parked.length > 0);
};
/**
 * Whether Needs you has something, or could not be read whole, while the first run stands: a failed job, a fault, a full disk or a roadmap to decide
 * is a person's however few runs are on record. A machine that fails only on what a step says is that step's.
 */
export const needsWaiting = (view) => {
  const need = needsOf(view?.data?.snapshot ?? null, { now: view?.now ?? null });
  const got = needsCountOf(need);
  if (got === null || got.atLeast) return true;
  const forge = firstRunOf(view).steps.find((s) => s.id === "forge")?.state !== "optional";
  return got.count > need.failingHosts.filter((row) => failsOnStepsAlone(row, { forge })).length;
};
const onFirstRun = (render) => (view) => (isFirstRun(view) ? render(view) : html``);

const parts = (sentence) => (sentence ?? []).map((p) => (typeof p === "string" ? p : p?.code ? html`<code class="wf-mono">${p.code}</code>` : p?.b ? html`<b>${p.b}</b>` : Number.isFinite(p?.age) ? ageText(p.age) : ""));

/** The three steps' states: what is left of the first, whether an automation stands, whether a first task is under way. */
export function firstRunSteps(view) {
  const state = firstRunOf(view);
  const needs = state.steps.filter((s) => ["queue", "worker", "provider", "egress", "forge"].includes(s.id));
  const left = needs.filter((s) => s.state !== "ready" && s.state !== "optional" && !(s.id === "egress" && s.state === "to-do"));
  // Nothing is missing, and still nothing says where the work lives: no forge that doctor or a worker names, and no automation that runs on a schedule or in a folder.
  const snap = view?.data?.snapshot ?? {};
  const list = (v) => (Array.isArray(v) ? v : []);
  const placed = state.steps.find((s) => s.id === "forge")?.state === "ready" || forgeFound(snap) || list(snap.hostBudgets).some((h) => typeof h?.githubLogin === "string") || list(snap.triggers?.triggers).some((t) => t && (t.type === "cron" || typeof t.forge !== "string"));
  const connect = left.length === 0 && placed;
  const choose = state.steps.find((s) => s.id === "trigger")?.state === "ready";
  const first = !connect ? 0 : !choose ? 1 : 2;
  return { state, left, needs, placed, done: [connect, choose, false], now: first, count: [connect, choose].filter(Boolean).length };
}

function chooseForm() {
  const forges = [{ value: "github", label: "GitHub" }, { value: "gitlab", label: "GitLab" }, { value: "forgejo", label: "Forgejo" }];
  const options = FIRST_RUN_CHOICES.map((c, i) => html`<label class="wf-opt"><input type="checkbox" name="starter:${c.starter}"${i === 0 ? html` checked` : null}><span class="wf-tpl__i">${ui.icon(c.icon)}</span><span><b>${c.title}</b><small>${parts(c.text)}</small></span></label>`);
  const leave = JSON.stringify(Object.fromEntries(FIRST_RUN_CHOICES.map((c) => [c.starter, c.leaveOut])));
  const where = html`<div class="wf-fields">${ui.field({ id: "wfr-forge", label: "Forge", control: ui.select({ id: "wfr-forge", name: "forge", value: "github", options: forges }) })}${ui.field({ id: "wfr-repo", label: "Repository", hint: "owner/name on that forge", control: ui.input({ id: "wfr-repo", name: "repo", code: true, placeholder: "acme/web", required: true }) })}</div>`;
  return html`<form class="act wf-cardform" data-action="starter-apply" data-structured="starters" autocomplete="off"><fieldset data-config-controls disabled><input type="hidden" name="leave" value="${leave}" data-type="json"><input type="hidden" name="capUsd" value="${FIRST_RUN_CAP_USD}"><div class="wf-opts" role="group" aria-label="What pi may do">${options}</div>${where}<div class="wf-setup__a">${ui.btn({ label: "Turn it on", type: "submit", kind: ["primary"], icon: "done" })}<span class="muted">${FIRST_RUN_WORDS.limit}</span></div></fieldset><noscript><p>Turning it on requires JavaScript for its preview and Confirm.</p></noscript></form>`;
}

export const firstRunPanel = onFirstRun((view) => {
  const { state, left, needs, placed, done, now, count } = firstRunSteps(view);
  const acts = operatorOf(view) && canAct(view);
  const mark = (i) => (done[i] ? ui.icon("done", { size: "sm" }) : String(i + 1));
  const li = (i, title, body) => html`<li class="wf-setup__s${done[i] ? " wf-setup__s--done" : i === now ? " wf-setup__s--now" : ""}"${i === now ? html` aria-current="step"` : null}><span class="wf-setup__n">${mark(i)}</span><div><b>${title}</b>${body}</div></li>`;
  const facts = html`<ul class="wf-next">${(left.length === 0 ? needs.filter((s) => s.state === "ready" && s.id !== "queue") : left).map((s) => html`<li>${ui.mark(s.state === "ready" ? "ready" : s.unread ? undefined : "fix")}<span><b>${s.title}</b><small>${parts(s.sentence)}</small></span></li>`)}</ul>`;
  const connect = li(0, "Connect where the work lives", html`${done[0] ? null : html`<p>${left.length === 0 && !placed ? FIRST_RUN_WORDS.connectFolder : FIRST_RUN_WORDS.connect}</p>`}${facts}${acts ? html`<div class="wf-setup__a">${ui.btn({ href: left.length === 0 && !placed ? "/setup#p-wsu-github" : "/setup", label: done[0] ? "Setup" : left.length === 0 ? "Connect GitHub" : "Finish this in Setup", kind: done[0] ? ["sm", "ghost"] : left.length === 0 ? ["sm"] : ["primary"] })}${left.length === 0 && !placed ? ui.btn({ href: hrefOf("trigger-add"), label: "Use a folder", kind: ["sm", "ghost"] }) : null}<span class="muted">Every step has its button there.</span></div>` : null}`);
  const choose = li(1, "Choose what pi may do on its own", done[1] ? html`<p>${parts(state.steps.find((s) => s.id === "trigger").sentence)}</p>` : html`<p>${FIRST_RUN_WORDS.choose}</p>${acts && left.length === 0 ? html`${chooseForm()}<p class="muted">Each runs on the model you call strong, and small work on the cheap one: <a class="link" href="${hrefOf("models-edit")}">choose both</a> first.</p><p class="muted">More on <a class="link" href="${hrefOf("starters")}">Starters</a>, for a folder too, or <a class="link" href="${hrefOf("trigger-add")}">start from scratch</a>. ${FIRST_RUN_WORDS.azure}</p>` : null}`);
  const task = li(2, "Give pi its first task", html`<p>${FIRST_RUN_WORDS.task}</p>${workUnderWay(view) && !view.data.snapshot.activeUnreachable ? html`<p>${ui.mark("ready")} Your first task is under way. Home shows it here once it ends.</p>` : null}`);
  const who = operatorOf(view) ? (canAct(view) ? null : html`<p class="wf-say">${FIRST_RUN_WORDS.readOnly}</p>`) : html`<p class="wf-say">${FIRST_RUN_WORDS.watch}</p>`;
  return wfCard({ title: FIRST_RUN_WORDS.title, sub: `${count} of 3 done`, body: html`${who}<ol class="wf-setup">${connect}${choose}${task}</ol>` });
});

export const firstRunNew = onFirstRun((view) => homeComposer(view, { id: "p-wfr-new-t", big: false }));
export const firstRunLanes = onFirstRun(() => wfCard({ title: "How a task moves", body: html`<ol class="wf-lanes-mini">${LANES.map(([tone, icon, name, text]) => html`<li class="tone-${tone}">${ui.icon(icon, { size: "sm" })}<span><b>${name}</b><small>${text}</small></span></li>`)}</ol><p class="wf-say">${FIRST_RUN_WORDS.moves}</p>` }));

/**
 * "Rather talk it through?": the Assistant asked in a sentence where it is on; the form that switches it on where it is not; and what
 * it needs first where no model is set up. Setup draws the same one. Nothing where the page did not read how it stands.
 */
export function askPanel(view, { id = "wfr-say" } = {}) {
  if (!operatorOf(view) || !canAct(view)) return html``;
  const chat = view.data?.fleetChat?.state?.state ?? null;
  const title = "Rather talk it through?";
  const say = html`<p class="wf-say">${FIRST_RUN_WORDS.ask}</p>`;
  // pi's own guided setup asks the same on the machine.
  const inPi = ui.fallback([[...FIRST_RUN_COMMANDS.pi]]);
  if (chat === null || chat === "unknown") return html``;
  if (chat !== "none") return wfCard({ title, body: html`${say}<div class="as-in"><textarea id="${id}" rows="2" maxlength="2000" aria-label="Ask pi" placeholder="we fix bugs in a react app, mostly small ones"></textarea><button class="btn btn--primary" type="button" data-chat-say="Help me set this up. " data-chat-say-field="${id}">Ask</button></div><p class="as-foot">Never a key or a password: a message that looks like one is held back and not sent.</p>${inPi}` });
  const models = heldModelsView({ inventory: view.data?.setup?.providerKeys ?? null }).roles.cheap ?? [];
  if (models.length === 0) return wfCard({ title, body: html`${say}<p class="wf-sys__l">${FIRST_RUN_WORDS.askNeeds}</p><div class="tk__acts">${ui.btn({ href: "/setup#p-wsu-model", label: "Add a model", icon: "key", kind: ["sm"] })}</div>${inPi}` });
  return wfCard({ title, body: html`${say}${fleetChatForm(models)}${inPi}` });
}
export const firstRunAsk = onFirstRun((view) => askPanel(view));
