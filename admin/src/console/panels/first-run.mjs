/**
 * Home before the first task (issue #1365; since issue #1721 the WorkFirstHome card): what to do first, and what pi will do then.
 * `firstRunState().applies` picks it; every panel stands on the page in both states, empty where it does not apply, so the live stream turns
 * a first run into Home without a reload.
 *
 *   p-wfrc-way    the three steps as a line, with what is left of the first and its button;
 *   p-wfrc-pick   what pi may do on its own: three choices side by side, one press to turn them on;
 *   p-wfrc-moves  what happens to a task, and the one place where it stops for a person;
 *   p-wfrc-task   the first task, in a sentence;
 *   p-wfrc-talk   the Assistant: switched on here, or asked.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { BEAT_FRESH_MS, ageText, canAct } from "./common.mjs";
import { note, operatorOf } from "./fleet-parts.mjs";
import { wfCard } from "./automation-page.mjs";
import { firstTaskForm } from "./new-task.mjs";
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
  connectFolder: "Nothing here says yet where the work lives. Connect GitHub, choose your forge in step 2, or let pi work in a plain folder.",
  azure: "On Azure DevOps, start from scratch: it asks for the project too.",
  pick: "What may pi do on its own?",
  limit: "At most $5.00 a day until you change it. You see everything before it is saved.",
  moves: "What happens to a task",
  asks: "When pi needs you, it stops and asks. Your answer lets it go on.",
  asksOther: "When pi needs a person, it stops and asks. The answer lets it go on.",
  task: "Your first task",
  taskSub: "pi drafts the issue, and you confirm it",
  underWay: "Your first task is under way. Home shows it here once it ends.",
  talk: "Or tell pi what you work on",
  talkSub: "it suggests what to turn on",
  askNeeds: "The Assistant needs a model first.",
  watch: "An operator sets this up. What is done shows here as it happens.",
  readOnly: "This console is read-only, so these steps are done from one that takes changes.",
});
/** What the first run's project may cost a day, in the starter's own field. */
export const FIRST_RUN_CAP_USD = "5";
/**
 * What pi may do on its own, each one part of a starter this release ships: the other parts are left out, and the starter's own page
 * has them. No starter sorts new issues, so the second choice answers the ones a person labels. `usd` is the most a run of it may cost.
 */
export const FIRST_RUN_CHOICES = Object.freeze([
  Object.freeze({ starter: "dev-light", part: "fix", icon: "issue", title: "Fix issues with a label", text: ["You label an issue ", { code: "pi:fix" }, ". pi fixes it in a pull request."], usd: 3, leaveOut: Object.freeze(["comment", "tidy"]) }),
  Object.freeze({ starter: "support", part: "answer", icon: "comment", title: "Answer questions with a label", text: ["You label an issue ", { code: "pi:answer" }, ". pi answers from the code and the docs, or hands it back."], usd: 1, leaveOut: Object.freeze(["faq-gaps", "desk"]) }),
  Object.freeze({ starter: "dev-team", part: "review", icon: "eye", title: "Review pull requests", text: ["pi reads each change and says what it found. GitHub only."], usd: 2, leaveOut: Object.freeze(["fix", "comment", "address-review", "tidy", "learn-rules", "triage"]) }),
]);
/** What a task goes through, as the board's lanes stand. */
const MOVES = Object.freeze([["clock", "In line"], ["running", "pi works on it"], ["eye", "In review"], ["pr", "You merge"], ["done", "Done"]]);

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
  const triggers = view.data.snapshot.triggers?.triggers;
  return got.count > need.failingHosts.filter((row) => failsOnStepsAlone(row, { triggers })).length;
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
  const options = FIRST_RUN_CHOICES.map((c, i) => html`<li><label class="op opk"><span class="opk-i">${ui.icon(c.icon)}</span><span><b>${c.title}</b><small>${parts(c.text)} At most $${c.usd.toFixed(2)} a run.</small></span><input type="checkbox" name="starter:${c.starter}"${i === 0 ? html` checked` : null}></label></li>`);
  const leave = JSON.stringify(Object.fromEntries(FIRST_RUN_CHOICES.map((c) => [c.starter, c.leaveOut])));
  const where = html`<div class="wf-fields">${ui.field({ id: "wfr-forge", label: "Forge", control: ui.select({ id: "wfr-forge", name: "forge", value: "github", options: forges }) })}${ui.field({ id: "wfr-repo", label: "Repository", hint: "owner/name on that forge", control: ui.input({ id: "wfr-repo", name: "repo", code: true, placeholder: "acme/web", required: true }) })}</div>`;
  return html`<form class="act wf-cardform" data-action="starter-apply" data-structured="starters" autocomplete="off"><fieldset data-config-controls disabled><input type="hidden" name="leave" value="${leave}" data-type="json"><input type="hidden" name="capUsd" value="${FIRST_RUN_CAP_USD}"><ul class="ops opks" role="group" aria-label="${FIRST_RUN_WORDS.pick}">${options}</ul>${where}<div class="tk__acts">${ui.btn({ label: "Turn it on", type: "submit", kind: ["primary"], icon: "done" })}</div></fieldset><noscript><p>Turning it on requires JavaScript for its preview and Confirm.</p></noscript></form>`;
}

