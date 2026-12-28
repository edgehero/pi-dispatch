/**
 * The foot of an automation's Edit tab (issue #1359, the WorkAutomationEdit card's `p-wae-settings` and `p-wae-trust`), folded:
 * Every field, set or not, with the deployment's default, and Who and what it trusts. The rest of the Edit tab is today's
 * trigger page's forms until that card is built.
 *
 * Every field: its instructions and a schedule's task, quoted, an operator's; then what the parts of the form change, and what
 * only a person sets, each with this automation's value and what the deployment does where it sets none. A viewer reads every
 * value but the instructions' and the task's words; an agent token reads what its copy of the trigger holds, and a field its
 * read does not hold says so, never "not set" (`agentReadProjection`). Who and what it trusts: the checks on every delivery
 * before anything is spent, its session and its number.
 */
import { OWN_START_TYPES } from "@edgehero/pi-dispatch/triggers";
import { FORGE_JOB_RETENTION_DAYS } from "@edgehero/pi-dispatch/retention";
import { CARD_FIELDS } from "../../trigger-edit-core.mjs";
import { triggerWhoMayFire } from "../../trigger-policy.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { count, shownPath } from "./common.mjs";
import { EDIT_FIELDS, HAND_FIELDS } from "./trigger.mjs";
import { grantPart } from "./automation-merging.mjs";

/**
 * How long a worker keeps a run's session by default, so a follow-up or the next run on its item can go on in it: the worker's
 * own default (`sessionsTtlDays`, worker/src/config.mjs), held to it by a test.
 */
export const AUTOMATION_SESSION_DAYS = 14;
const SESSION_DAYS = AUTOMATION_SESSION_DAYS;

export const AUTOMATION_FIELDS_WORDS = Object.freeze({
  settingsTitle: "Every field",
  settingsHelp: Object.freeze({ what: "Every field", body: "Every field of this automation, as its file holds it, with what the deployment does where it sets none. What its jobs get on each machine is under History.", docs: "docs/triggers.md#optional-run-fields" }),
  settingsSub: "as the file has it, set or not",
  instructions: "Its instructions",
  instructionsFoot: "its instructions, above the issue text, as yours and not the issue's · operators only",
  task: "Its task",
  taskFoot: "a schedule's task, as its runs are given it · operators only",
  parts: "What the parts above change",
  person: "What only a person sets",
  personFoot: "Each after a preview. No tool and no agent token sets one.",
  trustTitle: "Who and what it trusts",
  trustHelp: Object.freeze({ what: "Who and what it trusts", body: "The checks between an event on the forge and a job. Each runs before anything is spent.", docs: "docs/github.md#who-can-start-a-job-and-what-the-token-can-do" }),
  checks: "The checks on every delivery",
  session: "Its session and its number",
  agentUnread: "not in an agent’s read",
});

const AGENT_UNREAD = AUTOMATION_FIELDS_WORDS.agentUnread;
const span = (text) => html`<span class="code">${text}</span>`;

/** A value as the table says it: not set, yes or no, a list, a path's last part, or the value itself. */
function said(x) {
  if (x === undefined || x === null) return "not set";
  if (x === true) return "yes";
  if (x === false) return "no";
  if (Array.isArray(x)) return x.length === 0 ? "none" : x.map((one) => (typeof one === "object" ? JSON.stringify(one) : String(one))).join(", ");
  if (typeof x === "object") return JSON.stringify(x);
  return String(x);
}

