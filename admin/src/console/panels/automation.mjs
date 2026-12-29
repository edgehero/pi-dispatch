/**
 * Automations (issue #1359, the WorkAutomations card): `/automation`, everything that makes pi start on its own, each as one
 * sentence, grouped by what starts it (on the forge, a group per forge; on a schedule; always on; watching; learning), with how
 * many need a person, the week's schedules, what can never take effect, and the starters to add one. It replaced the old All
 * tab (issue #1259) and the Triggers list, whose address now opens it.
 *
 *   p-wau-kinds      By kind: the list's counts and filters, Needs you first, and a project's;
 *   p-wau-count      one line: how many can start work, how many cannot now, what starts next, what this week's starts paid;
 *   p-wau-list       Your automations: a row each, its status slot, name, project and "1 needs you", its sentence, its last
 *                    start and its state, the rest behind its arrow; the always-on ones that need nobody, and every learning one,
 *                    folded behind their count;
 *   p-wau-ask        Or say it: a sentence the Assistant drafts, or the form where there is none;
 *   p-wau-never      Never takes effect, only where the files prove it (`applies-view.mjs`, `neverTakesEffect`);
 *   p-wau-week       The next 7 days: a lane a schedule and a lane a pause window, runs, starts to come and starts refused;
 *   p-wau-templates  Start from a template: three starters and the way to all of them;
 *   p-wau-viewer     what a viewer reads here, and what is an operator's; on a read-only console, what it offers.
 *
 * Drawn from what the pages it links already read: the Triggers list's rows (`triggerListOf`: chips, last run, runs in 30 days,
 * this week's spend, each schedule's next start, machines and stalls, the week's lanes and quiet windows), the snapshot's watch
 * rules, merge grants, projects (their councils and roadmap drive), always-on automations and Needs you (#1462: the same items
 * Home lists, counted per automation), the dispatchers' list, the drive switches, what never takes effect and the starters.
 * Nothing here is new data. A row writes one thing, its `off` switch (#1484): off at once with its Undo, on through its preview.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { rowPoolTitle } from "../pool-named.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { exactTimeHtml, timeHtml } from "../when.mjs";
import { markOfItem } from "../needs-you.mjs";
import { fmtCost } from "../../panel.mjs";
import { triggerWhoMayFire } from "../../trigger-policy.mjs";
import { recordMatchesTrigger } from "../../trigger-match.mjs";
import { SCHEDULERS_UNREAD_NO_RULES_TEXT, SCHEDULERS_UNREAD_TEXT, SCHEDULES_PART_TEXT, TRIGGERS_FILE_ABSENT_TEXT, scheduleFilesDiffer } from "../../trigger-list.mjs";
import { fileUnreadWord } from "../../secrets-view.mjs";
import { docsHref, outcomeWord, recordReason } from "../../words.mjs";
import { changesOffered, plural, shownPath, snapshotMissingText, unreadAfter, unreadCauseOf, unreadLead } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { needsItemsOf, needsOf, pageMarks, projectSlot, projectsByJob } from "./overview.mjs";
import { startedWords } from "./dispatcher-starts.mjs";
import { listedResidentsOf, RESIDENT_STATE_WORDS, residentAction } from "./residents.mjs";

/** The list's filters, in the card's order: Needs you first, then every kind. */
export const AUTOMATION_FILTERS = Object.freeze([
  Object.freeze(["needs", "Needs you"]),
  Object.freeze(["all", "All"]),
  Object.freeze(["forge", "On the forge"]),
  Object.freeze(["schedule", "On a schedule"]),
  Object.freeze(["always", "Always on"]),
  Object.freeze(["watching", "Watching"]),
  Object.freeze(["learning", "Learning"]),
]);

/**
 * The words of this page that a test, the ledger or the docs hold, each the card's. Every sentence a person reads in a fixed
 * place is here, so a golden and its ledger say the same words.
 */
export const AUTOMATIONS_WORDS = Object.freeze({
  title: "Automations",
  sub: "What makes pi start on its own, each in one sentence",
  newOne: "New automation",
  list: "Your automations",
  viewerTitle: "As a viewer",
  viewer: "You read every automation, its last run and its next start, and you may check an event. Changing one is an operator's.",
  stays: "every rule with its sentence, its state, its last run and next start, the counts, the week, the starters and what is applied, and the event check",
  heldBack: "New automation, the switches, Edit, Arm again, Upgrade, Undo, the outside form and the sentence box; an always-on automation's purpose and its page's words; where the triggers file is",
  readOnlyTitle: "On a read-only console",
  readOnly: "Every row, the week and the starters, with no switch, no button and no form. The event check stays.",
  emptyTitle: "Nothing starts on its own",
  empty: "No rule, no always-on automation and no dispatcher yet.",
  fromTemplate: "Start from a template",
  askTitle: "Or say it",
  askFoot: "The Assistant drafts it and shows you the preview.",
  askLabel: "Describe an automation",
  askLead: "Draft this automation: ",
  askNoneTitle: "Or say it, with no Assistant",
  askNone: "This deployment has no Assistant, so a sentence has nobody to read it. The form asks the same things.",
  fillForm: "Fill in the form",
  setUpAssistant: "Set up the Assistant",
  fileLead: "The rules on the forge, on a schedule and watching are not shown, and the counts say at least.",
  fileTail: "Each service goes on with its last good copy.",
  residentsUnreadTitle: "The always-on automations could not be read",
  residentsUnread: "Not known: the list may lack some of them, and their count says not known, never 0.",
  dispatchersUnreadTitle: "The learning automations could not be read",
  dispatchersUnread: "Not known: the dispatchers' list did not answer, so the list may lack some of them.",
  schedulesUnreadTitle: "The schedules could not be read",
  // After the cause's lead (`unreadLead`): "Valkey did not answer" where it said nothing, else what it answered, or that the page ran late.
  schedulesSilent: "Valkey did not answer",
  schedulesUnread: "the next starts, the machines that serve them and what slipped are not known.",
  schedulesFile: "The rules are the file's.",
  schedulesPartTitle: "Not every queue's schedules were read",
  quietUnreadTitle: "The quiet hours could not be read",
  quietUnread: "The week draws no quiet lane and says so: no lane does not mean no window.",
  floor: "the run history was not read whole",
  differTitle: "Machines differ",
  differ: "triggers file is another copy, so no change to a schedule is taken up until they are the same. Its own page names the line that differs.",
  weekTitle: "The next 7 days",
  weekHelp: "A pause window makes work wait until it ends. It never refuses it. A window on a repository holds forge tasks, one on a folder holds schedules, and one on everything holds both.",
  weekNone: "No schedule and no pause window: nothing here starts by the clock.",
  neverTitle: "Never takes effect",
  // What a proof could not judge, by its reason (`neverTakesEffect`'s `untold`), in the event check's words.
  neverUntold: Object.freeze({ "earlier-rule": "The triggers file could not be read, so no rule is judged.", "no-open-hour": "The pause windows could not be read.", "job-cap-over-window": "The limits a job cap is held against could not be read." }),
  sourcesAndRules: "Sources and rules",
  dispatchers: "Dispatchers",
  learningFold: "that learn, or work in steps",
  inEveryRepository: "every repository pi-dispatch is connected to",
  offNext: "nothing: it is off",
  spentNext: "never: it was for one time",
  forgeNext: "when it happens",
  switchNote: "Off stops only new starts, so it needs no Confirm. Always-on and learning automations are paused and resumed on their own page.",
});

/** Each forge's group, in the card's words; a rule of a forge this list does not know is drawn under the last. */
const FORGE_GROUPS = Object.freeze({ github: "On GitHub", gitlab: "On GitLab", forgejo: "On Forgejo", azure: "On Azure DevOps", unknown: "On another forge" });

/** What each chip of a rule adds, as the card's lines: its icon and its word (`triggerListOf`'s chip kinds). */
const ADDS = Object.freeze({
  "costs-more": ["spend", "Costs more"],
  reaches: ["globe", "Reaches"],
  writes: ["edit", "Writes"],
  asks: ["parked", "Asks"],
  narrows: ["fit", "Narrows"],
  spent: ["done", "Spent"],
  option: ["info", "Option"],
});

/** The icon of each built-in starter, as the card draws it; any other starter takes a skill's. */
export const STARTER_ICONS = Object.freeze({ "dev-light": "tag", "dev-team": "fleet", docs: "skill", "founder-weekly": "flag", maintenance: "rerun", marketing: "comment", research: "search", sales: "steer", support: "parked" });