/** What the first step is connected to, or that it is not yet. */
const whereSaid = ({ done, left }) => (done[0] ? "ready" : left.length > 0 ? `${left.length} ${left.length === 1 ? "thing" : "things"} left` : "where does the work live?");
export const firstRunWay = onFirstRun((view) => {
  const at = firstRunSteps(view), { left, placed, done, now } = at;
  const acts = operatorOf(view) && canAct(view);
  const kind = (i) => (done[i] ? "done" : i === now ? "now" : "to");
  const steps = ui.stepRow([
    { state: kind(0), title: "Connect your work", small: whereSaid(at) },
    { state: kind(1), title: "Choose what pi may do", small: done[1] ? "turned on" : now === 1 ? (operatorOf(view) ? "you are here" : "next") : "" },
    { state: kind(2), title: "Give it a first task", small: workUnderWay(view) && !view.data.snapshot.activeUnreachable ? "under way" : "in a sentence" },
  ]);
  // What is left of the first step, a line each, and the page's one solid button while it stands there.
  const missing = left.length === 0 ? null : ui.lineList(left.map((s) => ({ mark: s.unread ? ui.mark() : ui.mark("fix"), title: s.title, small: html`${parts(s.sentence)}` })), { say: true });
  const connect = done[0] ? null : html`${missing}${left.length === 0 && !placed ? html`<p class="ask1__t">${FIRST_RUN_WORDS.connectFolder}</p>` : null}${acts ? html`<div class="tk__acts">${left.length > 0 ? ui.btn({ href: hrefOf("setup"), label: "Finish this in Set up", kind: ["primary"] }) : html`${ui.btn({ href: `${hrefOf("setup")}#su-github`, label: "Connect GitHub", icon: "git", kind: ["sm"] })}${ui.btn({ href: hrefOf("trigger-add"), label: "Use a folder", icon: "folder", kind: ["sm", "ghost"] })}`}</div>` : null}`;
  const under = workUnderWay(view) && !view.data.snapshot.activeUnreachable ? note(FIRST_RUN_WORDS.underWay) : null;
  const who = operatorOf(view) ? (canAct(view) ? null : note(FIRST_RUN_WORDS.readOnly)) : note(FIRST_RUN_WORDS.watch);
  const setup = done[0] && acts ? html`<a class="link" href="${hrefOf("setup")}">Set up</a>` : null;
  return wfCard({ title: FIRST_RUN_WORDS.title, end: setup, body: html`${steps}${connect}${under}${who}` });
});
/** What pi may do on its own. Not before the first step is done, since nothing it turns on could run; nor once something stands. */
export const firstRunPick = onFirstRun((view) => {
  const { left, done } = firstRunSteps(view);
  if (done[1] || left.length > 0 || !operatorOf(view) || !canAct(view)) return html``;
  return wfCard({ title: FIRST_RUN_WORDS.pick, body: html`${chooseForm()}${note(html`${FIRST_RUN_WORDS.limit} It runs on the models you call <a class="link" href="${hrefOf("models-edit")}">strong and cheap</a>.`)}${note(html`Or look at every <a class="link" href="${hrefOf("starters")}">starter</a>, or <a class="link" href="${hrefOf("trigger-add")}">start from scratch</a>. ${FIRST_RUN_WORDS.azure}`)}` });
});
export const firstRunMoves = onFirstRun((view) => wfCard({ title: FIRST_RUN_WORDS.moves, body: html`${ui.stepRow(MOVES.map(([icon, title]) => ({ state: icon, title })))}<p class="fr-y">${ui.mark("ask", { you: operatorOf(view) })}<span>${operatorOf(view) ? FIRST_RUN_WORDS.asks : FIRST_RUN_WORDS.asksOther}</span></p>` }));
export const firstRunTask = onFirstRun((view) => {
  const form = firstTaskForm(view, { id: "p-wfrc-task-t" });
  return form === null ? html`` : wfCard({ title: FIRST_RUN_WORDS.task, sub: FIRST_RUN_WORDS.taskSub, body: form });
});

/**
 * The Assistant, asked in a sentence where it is on; the form that switches it on where it is not; and what it needs first where no model is
 * set up. Set up has the same one. Null where the page did not read how it stands, and for whoever may change nothing.
 */
export function askBody(view, { id }) {
  if (!operatorOf(view) || !canAct(view)) return null;
  const chat = view.data?.fleetChat?.state?.state ?? null;
  if (chat === null || chat === "unknown") return null;
  // pi's own guided setup asks the same on the machine.
  const inPi = ui.fallback([[...FIRST_RUN_COMMANDS.pi]]);
  if (chat !== "none") return html`<div class="sayit"><input type="text" id="${id}" maxlength="2000" autocomplete="off" aria-label="What you work on" placeholder="we fix bugs in a react app, mostly small ones"><button class="btn" type="button" data-chat-say="Help me set this up. " data-chat-say-field="${id}">${ui.icon("comment", { size: "sm" })}Ask</button></div>${note("Never a key or a password: a message that looks like one is held back and not sent.")}${inPi}`;
  const models = heldModelsView({ inventory: view.data?.setup?.providerKeys ?? null }).roles.cheap ?? [];
  if (models.length === 0) return html`${note(FIRST_RUN_WORDS.askNeeds)}<div class="tk__acts">${ui.btn({ href: `${hrefOf("setup")}#p-wsuc-model`, label: "Add a model", icon: "key", kind: ["sm"] })}</div>${inPi}`;
  return html`${fleetChatForm(models)}${inPi}`;
}
export const firstRunTalk = onFirstRun((view) => {
  const body = askBody(view, { id: "wfr-say" });
  return body === null ? html`` : wfCard({ title: FIRST_RUN_WORDS.talk, sub: FIRST_RUN_WORDS.talkSub, body });
});