/** This automation's value of `run.<k>`, as its reader may see it. */
function valueOf(view, t, k) {
  const agent = view?.role === "agent";
  if (agent && t[k] === undefined) return AGENT_UNREAD;
  // An agent's copy holds a list only where the file names something, so an empty one is names its read dropped.
  if (agent && Array.isArray(t[k]) && t[k].length === 0) return `set, and its names are ${AGENT_UNREAD}`;
  if (k === "instructions" || k === "task") return t[k] ? (view?.role === "operator" ? "set, quoted above" : "set, for operators only") : "not set";
  if (k === "folder" || k === "skillsDir") return said(shownPath(t[k]));
  if (k === "kind") return t.runKind ?? t.forge ?? "local";
  if (k === "secretFiles") return Number.isSafeInteger(t.secretFiles) && t.secretFiles > 0 ? `${count(t.secretFiles)} by name` : "none";
  if (k === "secrets") return Array.isArray(t.secrets) && t.secrets.length > 0 ? `${count(t.secrets.length)} by name` : Number.isSafeInteger(t.secrets) && t.secrets > 0 ? `${count(t.secrets)} by name` : "none";
  if (k === "locks" && t.lockByRepository) return "one lock by repository";
  // A field that is a whole object says what it comes to, the way its own card says it, never its JSON.
  if (k === "mergeGrant" && t.mergeGrant && typeof t.mergeGrant === "object") return `${t.mergeGrant.mode !== "merge" ? "in shadow" : grantPart(t.mergeGrant) === null ? "in merge mode" : `in merge mode for ${grantPart(t.mergeGrant)} changes`}, under Merging`;
  if (k === "followUp" && t.followUp && typeof t.followUp === "object") return `${t.followUp.mode ?? "on"}${Number.isSafeInteger(t.followUp.maxTries) ? `, ${count(t.followUp.maxTries)} ${t.followUp.maxTries === 1 ? "try" : "tries"}` : ""}`;
  if (k === "modelSelection" && typeof t.modelPool?.name === "string") return `from the shared pool ${t.modelPool.name}${t.modelPool.missing === true ? ", which is not in the file" : ""}`;
  if (k === "modelSelection" && t.modelSelection && typeof t.modelSelection === "object") { const n = (t.modelSelection.candidates ?? t.modelSelection.models ?? []).length; return `${t.modelSelection.strategy ?? t.modelSelection.kind ?? "a pool"} from ${count(n)}`; }
  if (k === "egress") return Number.isSafeInteger(t.egress?.allow) && t.egress.allow > 0 ? `${count(t.egress.allow)} ${t.egress.allow === 1 ? "host" : "hosts"} of its own` : "none";
  if (k === "logins") return t.logins && typeof t.logins === "object" ? Object.entries(t.logins).map(([provider, id]) => `${id} for ${provider}`).join(", ") : "the project's or the default";
  if (k === "waitFor" && Array.isArray(t.waitFor)) return t.waitFor.length === 0 ? "nothing" : `${count(t.waitFor.length)} ${t.waitFor.length === 1 ? "condition" : "conditions"}`;
  return said(t[k]);
}

/** The deployment's default for `run.<k>`, as the editor's read has it; an agent's read holds none of them. */
function defaultOf(view, k) {
  if (view?.role === "agent") return AGENT_UNREAD;
  const d = view?.data?.triggerEditor?.defaults ?? view?.data?.snapshot?.triggerEditor?.defaults ?? null;
  if (d === null || typeof d !== "object") return "not known";
  return d[k] === undefined ? "none" : said(d[k]);
}

const table = (rows) => html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Field</th><th scope="col">This automation</th><th scope="col">The deployment's default</th></tr></thead><tbody>${rows.map(([field, value, dflt]) => html`<tr><td>${field}</td><td>${value}</td><td>${dflt}</td></tr>`)}</tbody></table></div>`;

/** A quoted text of its entry, an operator's, read once by the page's load. */
function quoted(view, which) {
  const index = view?.query?.index;
  const from = which === "instructions" ? view?.data?.snapshot?.triggerInstructions ?? view?.data?.fileTexts?.instructions : view?.data?.snapshot?.triggerTasks ?? view?.data?.fileTexts?.tasks;
  const text = from && Object.hasOwn(from, index) ? from[index] : null;
  return typeof text === "string" ? text : null;
}

/** The fields the form's parts change, in the card's order; a schedule and a command take no status comment and no recovery. */
const partsOf = (t) => [...CARD_FIELDS, ...EDIT_FIELDS.filter((k) => (!OWN_START_TYPES.includes(t.type) && t.runKind !== "local") || !["statusComment", "recover"].includes(k))];
/** What only a person sets: its name and its switch, then every hand field this automation has a place for. */
const personOf = (t) => ["name", "off", ...HAND_FIELDS.filter((k) => (k !== "secretFiles" || t.secretFiles > 0) && (k !== "worker" || t.worker) && (k !== "task" || OWN_START_TYPES.includes(t.type) || Boolean(t.task)) && (k !== "folder" || t.type === "cron" || t.runKind === "local"))];