const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, "0");
const usd = (micros) => `$${formatMicros(micros)}`;
const dollars = (n) => `$${Number(n).toFixed(Number(n) % 1 === 0 ? 0 : 2)}`;
const operatorOf = (view) => view?.role === "operator";
const card = ({ title, help = null, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub === null || sub === undefined ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
/** A state tile (the card's `stt`): its mark, its title, what it means and what to do. */
const tile = (mark, title, text, acts = null) => html`<article class="stt">${ui.mark(mark)}<div><b>${title}</b><p>${text}</p>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</div></article>`;

// ---- words ---------------------------------------------------------------------------------------------------------------

/** A list of names in words: "a", "a or b", "a, b or c". */
const either = (items, word = "or") => (items.length <= 1 ? items : [...items.slice(0, -1).flatMap((x, i) => (i === 0 ? [x] : [", ", x])), ` ${word} `, items.at(-1)]);
const code = (text) => html`<code class="wf-mono">${text}</code>`;

/** What a pull request's action words are in a sentence, each forge's spelling (`PR_ACTIONS`) to one word. */
const ACTION_WORDS = Object.freeze({ labeled: "is labelled", label_updated: "is labelled", opened: "opens", open: "opens", created: "opens", synchronize: "changes", synchronized: "changes", update: "changes", updated: "changes", reopened: "reopens", reopen: "reopens", review_submitted: "gets a review", approved: "is approved", closed: "closes", close: "closes" });
const WEEKDAYS = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);

/** A time zone as a sentence says it: UTC by its name, any other by its own, and one not published as the machine's clock. */
const zoneWords = (zone) => (zone === "UTC" || zone === "Etc/UTC" ? "UTC" : typeof zone === "string" && zone !== "" ? zone : "on its machine's clock");

/**
 * A schedule's pattern as a person says it, where it is one a sentence holds: "Every night at 03:00 UTC", "Every day at 06:00
 * UTC", "Every Monday at 06:00 UTC", "Every weekday at 09:30 UTC". A night is 20:00 to 05:59, as a nightly job's. Any other
 * pattern is said as it is written.
 */
export function cronWords(pattern, zone = null) {
  const fields = typeof pattern === "string" ? pattern.trim().split(/\s+/) : [];
  const [m, h, dom, mon, dow] = fields.length === 6 ? fields.slice(1) : fields;
  const at = /^\d{1,2}$/.test(m ?? "") && /^\d{1,2}$/.test(h ?? "") && Number(m) < 60 && Number(h) < 24 ? `${pad(h)}:${pad(m)}` : null;
  if (at === null || dom !== "*" || mon !== "*" || (fields.length !== 5 && fields.length !== 6) || (fields.length === 6 && fields[0] !== "0")) return null;
  const when = `${at} ${zoneWords(zone)}`;
  if (dow === "*") return `Every ${Number(h) >= 20 || Number(h) < 6 ? "night" : "day"} at ${when}`;
  if (/^[0-7]$/.test(dow)) return `Every ${WEEKDAYS[Number(dow)]} at ${when}`;
  if (dow === "1-5") return `Every weekday at ${when}`;
  return null;
}

/**
 * A label rule's labels as a sentence says them, every list whole (`any` one of, `all` each of, `none` not one of): "labelled `a`
 * or `b`, and with `c`, and not `d`". Null where it names none.
 */
function labelsHtml(t) {
  const list = (names, word) => either(names.map(code), word);
  const any = Array.isArray(t.any) && t.any.length > 0 ? t.any : null;
  const all = Array.isArray(t.all) && t.all.length > 0 ? t.all : null;
  const none = Array.isArray(t.none) && t.none.length > 0 ? t.none : null;
  if (any === null && all === null && none === null) return null;
  return html`${any !== null ? html`labelled ${list(any, "or")}` : all !== null ? html`labelled ${list(all, "and")}` : "labelled"}${any !== null && all !== null ? html`, and with ${list(all, "and")}` : null}${none !== null ? html`, and not ${list(none, "or")}` : null}`;
}

/** The files whose change asks for a test: every one, or two by name and how many more. */
function pathsHtml(paths) {
  const list = Array.isArray(paths) ? paths : [];
  if (list.length === 0 || list.includes("**")) return "any file";
  return list.length <= 2 ? either(list.map(code)) : html`${code(list[0])}, ${code(list[1])} or ${list.length - 2} more`;
}

/** What starts a rule, as the first half of its sentence. */
export function startsHtml(t, zone) {
  if (t.type === "cron") {
    // An agent token's copy keeps no pattern: a schedule, and no "unknown" where its time is held back.
    if (typeof t.pattern !== "string") return "On a schedule";
    const said = cronWords(t.pattern, zone);
    // Issue #1626: its health target, while which is met it ends free.
    const only = typeof t.onlyWhenOff === "string" ? html`, only while <b>${t.onlyWhenOff}</b> is off` : null;
    return said === null ? html`On the schedule ${code(t.pattern ?? "unknown")}${only}` : html`<b>${said}</b>${only}`;
  }
  // Issue #1359 row 6: a watch rule starts on a finding its source delivers; it fell to a pull request's words before.
  if (t.type === "watch") return html`When <b>${t.id ?? "its rule"}</b> admits a finding from ${t.source ?? "its source"}`;
  // Issue #1581: at most two of its paths, since the page of the automation names them all.
  if (t.type === "after_merge") return html`After a merge into the default branch of ${t.repository ?? "its repository"} that changes ${pathsHtml(t.paths)}`;
  if (t.type === "comment") return html`When someone writes <b>${t.phrase ?? "its phrase"}</b> in a comment`;
  if (t.type === "label") return html`When an issue is ${labelsHtml(t) ?? "labelled"}`;
  const item = t.forge === "gitlab" ? "merge request" : "pull request";
  if (t.type === "issue") return html`When ${t.number ? html`issue <b>#${t.number}</b>` : "an issue"} closes${t.once ? ", once" : null}`;
  const acts = [...new Set((Array.isArray(t.action) ? t.action : []).map((a) => ACTION_WORDS[a] ?? a))];
  const verdicts = Array.isArray(t.reviewState) && t.reviewState.length > 0 ? html`, its verdict ${either(t.reviewState.map(code))}` : null;
  // A pull request rule's labels narrow only its label deliveries (the receiver's filters), so they are said of those alone.
  const labels = labelsHtml(t) === null ? null : html` (a label delivery only where it is ${labelsHtml(t)})`;
  return html`When ${t.number ? html`${item} <b>#${t.number}</b>` : `a ${item}`} ${acts.length > 0 ? either(acts) : "changes"}${verdicts}${labels}${t.once ? ", once" : null}`;
}

/** What a rule then does, the second half: the skill it runs, where a schedule's folder or repository is. */
export function doesHtml(t) {
  // A watch rule that keeps an issue runs no skill: it opens the issue and updates it itself.
  if (t.type === "watch" && t.mode === "issue") return html`pi keeps an issue${typeof t.issue?.repo === "string" ? html` in ${t.issue.repo}` : null}`;
  // An agent token's copy says that a rule runs a command (`hasCommand`) and never which: a command, never the deployment's flow.
  const what = typeof t.command === "string" ? html`runs the command ${code(t.command)}` : t.hasCommand === true ? "runs a command" : html`runs <b>${t.flow ?? "the deployment's flow"}</b>`;
  if (t.type === "after_merge") return t.main?.proof === "checks" ? "pi-dispatch reads the checks on it" : html`pi ${what} to test it`;
  if (t.type === "cron" && typeof t.repository === "string") return html`pi ${what} on ${t.repository}`;
  if (t.type === "cron" || t.runKind === "local") return html`pi ${what}${typeof t.folder === "string" ? html` in the folder ${shownPath(t.folder)}` : null}`;
  return html`pi ${what}`;
}

/** A rule's sentence: what starts it, then what it does. */
export function ruleSentence(t, zone = null) {
  return html`${startsHtml(t, zone)}, ${doesHtml(t)}.`;
}

/**
 * The model a rule's jobs run, as a person says it: a role's ("a model drawn from strong"), one named ("gpt-5, on openai"), a
 * pool's, or the deployment's own.
 */
function modelWords(t) {
  if (typeof t.modelPool?.name === "string") return `a model drawn from ${rowPoolTitle(t)}`;
  if (t.modelSelection?.kind === "random" || t.modelSelection?.kind === "ordered") return `a model drawn from its pool of ${plural(t.modelSelection.models?.length ?? 0, "model")}`;
  const model = typeof t.model === "string" ? t.model : null;
  if (model === null) return "the deployment's model";
  if (model.startsWith("role:")) return `a model drawn from ${model.slice(5)}`;
  return typeof t.provider === "string" ? `${model}, on ${t.provider}` : model;
}

/** Something to know about a rule where its forge would surprise a person; null where nothing does. */
export function goodToKnow(t) {
  if (t.off === true) return "Nothing starts this one until it is switched on. Jobs it queued before, and their questions, approvals and follow-ups, go on.";
  if (t.disarmed) return "It ran once and keeps its row, so history keeps its number. Arm again sets it ready for the next time.";
  if (t.type === "comment") return "A comment can select another declared flow. It still uses this comment rule's options and reviewed constraints.";
  if (t.forge === "github" && t.type === "label") return `GitHub matches the issue's whole label set, so labelling or reopening it again starts another paid run${Number.isSafeInteger(t.replicas) && t.replicas > 1 ? `, times ${t.replicas}` : ""}.`;
  if (t.forge === "gitlab" && t.type === "pull_request") return "On GitLab, a changed label counts as an update. A merge does not count as a close.";
  if (t.forge === "azure" && t.type === "pull_request") return "Azure pull request actions are created and updated. Labels and close-only actions are not available.";
  return null;
}

// ---- the model -------------------------------------------------------------------------------------------------------------

/**
 * Whom each thing that waits for a person belongs to (#1462): the same items Home and Needs you list (`needsItemsOf`), each to the
 * automation it came from: a run's to the rule whose records it matches (`recordMatchesTrigger`, by its record where the run
 * history holds it, a schedule's by its id alone), an always-on automation's to it by its name, a roadmap's to its project's
 * drive. What came from nothing of these (a doctor, a sign-in) is no automation's. `{ known, byKey }`: `known` false where the
 * requests were not read, so no row says that nothing waits.
 */
function waitingByAutomation(view, s, rules) {
  if (s === null) return { known: false, byKey: new Map() };
  let need;
  let items;
  try {
    need = needsOf(s, { now: view.now });
    items = need.questionsKnown ? needsItemsOf(need, { ...view, role: "viewer" }, projectsByJob(s)) : [];
  } catch {
    return { known: false, byKey: new Map() };
  }
  const records = s.recordDetails instanceof Map ? s.recordDetails : new Map();
  const runs = Array.isArray(s.runs) ? s.runs : [];
  const ruleOf = (id) => {
    const record = records.get(id) ?? runs.find((r) => r?.jobId === id) ?? null;
    // A rule's own last run is one of its records, so a run the window no longer holds is still found where it is the last.
    const row = rules.find((r) => r.lastRun?.jobId === id) ?? rules.find((r) => (record !== null ? recordMatchesTrigger(record, r.trigger) : r.trigger.type === "cron" && recordMatchesTrigger({ jobId: id, kind: typeof r.trigger.repository === "string" && r.trigger.forge ? r.trigger.forge : "local" }, r.trigger)));
    return row === undefined ? null : `rule:${row.index}`;
  };
  const byKey = new Map();
  for (const it of items) {
    // A wait check that answers unreadably names its rule by its row, and holds no run of its own.
    const key = it.kind === "resident-question" ? `resident:${it.asker}` : it.kind === "resident" ? `resident:${it.ref}` : it.kind === "roadmap" ? `roadmap:${it.project}` : it.kind === "workflow-stopped" ? `dispatcher:${it.dispatcher}` : it.kind === "wait-unclear" ? (Number.isSafeInteger(it.trigger) ? `rule:${it.trigger}` : null) : typeof it.jobId === "string" ? ruleOf(it.jobId) : typeof it.runId === "string" ? ruleOf(it.runId) : null;
    if (key === null) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(it);
  }
  return { known: need.questionsKnown === true && need.unread.length === 0, atLeast: need.unread.length > 0, byKey };
}

/**
 * A rule's number, the row of the triggers file every page names it by: with the file's own name for an operator ("7 in
 * triggers.json"), as the card has it, and alone where the page does not know it or its reader may not (a viewer reads where the file
 * is held back, `AUTOMATIONS_WORDS.heldBack`). Never "in the triggers file", which would send a person to a file (#1293's rule).
 */
const ruleWord = (view, index) => {
  const path = view?.data?.configLocations?.triggers;
  const name = operatorOf(view) && typeof path === "string" && path !== "" ? path.split(/[\\/]/).filter(Boolean).at(-1) ?? null : null;
  return name === null ? String(index + 1) : `${index + 1} in ${name}`;
};

/** A count of the run history in words, a floor where it was not read whole, "not known" where none was read. */
function runsText(n, stats, one = "run", many = `${one}s`) {
  if (n === null || n === undefined || (n === 0 && stats?.unread === true)) return "not known";
  return `${stats?.incomplete ? "at least " : ""}${plural(n, one, many)}`;
}
/**
 * What a week's starts paid, in Spend's words (`fmtCost`: an estimate, a floor or a plan's notional cost says so itself); "paid"
 * only where it is a metered sum read whole. Null where the history was not read.
 */
const paidText = (stats) => {
  if (!stats?.weekCost || (stats.unread && stats.weekRuns === 0)) return null;
  const whole = !stats.incomplete && !stats.costIncomplete && stats.weekCost.class === "metered" && stats.weekCost.floor !== true;
  return whole ? `${fmtCost(stats.weekCost)} paid` : `${fmtCost(stats.weekCost)}${stats.incomplete || stats.costIncomplete ? ", partly metered" : ""}`;
};

/** A rule's last run as a fact: its id, what came of it and when. */
function lastRunHtml(r, view) {
  const last = r.lastRun;
  if (!last) return r.stats?.runs30d === null || r.stats?.unread ? "not known: the run history was not read" : "none in 30 days";
  const at = Date.parse(last.endedAt ?? last.startedAt ?? "");
  const word = outcomeWord(last.outcome, recordReason(last));
  return html`<span class="code">${last.jobId}</span> ${(word?.word ?? last.outcome ?? "ended").toLowerCase()}${Number.isFinite(at) ? html` ${timeHtml(at, view.now)}` : null}`;
}

/** A schedule's next start as a fact: when, and whether it is on time, slipped or stalled. */
function nextHtml(r) {
  const t = r.trigger;
  const n = r.nextFire;
  if (t.off === true) return AUTOMATIONS_WORDS.offNext;
  if (t.disarmed) return AUTOMATIONS_WORDS.spentNext;
  if (n === null || n === undefined) return AUTOMATIONS_WORDS.forgeNext;
  if (n.unread) return "not known: the schedules could not be read";
  if (n.part) return "not known: not every queue's schedules could be read";
  if (n.at === null) return n.problem ?? "none is published: its machine's doctor says why";
  const how = n.health === "on-time" ? "on time" : n.health === "stalled" ? `stalled: ${plural(n.stalls ?? 0, "slip")}` : n.health === "overdue" ? `due, and not started${Number.isSafeInteger(n.stalls) && n.stalls > 0 ? `: slipped ${n.stalls === 1 ? "once" : `${n.stalls} times`}` : ""}. After ${n.stallLimit} times it is called stalled` : n.health;
  return html`${exactTimeHtml(n.at)}, ${how}`;
}

/**
 * Where a rule's jobs run: a schedule's machines, or any machine for a forge rule, with its venue where the file names one. A
 * schedule no machine has published runs nowhere yet, whatever its machines disagree on, as the Triggers list said it.
 */
function whereText(r) {
  const hosts = r.nextFire?.hosts ?? [];
  const cron = r.trigger.type === "cron";
  const place = hosts.length > 0 ? either(hosts).join("") : !cron ? "any machine" : r.trigger.off === true ? "not scheduled on any machine" : r.nextFire?.unread || r.nextFire?.part ? "not known" : "not published";
  return typeof r.trigger.backend === "string" ? `${place}, ${r.trigger.backend}` : place;
}

/** A rule's hidden fields, for its switch: its row and the digest of the entry this page drew (an operator's form only). */
const switchHidden = (view, index) => {
  const digest = view?.data?.triggerDigests?.[index];
  return typeof digest === "string" ? [["index", index, "int"], ["pageDigest", digest]] : null;
};

/**
 * The rules a note of Never takes effect is about (`neverForRole`'s `rows`, numbered from 1): every rule of a scope no hour is open
 * in, since that scope holds them all; of any other, its first alone, since the rows after it are the rules that cause it (an
 * earlier rule that takes its events), which do take effect.
 */
const neverSubjects = (note) => (!Array.isArray(note?.rows) ? [] : note.reason === "no-open-hour" ? note.rows : note.rows.slice(0, 1));

/** Rows of the triggers file's rules that start jobs (`triggerListOf`'s rows), each as the list draws it. */
function ruleRows(view, list, waiting, never) {
  const rows = [];
  // Where this page's snapshot holds no item of a rule, what the fleet reader keeps beside the sidebar's number marks its last run
  // (`pageMarks`), as the Triggers list marked it: an agent's page, and one whose snapshot read no lanes, mark it all the same.
  const marks = pageMarks(view);
  for (const r of Array.isArray(list?.rows) ? list.rows : []) {
    const t = r.trigger;
    const key = `rule:${r.index}`;
    const items = waiting.byKey.get(key) ?? [];
    const neverNote = never.find((n) => neverSubjects(n).includes(r.index + 1)) ?? null;
    const spent = Boolean(t.disarmed);
    const off = t.off === true;
    const slipped = r.nextFire && (r.nextFire.problem || r.nextFire.health === "stalled" || r.nextFire.health === "overdue");
    const kept = marks !== null && typeof r.lastRun?.jobId === "string" && Object.hasOwn(marks.runs, r.lastRun.jobId) ? marks.runs[r.lastRun.jobId] : null;
    const mark = items.length > 0 ? markOfItem(items[0]) : kept ?? (slipped || neverNote !== null ? "fix" : null);
    const at = r.lastRun ? Date.parse(r.lastRun.endedAt ?? r.lastRun.startedAt ?? "") : NaN;
    const scheduleProject = t.type === "cron" ? (view.data?.snapshot?.schedulers ?? []).find((x) => x?.key === t.id)?.project ?? null : null;
    const week = r.stats?.weekRuns;
    const paid = paidText(r.stats);
    rows.push({
      key, kind: "rule", index: r.index,
      group: t.type === "cron" ? "schedule" : `forge:${Object.hasOwn(FORGE_GROUPS, t.forge) ? t.forge : "unknown"}`,
      name: automationName(t, r.index),
      href: hrefOf("trigger", { index: r.index }),
      project: r.lastRun?.project ?? scheduleProject ?? null,
      needs: items.length, mark, off, spent,
      canStart: !off && !spent && neverNote === null,
      sentence: ruleSentence(t, r.nextFire?.zone ?? null),
      last: Number.isFinite(at) ? at : r.stats?.unread ? "not known" : "never",
      state: spent ? { word: "Spent", icon: "done", tone: "idle" } : { switch: true, on: !off },
      props: [
        ["Rule", ruleWord(view, r.index)],
        ["This week", spent && t.disarmed?.jobId ? html`spent by <span class="code">${t.disarmed.jobId}</span>` : `${runsText(week, r.stats, "start")}${paid === null ? "" : `, ${paid}`}`],
        ["Runs", `${t.command ?? t.flow ?? "the deployment's flow"}, with ${modelWords(t)}`],
        ["Where", whereText(r)],
        ...(t.type === "cron" ? [] : [["Who may start it", triggerWhoMayFire(t)], ["In", t.repository ?? AUTOMATIONS_WORDS.inEveryRepository]]),
        ["Last run", lastRunHtml(r, view)],
        ["Next", nextHtml(r)],
        ["30 days", runsText(r.stats?.runs30d, r.stats)],
      ],
      adds: (Array.isArray(r.chips) ? r.chips : []).filter((c) => c.kind !== "off").map((c) => ({ icon: (ADDS[c.kind] ?? ADDS.option)[0], word: (ADDS[c.kind] ?? ADDS.option)[1], text: c.kind === "spent" && t.disarmed?.jobId ? `by ${t.disarmed.jobId}` : c.text })),
      note: [...(r.unknown ?? []).filter((p) => p !== "History unavailable"), ...(goodToKnow(t) === null ? [] : [goodToKnow(t)])],
      acts: (v) => {
        const open = ui.btn({ href: hrefOf("trigger", { index: r.index }), kind: ["sm"], label: "Open" });
        if (!changesOffered(v)) return open;
        const hidden = switchHidden(v, r.index);
        if (spent) return html`${hidden === null ? ui.btn({ href: hrefOf("trigger", { index: r.index }), kind: ["sm"], icon: "rerun", label: "Arm again" }) : ui.actForm({ action: "trigger-arm", hidden, label: "Arm again", icon: "rerun" })}${ui.btn({ href: hrefOf("trigger", { index: r.index }), kind: ["sm", "ghost"], label: "Open" })}`;
        return html`${open}${ui.btn({ href: `${hrefOf("trigger-edit", { index: r.index })}#p-wae-it`, kind: ["sm", "ghost"], icon: "edit", label: "Edit" })}`;
      },
    });
  }
  return rows;
}

/** The triggers file's entries as the snapshot (or, with Valkey unread, the files) holds them. */
const fileOf = (view) => view?.data?.snapshot?.triggers ?? view?.data?.files?.triggers ?? null;
const entriesOf = (view) => (Array.isArray(fileOf(view)?.triggers) ? fileOf(view).triggers : []);

/** A watch rule's sentence: what it watches, and what comes of a finding. */
function watchSentence(t) {
  const source = typeof t.source === "string" ? code(t.source) : "its source";
  return html`When ${source} reports something${Number.isSafeInteger(t.maxPerDay) ? html`, at most ${plural(t.maxPerDay, "finding")} a day` : null}, ${t.mode === "issue" ? "pi-dispatch keeps an issue for it" : html`pi looks into it with <b>${t.flow ?? "its flow"}</b>`}.`;
}

/** The watch rules of the triggers file, each a row of Watching, with the switch every rule has. */
function watchRows(view) {
  return entriesOf(view).filter((t) => t?.type === "watch" && Number.isSafeInteger(t.index)).map((t) => ({
    key: `watch:${t.index}`, kind: "watch", index: t.index, group: "watching",
    name: automationName(t, t.index, () => (typeof t.id === "string" ? t.id : `Rule ${t.index + 1}`)),
    href: hrefOf("watch", typeof t.id === "string" ? { rule: t.id } : null),
    project: null, needs: 0, mark: null, off: t.off === true, spent: false, canStart: t.off !== true,
    sentence: watchSentence(t), last: "not known",
    state: { switch: true, on: t.off !== true },
    props: [
      ["Rule", ruleWord(view, t.index)],
      ["Runs", t.mode === "issue" ? "no skill: the worker writes the issue itself" : `${t.flow ?? "its flow"}, with ${modelWords(t)}`],
      ["Where", t.mode === "issue" ? "the worker itself" : typeof t.backend === "string" ? `any machine, ${t.backend}` : "any machine"],
      ["Next", AUTOMATIONS_WORDS.forgeNext],
    ],
    adds: [...(Number.isSafeInteger(t.maxPerDay) || Number.isSafeInteger(t.cooldownMs) ? [{ icon: "fit", word: "Narrows", text: [Number.isSafeInteger(t.maxPerDay) ? `${plural(t.maxPerDay, "finding")} a day` : null, Number.isSafeInteger(t.cooldownMs) ? `${Math.round(t.cooldownMs / 3_600_000) || 1}h between two of the same` : null].filter(Boolean).join(", ") }] : [])],
    note: ["A finding never chooses the skill, the model, the folder or a permission."],
    acts: () => ui.btn({ href: hrefOf("watch", typeof t.id === "string" ? { rule: t.id } : null), kind: ["sm"], label: "Open" }),
  }));
}

/** The always-on automations, each a row: its state word and its one action, as their own page has them. */
function residentRows(view, waiting) {
  const rs = listedResidentsOf(view);
  const operator = operatorOf(view);
  return (Array.isArray(rs?.rows) ? rs.rows : []).map((r) => {
    const key = `resident:${r.name}`;
    const items = waiting.byKey.get(key) ?? [];
    const [tone, icon, word] = RESIDENT_STATE_WORDS[r.state] ?? RESIDENT_STATE_WORDS.unknown;
    const spend = r.spend && Number.isSafeInteger(r.spend.settledMicros) && Number.isSafeInteger(r.spend.holdMicros) ? `${usd(r.spend.settledMicros)} of ${usd(r.spend.holdMicros)}` : null;
    const beat = Number.isSafeInteger(r.heartbeatAgeMs) && Number.isFinite(view.now) ? view.now - r.heartbeatAgeMs : null;
    const at = Number.isFinite(beat) ? beat : typeof r.at === "string" ? Date.parse(r.at) : Number.isSafeInteger(r.at) ? r.at : NaN;
    const purpose = operator && typeof r.purpose === "string" && r.purpose.trim() !== "" ? r.purpose.trim() : null;
    return {
      key, kind: "resident", group: "always", name: r.name, href: hrefOf("resident", { name: r.name }),
      project: typeof r.project === "string" ? r.project : null,
      needs: items.length, mark: items.length > 0 ? markOfItem(items[0]) : null,
      off: false, spent: false, canStart: ["running", "starting", "restarting"].includes(r.state),
      sentence: html`<b>Always on${purpose === null ? "." : ":"}</b>${purpose === null ? null : html` ${purpose}`}`,
      last: Number.isFinite(at) ? at : "not known",
      state: { word, icon, tone },
      props: [
        ...(r.paused ? [["Paused", html`${Number.isFinite(Date.parse(r.paused.at ?? "")) ? timeHtml(Date.parse(r.paused.at), view.now) : "at a time not known"}${operator && typeof r.paused.by === "string" ? `, by ${r.paused.by}` : ""}`]] : []),
        ...(r.restarts !== null && r.restarts !== undefined ? [["Restarts", plural(r.restarts, "restart")]] : []),
        ...(spend === null ? [] : [["Spent today", spend]]),
        ...(Array.isArray(r.models) && r.models.length > 0 ? [["Models", r.models.map((m) => m.ref).join(", ")]] : []),
        ["Where", r.elsewhere ? `${r.elsewhere.host}, runs elsewhere` : r.host ?? "any machine"],
      ],
      adds: [], note: [],
      acts: (v) => html`${ui.btn({ href: hrefOf("resident", { name: r.name }), kind: ["sm"], label: "Open its page" })}${residentAction(r, v) ?? null}`,
    };
  });
}

/** The dispatchers, the roadmaps that drive, the councils and the merge grants: Learning, each in shadow or at work. */
function learningRows(view, waiting) {
  const rows = [];
  const d = view?.data?.dispatchers;
  for (const row of Array.isArray(d?.list?.rows) ? d.list.rows : []) {
    if (typeof row?.id !== "string") continue;
    const workflow = row.mode === "workflow";
    // Issue #1359 (#1462): its workflows that stopped for a person, the Needs you items Home lists, counted on its row.
    const items = waiting.byKey.get(`dispatcher:${row.id}`) ?? [];
    const state = row.unavailable ? { word: "Not known", icon: "attention", tone: "attention" } : row.paused ? { word: "Paused", icon: "pause", tone: "attention" } : workflow ? { word: "At work", icon: "running", tone: "running" } : { word: "Shadow", icon: "eye", tone: "idle" };
    rows.push({
      key: `dispatcher:${row.id}`, kind: "dispatcher", group: "learning", name: row.id, href: hrefOf("dispatchers", { id: row.id }),
      project: null, needs: items.length, mark: items.length > 0 ? markOfItem(items[0]) : null, off: false, spent: false, canStart: workflow && !row.paused && !row.unavailable,
      sentence: workflow ? "When a watch finds something, pi follows it in short steps until it settles." : "When a watch finds something, a decision model says what it would start.",
      last: "not known", state,
      props: [["Mode", workflow ? "workflow: fresh step jobs, waiting between them" : "shadow: it decides and starts nothing"], ...(workflow ? [["Jobs it starts", row.startsUnavailable ? "not known: Valkey did not answer" : startedWords(row.starts ?? null)]] : [])],
      adds: [], note: [],
      acts: () => ui.btn({ href: hrefOf("dispatchers", { id: row.id }), kind: ["sm"], label: workflow ? "Open its workflows" : "Open its journal" }),
    });
  }
  const s = view?.data?.snapshot ?? null;
  const drives = view?.data?.driveStates ?? null;
  const driveUnread = drives === null || drives.unread === true || drives.unreadable !== undefined;
  for (const p of Array.isArray(s?.projects?.projects) ? s.projects.projects : []) {
    if (typeof p?.id !== "string") continue;
    if (p.roadmap?.mode === "drive") {
      const key = `roadmap:${p.id}`;
      const items = waiting.byKey.get(key) ?? [];
      const real = driveUnread ? null : drives.byProject?.[p.id] ?? null;
      const stopped = !driveUnread && drives.stopped !== null && drives.stopped !== undefined;
      const state = driveUnread ? { word: "Not known", icon: "attention", tone: "attention" } : stopped ? { word: "Paused", icon: "pause", tone: "attention" } : real?.on === true ? { word: "On", icon: "running", tone: "running" } : { word: "Shadow", icon: "eye", tone: "idle" };
      rows.push({
        key, kind: "roadmap", group: "learning", name: `${p.id} roadmap`, href: hrefOf("project-roadmap", { id: p.id }), project: p.id,
        needs: items.length, mark: items.length > 0 ? markOfItem(items[0]) : null, off: false, spent: false, canStart: real?.on === true && !stopped,
        sentence: html`When a <b>Now</b> slot on ${p.id}'s roadmap frees, pi ${real?.on === true ? "starts" : "would start"} the next item.`,
        last: "not known", state, props: [["Mode", "drive"]], adds: [], note: [],
        acts: () => ui.btn({ href: hrefOf("project-roadmap", { id: p.id }), kind: ["sm"], label: "Open the roadmap" }),
      });
    }
    if (p.council && p.council.mode !== "off") {
      const n = Array.isArray(p.council.members) ? p.council.members.length : 0;
      rows.push({
        key: `council:${p.id}`, kind: "council", group: "learning", name: `${p.id} council`, href: hrefOf("council", { id: p.id }), project: p.id,
        needs: 0, mark: null, off: false, spent: false, canStart: false,
        sentence: html`Before a question reaches you, <b>${plural(n, "model")}</b> vote. The choice stays yours.`,
        last: "not known", state: p.council.mode === "shadow" ? { word: "Shadow", icon: "eye", tone: "idle" } : { word: "Advises", icon: "comment", tone: "running" },
        props: [["Mode", p.council.mode]], adds: [], note: [],
        acts: () => ui.btn({ href: hrefOf("council", { id: p.id }), kind: ["sm"], label: "Open the council" }),
      });
    }
  }
  for (const t of entriesOf(view)) {
    if (typeof t?.mergeGrant?.mode !== "string" || !Number.isSafeInteger(t.index)) continue;
    const shadow = t.mergeGrant.mode === "shadow";
    const name = automationName(t, t.index);
    rows.push({
      key: `merge:${t.index}`, kind: "merge", group: "learning", name: `${name}, merging`, href: `${hrefOf("trigger", { index: t.index })}#p-trigger-merge`, project: null,
      needs: 0, mark: null, off: false, spent: false, canStart: false,
      sentence: shadow ? "Once checks pass, the worker would merge its changes." : "Once checks pass, the worker merges its changes.",
      last: "not known", state: shadow ? { word: "Shadow", icon: "eye", tone: "idle" } : { word: "Merges", icon: "done", tone: "ok" },
      props: [["Mode", t.mergeGrant.mode]], adds: [], note: [],
      acts: () => ui.btn({ href: `${hrefOf("trigger", { index: t.index })}#p-trigger-merge`, kind: ["sm"], label: "Open Merging" }),
    });
  }
  return rows;
}

const MODEL = new WeakMap();

/**
 * Every row of the page, with what each group and count needs: `{ rows, unread, waiting, never, list }`, or null where neither the
 * snapshot nor the files were read. Built once per drawn page.
 */
export function automationsOf(view) {
  if (view === null || typeof view !== "object") return null;
  if (MODEL.has(view)) return MODEL.get(view);
  const s = view.data?.snapshot ?? null;
  const list = view.data?.triggerList ?? null;
  if (s === null && list === null && !view.data?.files) {
    MODEL.set(view, null);
    return null;
  }
  const file = fileOf(view);
  const fileRead = Boolean(file) && !file.unreadable && !file.invalid && !file.unset;
  const never = Array.isArray(view.data?.never?.notes) ? view.data.never.notes : [];
  const rules = Array.isArray(list?.rows) ? list.rows : [];
  const waiting = waitingByAutomation(view, s, rules);
  const rs = listedResidentsOf(view);
  const d = view.data?.dispatchers;
  const unread = new Set([
    ...(fileRead ? [] : ["forge", "schedule", "watching"]),
    ...(rs === null || rs.state === "file-unreadable" || rs.state === "file-invalid" || rs.unknown ? ["always"] : []),
    ...(!d || d.unavailable || !d.list || d.list.unreadable || d.list.invalid || !Array.isArray(d.list.rows) ? ["learning"] : []),
  ]);
  const rows = [...ruleRows(view, list, waiting, never), ...watchRows(view), ...residentRows(view, waiting), ...learningRows(view, waiting)];
  const model = { rows, unread, waiting, never, list, file, fileRead, fleetChat: rs?.fleetChat ?? null };
  MODEL.set(view, model);
  return model;
}

/** Which of the card's kinds a row is: its group, every forge's as one. */
const kindOf = (row) => (row.group.startsWith("forge:") ? "forge" : row.group);

/** The rows a filter and a project choose. */
function chosen(m, view) {
  const kind = view?.query?.kind ?? "all";
  const project = view?.query?.project ?? null;
  return m.rows.filter((r) => (project === null || r.project === project) && (kind === "all" || (kind === "needs" ? r.needs > 0 : kindOf(r) === kind)));
}

// ---- the head and the filters -------------------------------------------------------------------------------------------------

/** The address of this page with its filters changed. */
const here = (view, over) => {
  const q = { kind: view?.query?.kind ?? null, project: view?.query?.project ?? null, ...over };
  return hrefOf("automation", { ...(q.kind && q.kind !== "all" ? { kind: q.kind } : {}), ...(q.project ? { project: q.project } : {}) });
};

/** The head's end: New automation, an operator's on a console that takes changes. */
export function automationsTitleEnd(view) {
  return changesOffered(view) ? ui.btn({ href: hrefOf("trigger-add"), kind: ["primary"], icon: "plus", label: AUTOMATIONS_WORDS.newOne }) : null;
}

/** `p-wau-kinds`: how many of each kind, each a link that narrows the list, then the projects, each a link too. */
export function automationsKinds(view) {
  const m = automationsOf(view);
  if (m === null) return null;
  const project = view?.query?.project ?? null;
  const pool = m.rows.filter((r) => project === null || r.project === project);
  // A kind that was not read has no count, and neither has All then: a count is never a floor said as a whole.
  const n = (key) => (key === "all" ? (m.unread.size > 0 ? null : pool.length) : key === "needs" ? (m.waiting.known || pool.some((r) => r.needs > 0) ? pool.filter((r) => r.needs > 0).length : null) : m.unread.has(key) ? null : pool.filter((r) => kindOf(r) === key).length);
  const kinds = ui.seg(AUTOMATION_FILTERS.map(([key, label]) => ({ label, count: n(key), href: here(view, { kind: key === "all" ? null : key }), on: (view?.query?.kind ?? "all") === key })), { label: "Kind" });
  const declared = Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects.map((p) => p?.id).filter((id) => typeof id === "string") : [];
  const seen = [...new Set(m.rows.map((r) => r.project).filter((p) => typeof p === "string"))];
  const names = [...new Set([...declared, ...seen])].sort();
  const projects = names.length === 0 ? null : ui.seg([{ label: "Every project", href: here(view, { project: null }), on: project === null }, ...names.map((id) => ({ label: id, href: here(view, { project: id }), on: project === id }))], { label: "Project" });
  return html`<div class="wf-tools" aria-label="By kind"><div class="wf-tools__f">${kinds}${projects}</div></div>`;
}

/** How the list reader begins the clause of a count that is a floor (`triggerListOf`). */
const FLOOR_LEAD = "Counts and spend are lower bounds: ";

/** `p-wau-count`: one line under the filters. */
export function automationsCount(view) {
  const m = automationsOf(view);
  if (m === null) return html`<p class="wf-sys"><span>${snapshotMissingText(view)}</span></p>`;
  // A council and a merge grant start nothing by themselves (one votes before a question reaches a person, the other lands what a
  // job made), so they are neither of the counts, and the line says what they are.
  const starters = m.rows.filter((r) => r.kind !== "council" && r.kind !== "merge");
  const can = starters.filter((r) => r.canStart).length;
  const cannot = starters.length - can;
  const councils = m.rows.filter((r) => r.kind === "council").length;
  const merges = m.rows.filter((r) => r.kind === "merge").length;
  const others = [...(councils > 0 ? [plural(councils, "council")] : []), ...(merges > 0 ? [plural(merges, "merge grant")] : [])];
  const besides = others.length === 0 ? null : ` ${others.join(" and ")} ${councils + merges === 1 ? "starts" : "start"} nothing by ${councils + merges === 1 ? "itself" : "themselves"}.`;
  const floor = m.unread.size > 0;
  const listed = m.list?.next ?? null;
  const nextRow = listed === null ? null : m.rows.find((r) => r.key === `rule:${listed.index}`) ?? null;
  // A schedule the files prove never starts (a pause window over every hour of its week) is no one's next start.
  const next = nextRow !== null && !nextRow.canStart ? null : listed;
  const stats = m.list?.stats ?? null;
  const started = stats === null || stats.weekRuns === null || stats.weekRuns === undefined || (stats.unread && stats.weekRuns === 0) ? null : stats.weekRuns;
  const paid = paidText(stats);
  // A floor says its cause, in the list reader's own clause ("a side of the fleet's run records could not be read").
  const cause = (Array.isArray(m.list?.problems) ? m.list.problems : []).find((p) => p.startsWith(FLOOR_LEAD))?.slice(FLOOR_LEAD.length).replace(/\.$/, "") ?? AUTOMATIONS_WORDS.floor;
  const week = started === null ? "This week: not known." : `This week: ${stats.incomplete ? "at least " : ""}${started} started${paid === null ? "" : `, ${paid}`}${stats.incomplete ? `: ${cause}.` : "."}`;
  return html`<p class="wf-sys"><span><b>${floor ? "At least " : ""}${can} can start work</b>, ${cannot} cannot now.${besides}${next === null ? null : html` Next: ${nextRow?.name ?? `rule ${next.index + 1}`}, ${exactTimeHtml(next.at)}.`} ${week}</span></p>`;
}

// ---- the list -----------------------------------------------------------------------------------------------------------------

/**
 * A row's state at its end: the switch where it acts (a form of one press for an operator on a console that takes changes, with
 * the entry this page drew), else its word and glyph, as Spent is drawn. A switch that cannot be pressed would look like one that
 * can, beside a page that says a viewer has none.
 */
function stateHtml(row, view) {
  const hidden = row.state.switch === true && changesOffered(view) && (row.kind === "rule" || row.kind === "watch") ? switchHidden(view, row.index) : null;
  if (hidden !== null) {
    const sw = ui.switchHtml({ action: row.state.on ? "trigger-off" : "trigger-on", hidden, on: row.state.on, label: row.name });
    return html`<span class="wf-auto__x">${sw}<small>${row.state.on ? "On" : "Off"}</small></span>`;
  }
  const state = row.state.switch === true ? (row.state.on ? { word: "On", icon: "play", tone: "ok" } : { word: "Off", icon: "pause", tone: "idle" }) : row.state;
  return html`<span class="wf-auto__x tone-${state.tone}">${ui.icon(state.icon, { size: "sm" })}<small>${state.word}</small></span>`;
}

/** One row: its slot, name, project and what waits, its sentence, its last start, its state, and the rest behind its arrow. */
function rowHtml(row, view) {
  const cls = `wf-auto${row.spent ? " wf-auto--spent" : row.off ? " wf-auto--off" : ""}`;
  const needs = row.needs > 0 ? html`<a class="badge tone-parked" href="${hrefOf("parked")}">${ui.icon("parked")}${row.needs} ${row.needs === 1 ? "needs" : "need"} ${operatorOf(view) ? "you" : "a person"}</a>` : null;
  const last = typeof row.last === "number" ? timeHtml(row.last, view.now) : row.last;
  const props = html`<dl class="wf-props">${row.props.map(([dt, dd]) => html`<div><dt>${dt}</dt><dd><span>${dd}</span></dd></div>`)}</dl>`;
  const adds = row.adds.length === 0 ? null : html`<ul class="wf-auto__a">${row.adds.map((a) => html`<li>${ui.icon(a.icon, { size: "sm" })}<span><b>${a.word}</b> ${a.text}</span></li>`)}</ul>`;
  const notes = row.note.map((n) => html`<p class="wf-sys__l">${ui.icon("info", { size: "sm" })} ${n}</p>`);
  const acts = row.acts(view);
  return html`<li class="${cls}" data-slot-here>
  ${ui.mark(row.mark, { you: operatorOf(view) })}
  <div class="wf-auto__m"><div class="tk__top"><a class="wf-auto__n" href="${row.href}">${row.name}</a>${row.project === null ? null : html`<span class="wf-ptag${projectSlot(row.project, view.data?.snapshot) === null ? "" : ` wf-ptag--${projectSlot(row.project, view.data?.snapshot)}`}">${row.project}</span>`}${needs}</div><p>${row.sentence}</p></div>
  <span class="wf-auto__s">${last}</span>
  ${stateHtml(row, view)}
  <details class="wf-auto__d"><summary aria-label="More about ${row.name}" title="More about ${row.name}">${ui.icon("chev-r", { size: "sm" })}</summary><div class="wf-auto__b">${props}${adds}${notes}${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</div></details>
</li>`;
}

/**
 * What the Triggers list's reader says of its own read (`triggerListOf`'s `problems`) that no part of this page says already: a
 * row the file holds that cannot be drawn, records of a newer release left out, more windows than are drawn. Not its caveat
 * that a renumbered rule can take an older rule's runs (a rule's number is its row, everywhere), nor what the tiles, the line
 * under the filters and the week say: the file's trouble, Valkey unread, schedules read in part, a count that is a floor.
 */
function listProblems(m) {
  const said = new Set([SCHEDULERS_UNREAD_TEXT, SCHEDULERS_UNREAD_NO_RULES_TEXT, SCHEDULES_PART_TEXT, TRIGGERS_FILE_ABSENT_TEXT, "Quiet windows could not be read; bands are unknown.", "Run history could not be read; counts and spend are unknown.", "Only the first quiet windows are projected.", "Only the first schedule lanes are projected."]);
  return (Array.isArray(m.list?.problems) ? m.list.problems : []).slice(1).filter((p) => !said.has(p) && !p.startsWith("The triggers file ") && !p.startsWith(FLOOR_LEAD));
}

/** Rows in a group, those that need a person first, then as the file or the list orders them. */
const ordered = (rows) => [...rows.filter((r) => r.needs > 0 || r.mark !== null), ...rows.filter((r) => !(r.needs > 0 || r.mark !== null))];
const autos = (rows, view) => html`<ul class="wf-autos">${rows.map((r) => rowHtml(r, view))}</ul>`;
const fold = (summary, sub, body) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${summary}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
const group = (title, body, end = null) => html`<div class="wf-autog"><div class="wf-autog__h"><h3 class="wf-h3">${title}</h3>${end === null ? null : html`<span>${end}</span>`}</div>${body}</div>`;

/** How the folded rows stand, in words: "4 running, 1 paused". */
function standing(rows) {
  const counts = new Map();
  for (const r of rows) {
    const w = r.state.switch === true ? (r.state.on ? "on" : "off") : r.state.word.toLowerCase();
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts].map(([w, n]) => `${n} ${w === "shadow" ? "in shadow" : w}`).join(", ");
}

/** `p-wau-list`: Your automations, one group per forge, then on a schedule, always on, watching and learning. */
export function automationsList(view) {
  const m = automationsOf(view);
  if (m === null) return card({ title: AUTOMATIONS_WORDS.list, body: html`<p class="wf-say">${snapshotMissingText(view)}</p>` });
  const rows = chosen(m, view);
  const groups = [];
  if (!m.fileRead) {
    const why = fileTrouble(m.file, "triggers file", view.data?.snapshot ?? null);
    // One word per case (`fileUnreadWord`, issue #988): a file nobody could read "could not be read", one read and refused "does not load".
    const title = m.file?.unset ? "No triggers file is configured" : `The triggers file ${fileUnreadWord("triggers", m.file) ?? "could not be read"}`;
    groups.push(tile("fix", title, `${AUTOMATIONS_WORDS.fileLead}${why === null ? "" : ` ${why}`} ${AUTOMATIONS_WORDS.fileTail}`, html`<a class="link" href="${hrefOf("trigger-check")}">Check an event</a>`));
  }
  const differ = scheduleFilesDiffer(view?.data?.snapshot?.hostBudgets);
  if (differ !== null) groups.push(tile("fix", AUTOMATIONS_WORDS.differTitle, `${differ.join(" and ")}: each machine's ${AUTOMATIONS_WORDS.differ}`, html`${differ.map((h) => html`<a class="link" href="${hrefOf("host", { name: h })}">Open ${h}</a>`)}`));
  const forges = [...new Set(rows.filter((r) => r.group.startsWith("forge:")).map((r) => r.group))].sort((a, b) => Object.keys(FORGE_GROUPS).indexOf(a.slice(6)) - Object.keys(FORGE_GROUPS).indexOf(b.slice(6)));
  for (const g of forges) groups.push(group(FORGE_GROUPS[g.slice(6)], autos(ordered(rows.filter((r) => r.group === g)), view)));
  const of = (key) => ordered(rows.filter((r) => r.group === key));
  if (of("schedule").length > 0) groups.push(group("On a schedule", autos(of("schedule"), view)));
  // A kind that was not read is said under the filters it could answer for: all of them, Needs you, and its own.
  const shows = (key) => ["all", "needs", key].includes(view?.query?.kind ?? "all");
  const always = of("always");
  if (always.length > 0 || (m.unread.has("always") && shows("always"))) {
    const loud = always.filter((r) => r.needs > 0 || r.mark !== null);
    const quiet = always.filter((r) => !loud.includes(r));
    const body = html`${m.unread.has("always") && shows("always") ? tile(null, AUTOMATIONS_WORDS.residentsUnreadTitle, AUTOMATIONS_WORDS.residentsUnread) : null}${loud.length > 0 ? autos(loud, view) : null}${quiet.length === 0 ? null : loud.length === 0 && quiet.length <= 2 ? autos(quiet, view) : fold(`${quiet.length} ${loud.length === 0 ? "" : "more"}`.trim() + (loud.length === 0 ? ` always on` : ""), standing(quiet), autos(quiet, view))}`;
    groups.push(group("Always on", body, html`<a class="link" href="${hrefOf("residents")}">All of them</a>`));
  }
  if (of("watching").length > 0) groups.push(group("Watching", autos(of("watching"), view), html`<a class="link" href="${hrefOf("watch")}">${AUTOMATIONS_WORDS.sourcesAndRules}</a>`));
  const learning = of("learning");
  if (learning.length > 0 || (m.unread.has("learning") && shows("learning"))) {
    const loud = learning.filter((r) => r.needs > 0 || r.mark !== null);
    const quiet = learning.filter((r) => !loud.includes(r));
    const body = html`${m.unread.has("learning") && shows("learning") ? tile(null, AUTOMATIONS_WORDS.dispatchersUnreadTitle, AUTOMATIONS_WORDS.dispatchersUnread) : null}${loud.length > 0 ? autos(loud, view) : null}${quiet.length === 0 ? null : fold(`${quiet.length} ${AUTOMATIONS_WORDS.learningFold}`, standing(quiet), autos(quiet, view))}`;
    groups.push(group("Learning", body, html`<a class="link" href="${hrefOf("watch")}#p-wwc-disp">${AUTOMATIONS_WORDS.dispatchers}</a>`));
  }
  if (m.rows.length === 0 && m.unread.size === 0) {
    const acts = changesOffered(view) ? html`${ui.btn({ href: hrefOf("trigger-add"), kind: ["sm", "primary"], icon: "plus", label: AUTOMATIONS_WORDS.newOne })}${ui.btn({ href: hrefOf("starters"), kind: ["sm"], label: AUTOMATIONS_WORDS.fromTemplate })}` : null;
    return card({ title: AUTOMATIONS_WORDS.list, body: tile(null, AUTOMATIONS_WORDS.emptyTitle, AUTOMATIONS_WORDS.empty, acts) });
  }
  if (rows.length === 0 && groups.length === 0) return card({ title: AUTOMATIONS_WORDS.list, body: html`<p class="wf-say">None of them ${view?.query?.kind === "needs" ? (m.waiting.known ? "needs a person now." : "is known to need a person: what waits could not be read whole.") : "is of this kind here."} <a class="link" href="${hrefOf("automation")}">All of them</a></p>` });
  return card({ title: AUTOMATIONS_WORDS.list, body: html`${groups}${listProblems(m).map((p) => html`<p class="wf-sys__l">${ui.icon("info", { size: "sm" })} ${p}</p>`)}${changesOffered(view) && m.rows.some((r) => r.state.switch === true) ? html`<p class="wf-sys__l">${AUTOMATIONS_WORDS.switchNote}</p>` : null}` });
}

// ---- the side ----------------------------------------------------------------------------------------------------------------

/**
 * `p-wau-ask`: the sentence box, for an operator on a console that takes changes. With an Assistant (the fleet chat), Draft hands
 * the sentence to it beside the page (`data-chat-say`); with none, the tile that leads to the form.
 */
export function automationsAsk(view) {
  if (!changesOffered(view)) return null;
  const m = automationsOf(view);
  if (m?.fleetChat === null || m === null) {
    return card({ title: AUTOMATIONS_WORDS.askTitle, body: tile(null, AUTOMATIONS_WORDS.askNoneTitle, AUTOMATIONS_WORDS.askNone, html`${ui.btn({ href: hrefOf("trigger-add"), kind: ["sm"], icon: "edit", label: AUTOMATIONS_WORDS.fillForm })}${ui.outLink({ href: docsHref("docs/fleet-chat.md"), label: AUTOMATIONS_WORDS.setUpAssistant })}`) });
  }
  return card({ title: AUTOMATIONS_WORDS.askTitle, body: html`<div class="as-in"><textarea id="wau-say" rows="2" maxlength="2000" aria-label="${AUTOMATIONS_WORDS.askLabel}" placeholder="every monday, update the dependencies in billing"></textarea><button class="btn btn--primary" type="button" data-chat-say="${AUTOMATIONS_WORDS.askLead}" data-chat-say-field="wau-say">Draft</button></div><p class="as-foot">${AUTOMATIONS_WORDS.askFoot}</p>` });
}

/** What a note's button says and where it goes: a cap is changed on its rule's page, a pause window under Settings. */
function neverAct(note) {
  if (note.reason === "no-open-hour") return ui.btn({ href: `${hrefOf("settings-defaults")}#p-wdfc-xwin`, kind: ["sm"], icon: "edit", label: "Change the pause windows" });
  const index = Number.isSafeInteger(note.rows?.[0]) ? note.rows[0] - 1 : null;
  if (index === null) return null;
  // Opening a rule changes nothing, so only Change its cap carries the edit glyph.
  if (note.reason !== "job-cap-over-window") return ui.btn({ href: hrefOf("trigger", { index }), kind: ["sm"], label: `Open rule ${index + 1}` });
  return ui.btn({ href: `${hrefOf("trigger-edit", { index })}#p-wae-limits`, kind: ["sm"], icon: "edit", label: "Change its cap" });
}

/** `p-wau-never`: what the files prove can never take effect, only where they prove it, each with the way to change it. */
export function automationsNever(view) {
  const n = view?.data?.never;
  if (!n || ((n.notes ?? []).length === 0 && (n.untold ?? []).length === 0)) return null;
  const acts = changesOffered(view);
  const notes = n.notes ?? [];
  return card({
    title: AUTOMATIONS_WORDS.neverTitle,
    sub: notes.length === 0 ? null : String(notes.length),
    body: html`${notes.length === 0 ? null : html`<ul class="wf-next">${notes.map((note) => html`<li>${ui.mark("fix")}<span><b>${note.title}</b><small>${note.sentence}</small></span></li>`)}</ul>`}${acts && notes.length > 0 ? html`<div class="tk__acts">${[...new Map(notes.map((note) => [JSON.stringify(note.rows), neverAct(note)])).values()]}</div>` : null}${[...new Set((n.untold ?? []).map((u) => u.reason))].map((reason) => html`<p class="wf-sys__l">${ui.icon("info", { size: "sm" })} <b>Not judged.</b> ${AUTOMATIONS_WORDS.neverUntold[reason] ?? "What it stands on could not be read."}</p>`)}`,
  });
}

/** `p-wau-templates`: three starters not applied here, the way to all of them, and one applied that has a newer copy (#1324). */
export function automationsTemplates(view) {
  const v = view?.data?.starters ?? null;
  const builtins = Array.isArray(v?.builtins) ? v.builtins : [];
  if (builtins.length === 0) return null;
  const applied = new Set((v?.applied ?? []).map((r) => r.name));
  const three = [...builtins.filter((b) => !applied.has(b.name)), ...builtins.filter((b) => applied.has(b.name))].slice(0, 3);
  // Issue #1324: one applied starter that has a newer copy, named with its Upgrade, which opens its page's preview.
  const newer = (v?.applied ?? []).find((r) => typeof r?.name === "string" && r.source === "builtin" && (r.copy?.states ?? []).includes("newer")) ?? null;
  const label = newer === null ? null : builtins.find((b) => b.name === newer.name)?.label ?? newer.name;
  const upgrade = newer === null ? null : html`<div class="wf-applied">${ui.icon("layers", { size: "sm" })}<span><b>${label}</b>, applied, has a newer copy.</span>${operatorOf(view) && !view?.readOnly ? ui.btn({ href: `${hrefOf("starter", { name: newer.name })}#p-wau-upgrade`, kind: ["sm"], label: "Upgrade" }) : null}</div>`;
  return card({
    title: AUTOMATIONS_WORDS.fromTemplate,
    end: html`<a class="link" href="${hrefOf("starters")}">All ${builtins.length}</a>`,
    body: html`<ul class="wf-tpls wf-tpls--rows">${three.map((b) => html`<li class="wf-tpl wf-tpl--row"><span class="wf-tpl__i">${ui.icon(STARTER_ICONS[b.name] ?? "skill")}</span><div><p class="wf-tpl__t"><a href="${hrefOf("starter", { name: b.name })}">${b.label}</a></p><span class="wf-tpl__c">At most ${dollars(b.cap.dayUsd)} a day, about ${dollars(b.typicalDayUsd)}</span></div></li>`)}</ul>${upgrade}`,
  });
}

/** `p-wau-viewer`: for a viewer, what is the operator's, what stays and what is held back; on a read-only console, what it offers. */
export function automationsViewer(view) {
  if (view?.role === "viewer") {
    return card({
      title: AUTOMATIONS_WORDS.viewerTitle,
      body: html`<p class="wf-say"><span>${ui.icon("eye", { size: "sm" })} <b>Viewer.</b> ${AUTOMATIONS_WORDS.viewer}</span></p><ul class="wf-next"><li>${ui.icon("done", { size: "sm" })}<span><b>Stays</b><small>${AUTOMATIONS_WORDS.stays}</small></span></li><li>${ui.icon("slot-held", { size: "sm" })}<span><b>Held back</b><small>${AUTOMATIONS_WORDS.heldBack}</small></span></li></ul>`,
    });
  }
  if (operatorOf(view) && view?.readOnly) return card({ title: AUTOMATIONS_WORDS.readOnlyTitle, body: html`<p class="wf-say"><span>${ui.icon("shield", { size: "sm" })} ${AUTOMATIONS_WORDS.readOnly}</span></p>` });
  return null;
}

// ---- the week ----------------------------------------------------------------------------------------------------------------

const WEEK_DAYS = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const LANE = 42;
const pct = (at, w) => (Number.isFinite(at) && w.end > w.start ? Math.max(0, Math.min(100, ((at - w.start) / (w.end - w.start)) * 100)) : 0).toFixed(3);
const utcClock = (ms) => `${WEEK_DAYS[new Date(ms).getUTCDay()]} ${pad(new Date(ms).getUTCHours())}:${pad(new Date(ms).getUTCMinutes())} UTC`;

/** Whether a quiet window holds a schedule: one on everything does, one on a folder does where it is the schedule's. */
const holdsSchedule = (q, folder) => q.affects === "all" || (q.affects === "local" && typeof folder === "string" && (folder === q.scope || folder.startsWith(`${q.scope.replace(/[\\/]+$/, "")}/`)));

/** A schedule's lane short words: "rule 1, daily at 03:00". */
function laneSub(row, rule) {
  const t = rule?.trigger;
  const fields = typeof t?.pattern === "string" ? t.pattern.trim().split(/\s+/) : [];
  const [mm, hh, dom, mon, dow] = fields.length === 6 ? fields.slice(1) : fields;
  const at = /^\d{1,2}$/.test(mm ?? "") && /^\d{1,2}$/.test(hh ?? "") ? `${pad(hh)}:${pad(mm)}` : null;
  const how = at === null || dom !== "*" || mon !== "*" ? t?.pattern ?? "its pattern" : dow === "*" ? `daily at ${at}` : /^[0-7]$/.test(dow) ? `${WEEKDAYS[Number(dow)]}s at ${at}` : `at ${at}, ${t.pattern}`;
  return `rule ${row.index + 1}, ${how}${row.zone && zoneWords(row.zone) !== "UTC" ? `, ${row.zone}` : ""}`;
}

/**
 * A lane's label, its name and then its short words, as the WorkAutomations card draws it: HTML in a foreignObject as wide as
 * the lanes (`.aw-lab`), so the browser cuts it with an ellipsis exactly where the panel ends, the short words first and then
 * the name, in whatever font it draws in. Its title, and the svg's own label, always say it whole. Rejected: SVG text cut by a
 * count of characters (#1359's list until its last part), which had to be counted for a phone's room in Linux's wider fonts and
 * so cut a label at 1440 that had room, and could not tell how wide a name's letters are.
 */
function laneLabel(l, y) {
  return html`<foreignObject x="0" y="${y}" width="100%" height="16"><div class="aw-lab" title="${`${l.name}, ${l.sub}`}"><b>${l.name}</b><span>${l.sub}</span></div></foreignObject>`;
}

/**
 * Why the schedules could not be read, in the words of the cause (issue #1073): a Valkey that said nothing, one that answered with
 * an error (its code and what that means), a read the page's deadline cut, or the console's own fault.
 */
export function schedulesUnreadText(view) {
  const cause = unreadCauseOf(view?.data);
  const after = unreadAfter(cause);
  return `${cause.kind === "silent" ? AUTOMATIONS_WORDS.schedulesSilent : unreadLead(cause)}: ${AUTOMATIONS_WORDS.schedulesUnread}${after === null ? "" : ` ${after}`} ${AUTOMATIONS_WORDS.schedulesFile}`;
}

/** `p-wau-week`: the next 7 days, a lane a schedule and a lane a pause window, as the card draws them. */
export function automationsWeek(view) {
  const m = automationsOf(view);
  const w = m?.list?.week ?? null;
  if (m === null || w === null) return card({ title: AUTOMATIONS_WORDS.weekTitle, sub: "UTC", body: html`<p class="wf-say">${snapshotMissingText(view)}</p>` });
  const refused = new Set(m.never.filter((n) => n.reason === "job-cap-over-window").flatMap((n) => neverSubjects(n).map((row) => row - 1)));
  const schedules = w.lanes.map((l) => {
    const rule = (m.list.rows ?? []).find((r) => r.index === l.index) ?? null;
    const row = m.rows.find((r) => r.key === `rule:${l.index}`);
    return { kind: "schedule", name: row?.name ?? l.name ?? l.id, sub: laneSub(l, rule), lane: l, folder: rule?.trigger?.folder ?? null, refused: refused.has(l.index), off: rule?.trigger?.off === true };
  });
  const quiet = w.quiet.map((q) => ({ kind: "quiet", name: `Quiet: ${q.scope === "*" ? "everything" : q.affects === "forge" ? q.scope.replace(/^[a-z]+:/, "") : shownPath(q.scope)}`, sub: q.affects === "forge" ? "forge tasks only" : q.affects === "local" ? "schedules in its folder" : "schedules too", q }));
  const lanes = [...schedules, ...quiet];
  const notes = [
    ...(m.list.schedulersUnread ? [tile(null, AUTOMATIONS_WORDS.schedulesUnreadTitle, schedulesUnreadText(view))] : []),
    // Issue #986: a schedule list read in part, so an earlier start, and a schedule the list lacks, may be registered.
    ...(m.list.schedulesReadInPart ? [tile(null, AUTOMATIONS_WORDS.schedulesPartTitle, SCHEDULES_PART_TEXT)] : []),
    ...(w.quietUnknown ? [tile(null, AUTOMATIONS_WORDS.quietUnreadTitle, AUTOMATIONS_WORDS.quietUnread)] : []),
  ];
  const help = { what: AUTOMATIONS_WORDS.weekTitle, body: AUTOMATIONS_WORDS.weekHelp, docs: "docs/pause-windows.md#how-it-works" };
  if (lanes.length === 0) return card({ title: AUTOMATIONS_WORDS.weekTitle, help, sub: "UTC", body: html`${notes}${notes.length === 0 ? html`<p class="wf-say">${AUTOMATIONS_WORDS.weekNone}</p>` : null}` });
  const height = lanes.length * LANE + 18;
  const days = Array.from({ length: 7 }, (_, d) => w.start + d * DAY);
  const marks = [];
  const label = [];
  lanes.forEach((l, i) => {
    const y = i * LANE;
    if (l.kind === "quiet") {
      for (const iv of l.q.intervals ?? []) marks.push(html`<rect class="aw-quiet" x="${pct(iv.start, w)}%" y="${y + 23}" width="${(Number(pct(iv.end, w)) - Number(pct(iv.start, w))).toFixed(3)}%" height="12" rx="6"><title>${l.name}: ${utcClock(iv.start)} to ${utcClock(iv.end)}</title></rect>`);
      label.push(`${l.name}, ${l.sub}: ${plural((l.q.intervals ?? []).length, "quiet span")} this week`);
      return;
    }
    let ran = 0;
    let coming = 0;
    for (const o of l.lane.occurrences ?? []) {
      if (o.kind === "ran") {
        ran += 1;
        marks.push(html`<circle class="aw-ran" cx="${pct(o.at, w)}%" cy="${y + 29}" r="5"><title>${utcClock(o.at)}: ran${o.jobId ? `, ${o.jobId}` : ""}</title></circle>`);
        continue;
      }
      if (o.at < view.now) continue;
      // A window that holds it moves it to where the window ends, and a window that begins there on to where that one ends. One
      // held past the week is not drawn: no start of it is in view.
      const spans = quiet.map((q) => q.q).filter((q) => holdsSchedule(q, l.folder)).flatMap((q) => q.intervals ?? []);
      let at = o.at;
      let held = null;
      for (let hop = 0; hop < 64; hop += 1) {
        const iv = spans.find((x) => x.start <= at && at < x.end);
        if (iv === undefined) break;
        held = iv;
        at = iv.end;
      }
      if (at >= w.end) continue;
      coming += 1;
      const words = `${utcClock(at)}${held === null ? "" : `, held from ${utcClock(o.at).slice(4, 9)}`}: ${l.refused ? "will be refused" : "will start"}`;
      marks.push(l.refused ? html`<svg class="aw-no" x="${pct(at, w)}%" y="${y + 29}"><title>${words}</title><path d="M-4 -4 L4 4 M4 -4 L-4 4"/></svg>` : html`<circle class="aw-next" cx="${pct(at, w)}%" cy="${y + 29}" r="5"><title>${words}</title></circle>`);
    }
    label.push(`${l.name}, ${l.sub}: ${l.off ? "switched off" : `${ran} ran today, ${coming} ${l.refused ? "will be refused" : "to come"}`}`);
  });
  const svg = html`<svg class="aw-svg" height="${height}" role="img" aria-label="${`The next 7 days in UTC. ${label.join(". ")}.`}">${lanes.map((l, i) => html`<rect class="aw-bed" x="0" y="${i * LANE + 20}" width="100%" height="18" rx="9"/>`)}${lanes.map((l, i) => laneLabel(l, i * LANE + 2))}${days.slice(1).flatMap((d) => lanes.map((l, i) => html`<line class="aw-day" x1="${pct(d, w)}%" x2="${pct(d, w)}%" y1="${i * LANE + 20}" y2="${i * LANE + 38}"/>`))}${marks}${Number.isFinite(view.now) && view.now >= w.start && view.now < w.end ? lanes.map((l, i) => html`<line class="aw-now" x1="${pct(view.now, w)}%" x2="${pct(view.now, w)}%" y1="${i * LANE + 18}" y2="${i * LANE + 40}"/>`) : null}${days.map((d, i) => html`<text class="aw-ax" x="${pct(d + DAY / 2, w)}%" y="${lanes.length * LANE + 14}" text-anchor="middle">${i === 0 ? "Today" : WEEK_DAYS[new Date(d).getUTCDay()]}</text>`)}</svg>`;
  const key = html`<p class="aw-key"><span><i class="aw-k aw-k--ran"></i>ran</span><span><i class="aw-k aw-k--next"></i>will start</span><span><svg class="aw-k aw-k--no" width="10" height="10" viewBox="-5 -5 10 10" aria-hidden="true"><path d="M-4 -4 L4 4 M4 -4 L-4 4"/></svg>refused</span><span><i class="aw-k aw-k--quiet"></i>quiet</span></p>`;
  const cut = [...(w.lanesCut > 0 ? [`${plural(w.lanesCut, "more schedule")} not drawn`] : []), ...(w.quietCut > 0 ? [`${plural(w.quietCut, "more pause window")} not drawn`] : [])];
  // What a lane cannot draw, in the list's own words (its zone not published or not read, a pattern too dense to draw whole).
  const problems = schedules.filter((l) => typeof l.lane.problem === "string" && !l.off).map((l) => html`<p class="wf-sys__l">${ui.icon("info", { size: "sm" })} ${l.name}: ${l.lane.problem}</p>`);
  return card({ title: AUTOMATIONS_WORDS.weekTitle, help, sub: "UTC", body: html`${notes}${svg}${key}${problems}${cut.length === 0 ? null : html`<p class="wf-sys__l">${cut.join("; ")}.</p>`}` });
}