/** `p-wae-settings`: Every field, folded, as the WorkAutomationEdit card draws it at the Edit tab's foot. */
export function automationSettings(view) {
  const t = view?.data?.triggerDetail?.trigger ?? view?.data?.triggerGets?.trigger ?? null;
  if (t === null) return null;
  const W = AUTOMATION_FIELDS_WORDS;
  const operator = view.role === "operator";
  const lines = (text) => text.split("\n").length;
  const instructions = operator ? quoted(view, "instructions") : null;
  const task = operator ? quoted(view, "task") : null;
  const quote = (text, foot) => html`<blockquote class="ny__q"><p>${text}</p><footer>${foot}</footer></blockquote>`;
  const texts = [
    t.instructions && operator ? foldHtml(W.instructions, instructions === null ? html`<p class="wf-sys__l">Its instructions could not be read. Reload to try again.</p>` : quote(instructions, W.instructionsFoot), { sub: instructions === null ? "not read" : `${count(lines(instructions))} ${lines(instructions) === 1 ? "line" : "lines"}` }) : null,
    t.task && operator ? foldHtml(W.task, task === null ? html`<p class="wf-sys__l">Its task could not be read. Reload to try again.</p>` : quote(task, W.taskFoot), { sub: task === null ? "not read" : `${count(lines(task))} ${lines(task) === 1 ? "line" : "lines"}` }) : null,
  ];
  const parts = partsOf(t).map((k) => [span(`run.${k}`), valueOf(view, t, k), defaultOf(view, k)]);
  const person = personOf(t).map((k) => k === "name"
    ? [span("name"), view.role === "agent" ? AGENT_UNREAD : typeof t.name === "string" ? t.name : "not set", "its skill and its row"]
    : k === "off"
      ? [span("off"), t.off === true ? "yes: off" : "not set: on", "on"]
      : [span(`run.${k}`), valueOf(view, t, k), defaultOf(view, k)]);
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${W.settingsTitle}</h2>${ui.tip(W.settingsHelp)}<span class="wf-card__sub">${W.settingsSub}</span></div>${texts}${foldHtml(W.parts, table(parts), { sub: `${count(parts.length)} rows` })}${foldHtml(W.person, html`${table(person)}<p class="wf-sys__l">${W.personFoot}</p>`, { sub: `${count(person.length)} rows` })}</div>`;
}

/** One line of a list of checks: its icon, its name and what it means. */
const check = (icon, b, small) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${b}</b><small>${small}</small></span></li>`;

/**
 * `p-wae-trust`: Who and what it trusts, folded, as the WorkAutomationEdit card draws it: the checks on every delivery, each before
 * anything is spent, and its session and its number. A schedule starts from the deployment's own clock, and a command its forge
 * event wakes receives no event text: each says so in place of a forge's checks.
 */
export function automationTrust(view) {
  const t = view?.data?.triggerDetail?.trigger ?? view?.data?.triggerGets?.trigger ?? null;
  if (t === null) return null;
  const W = AUTOMATION_FIELDS_WORDS;
  const row = Number.isSafeInteger(view?.query?.index) ? view.query.index + 1 : null;
  const who = view.role === "agent" && !OWN_START_TYPES.includes(t.type) ? null : triggerWhoMayFire(t);
  const cron = t.type === "cron";
  const main = t.type === "after_merge";
  const local = t.runKind === "local";
  const checks = main
    ? [
        check("git", "After a merge", "the worker looks at the default branch itself, once a minute, with no event from outside"),
        check("folder", "Of the files it names", "a merge of other files asks for nothing"),
        ...(t.main?.proof === "checks" ? [check("done", "On the repository's own checks", "nothing runs, and it reads what the forge says of the newest commit")] : [
          check("key", "With a token that only reads", "it opens nothing and pushes nothing, and no grant merges for it"),
          check("chain", "Within the caps", "the rows of What applies, money last"),
        ]),
      ]
    : cron
    ? [
        check("clock", "On its schedule", "the deployment's own clock starts it, with no event from outside"),
        check("clock", "In its hours", "a quiet window holds it, and drops nothing"),
        ...(typeof t.repository === "string" ? [check("git", "On a protected branch", "the default branch needs a review and takes no force push, read before any clone")] : []),
        check("chain", "Within the caps", "the rows of What applies, money last"),
      ]
    : [
        check("key", "Signed", "the webhook's signature, over the body it received, or the poller's own read"),
        check("refused", "Not its own echo", "a label or comment by pi's own account starts nothing"),
        check("shield", "From someone who may", who ?? "the forge's own rule, which an agent's read does not hold"),
        check("layers", "Once", `the same delivery again within ${FORGE_JOB_RETENTION_DAYS} days starts nothing`),
        check("clock", "In its hours", "a quiet window holds it, and drops nothing"),
        ...(local ? [check("terminal", "A command, not a session", "its command receives no event text and no actor; it reads what it needs itself")] : [check("git", "On a protected branch", "the default branch needs a review and takes no force push, read before any clone")]),
        check("spend", "Within the caps", "the rows of What applies, money last"),
      ];
  const session = [
    ...(cron || local ? [] : [t.resume === true ? check("comment", "It keeps its session", `the next run on the same issue goes on where the last one stopped, within ${SESSION_DAYS} days by default: each machine keeps a session that long`) : check("comment", "It keeps no session", "each run starts afresh")]),
    check("pr", t.mayMerge === true ? "It may merge" : "Nothing merges by itself", t.mayMerge === true ? "its agent may land its own change through the forge's checks and approvals when its flow or instructions ask for it; a job queued before this was set does not gain it" : "a merge grant or a person merges, on the Merging tab"),
    ...(row === null ? [] : [check("runs", `It is row ${row} of the triggers file`, "a row added above it, or one deleted there, gives it another number and another address")]),
  ];
  const sub = cron ? "its schedule starts it" : main ? "the worker starts it, after a merge" : "only people the forge lets start it";
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${W.trustTitle}</h2>${ui.tip(W.trustHelp)}<span class="wf-card__sub">${sub}</span></div>${foldHtml(W.checks, html`<ul class="wf-next">${checks}</ul>`, { sub: `${count(checks.length)} checks` })}${foldHtml(W.session, html`<ul class="wf-next">${session}</ul>`, { sub: row === null ? null : `row ${row}` })}</div>`;
}
