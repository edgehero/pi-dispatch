/**
 * The rows of Automations (issues #1359 and #1710): `/automation`, everything that makes pi start on its own, each as one sentence, by
 * what starts it (on the forge, on a schedule, always on, watching, learning), with how many need a person. The page that draws them is
 * `automations-calm.mjs`; an automation's own page, the map and what pi suggests take their sentences from here.
 *
 * Read from what the pages it links already read: the Triggers list's rows (`triggerListOf`: chips, last runs, runs in 30 days, this
 * week's spend, each schedule's next start, machines and stalls, the week's lanes and quiet windows), the snapshot's watch rules, merge
 * grants, projects (their councils and roadmap drive), always-on automations and Needs you (#1462: the same items Home lists, each
 * counted on the automation whose run asked), the drive switches (`data.driveStates`), what never takes effect (`data.never`), the
 * dispatchers and the starters. Nothing here counts a second way.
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
import { SCHEDULERS_UNREAD_NO_RULES_TEXT, SCHEDULERS_UNREAD_TEXT, SCHEDULES_PART_TEXT, TRIGGERS_FILE_ABSENT_TEXT } from "../../trigger-list.mjs";
import { canAct, changesOffered, plural, shownPath, unreadAfter, unreadCauseOf, unreadLead } from "./common.mjs";
import { needsItemsOf, needsOf, pageMarks, projectsByJob } from "./overview.mjs";
import { startedWords } from "./dispatcher-starts.mjs";
import { quietHolds, quietUntil } from "./hours.mjs";
import { listedResidentsOf, RESIDENT_STATE_WORDS, residentAction } from "./residents.mjs";

/** The list's filters, in the card's order. */
export const AUTOMATION_FILTERS = Object.freeze([
  Object.freeze(["all", "All"]),
  Object.freeze(["needs", "Needs you"]),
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
  newOne: "New automation",
  viewerReads: "Changing an automation is an operator's. What an always-on automation is for, and where the triggers file is, are held back.",
  emptyTitle: "Nothing starts on its own",
  empty: "No rule, no always-on automation and no dispatcher yet.",
  askLead: "Draft this automation: ",
  fillForm: "Fill in the form",
  setUpAssistant: "Set up the Assistant",
  fileLead: "The rules on the forge, on a schedule and watching are not shown, and the counts say at least.",
  fileTail: "Each service goes on with its last good copy.",
  residentsUnreadTitle: "The always-on automations could not be read",
  residentsUnread: "Not known: the list may lack some of them, and their count says not known, never 0.",
  dispatchersUnreadTitle: "The learning automations could not be read",
  dispatchersUnread: "Not known: the dispatchers' list did not answer, so the list may lack some of them.",
  // After the cause's lead (`unreadLead`): "Valkey did not answer" where it said nothing, else what it answered, or that the page ran late.
  schedulesSilent: "Valkey did not answer",
  schedulesUnread: "the next starts, the machines that serve them and what slipped are not known.",
  schedulesFile: "The rules are the file's.",
  differTitle: "Machines differ",
  differ: "triggers file is another copy, so no change to a schedule is taken up until they are the same. Its own page names the line that differs.",
  // What a proof could not judge, by its reason (`neverTakesEffect`'s `untold`), in the event check's words.
  neverUntold: Object.freeze({ "earlier-rule": "The triggers file could not be read, so no rule is judged.", "no-open-hour": "The pause windows could not be read.", "job-cap-over-window": "The limits a job cap is held against could not be read." }),
  offNext: "nothing: it is off",
  spentNext: "never: it was for one time",
  forgeNext: "when it happens",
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

const pad = (n) => String(n).padStart(2, "0");
const usd = (micros) => `$${formatMicros(micros)}`;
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
export function startsHtml(t, zone, { when = "When " } = {}) {
  if (t.type === "cron") {
    // An agent token's copy keeps no pattern: a schedule, and no "unknown" where its time is held back.
    if (typeof t.pattern !== "string") return "On a schedule";
    const said = cronWords(t.pattern, zone);
    // Issue #1626: its health target, while which is met it ends free.
    const only = typeof t.onlyWhenOff === "string" ? html`, only while <b>${t.onlyWhenOff}</b> is off` : null;
    return said === null ? html`On the schedule ${code(t.pattern ?? "unknown")}${only}` : html`<b>${said}</b>${only}`;
  }
  // Issue #1359 row 6: a watch rule starts on a finding its source delivers; it fell to a pull request's words before.
  if (t.type === "watch") return html`${when}<b>${t.id ?? "its rule"}</b> admits a finding from ${t.source ?? "its source"}`;
  // Issue #1581: at most two of its paths, since the page of the automation names them all.
  if (t.type === "after_merge") return html`After a merge into the default branch of ${t.repository ?? "its repository"} that changes ${pathsHtml(t.paths)}`;
  if (t.type === "comment") return html`${when}someone writes <b>${t.phrase ?? "its phrase"}</b> in a comment`;
  if (t.type === "label") return html`${when}an issue is ${labelsHtml(t) ?? "labelled"}`;
  const item = t.forge === "gitlab" ? "merge request" : "pull request";
  if (t.type === "issue") return html`${when}${t.number ? html`issue <b>#${t.number}</b>` : "an issue"} closes${t.once ? ", once" : null}`;
  const acts = [...new Set((Array.isArray(t.action) ? t.action : []).map((a) => ACTION_WORDS[a] ?? a))];
  const verdicts = Array.isArray(t.reviewState) && t.reviewState.length > 0 ? html`, its verdict ${either(t.reviewState.map(code))}` : null;
  // A pull request rule's labels narrow only its label deliveries (the receiver's filters), so they are said of those alone.
  const labels = labelsHtml(t) === null ? null : html` (a label delivery only where it is ${labelsHtml(t)})`;
  return html`${when}${t.number ? html`${item} <b>#${t.number}</b>` : `a ${item}`} ${acts.length > 0 ? either(acts) : "changes"}${verdicts}${labels}${t.once ? ", once" : null}`;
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
    items = need.questionsKnown ? needsItemsOf(need, operatorOf(view) ? view : { ...view, role: "viewer" }, projectsByJob(s)) : [];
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
 * is held back). Never "in the triggers file", which would send a person to a file (#1293's rule).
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
export const switchHidden = (view, index) => {
  const digest = view?.data?.triggerDigests?.[index];
  return typeof digest === "string" ? [["index", index, "int"], ["pageDigest", digest]] : null;
};

/**
 * The rules a note of Never takes effect is about (`neverForRole`'s `rows`, numbered from 1): every rule of a scope no hour is open
 * in, since that scope holds them all; of any other, its first alone, since the rows after it are the rules that cause it (an
 * earlier rule that takes its events), which do take effect.
 */
export const neverSubjects = (note) => (!Array.isArray(note?.rows) ? [] : note.reason === "no-open-hour" ? note.rows : note.rows.slice(0, 1));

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
      needs: items.length, items, mark, off, spent, t,
      // Issue #1710: its last runs for the dots, whether more may lie past what was read, and why its schedule is late.
      zone: r.nextFire?.zone ?? null, recent: r.stats?.unread === true && (r.recent ?? []).length === 0 ? null : r.recent ?? null, cut: r.stats?.incomplete === true,
      slipped: !off && !spent && neverNote === null && slipped ? nextHtml(r) : null, nextHtml: nextHtml(r),
      // What its opened line counts: its week and its 30 days, a floor or not known where the history was read in part or not at all.
      week: `${runsText(week, r.stats, "start")}${paid === null ? "" : `, ${paid}`}`, month: runsText(r.stats?.runs30d, r.stats),
      where: whereText(r), who: t.type === "cron" ? null : triggerWhoMayFire(t), rule: ruleWord(view, r.index),
      canStart: !off && !spent && neverNote === null,
      sentence: ruleSentence(t, r.nextFire?.zone ?? null),
      last: Number.isFinite(at) ? at : r.stats?.unread ? "not known" : "never",
      state: spent ? { word: "Spent", icon: "done", tone: "idle" } : { switch: true, on: !off },
      adds: (Array.isArray(r.chips) ? r.chips : []).filter((c) => c.kind !== "off").map((c) => ({ icon: (ADDS[c.kind] ?? ADDS.option)[0], word: (ADDS[c.kind] ?? ADDS.option)[1], text: c.kind === "spent" && t.disarmed?.jobId ? `by ${t.disarmed.jobId}` : c.text })),
      note: [...(r.unknown ?? []).filter((p) => p !== "History unavailable"), ...(goodToKnow(t) === null ? [] : [goodToKnow(t)])],
      acts: (v) => {
        const open = ui.btn({ href: hrefOf("trigger", { index: r.index }), kind: ["sm"], label: "Open" });
        if (!changesOffered(v)) return open;
        const hidden = switchHidden(v, r.index);
        if (spent) return html`${hidden === null ? ui.btn({ href: hrefOf("trigger", { index: r.index }), kind: ["sm"], icon: "rerun", label: "Arm again" }) : ui.actForm({ action: "trigger-arm", hidden, label: "Arm again", icon: "rerun" })}${ui.btn({ href: hrefOf("trigger", { index: r.index }), kind: ["sm", "ghost"], label: "Open" })}`;
        return html`${open}${ui.btn({ href: `${hrefOf("trigger-edit", { index: r.index })}#p-waec-top`, kind: ["sm", "ghost"], icon: "edit", label: "Edit" })}${off || neverNote !== null ? null : ui.btn({ href: `${hrefOf("trigger-history", { index: r.index })}#${t.type === "cron" ? "wahc-schedule" : "p-wahc-line"}`, kind: ["sm", "ghost"], icon: "play", label: "Start now" })}`;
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
    project: null, needs: 0, items: [], mark: null, t, off: t.off === true, spent: false, canStart: t.off !== true,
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
      needs: items.length, items, r, mark: items.length > 0 ? markOfItem(items[0]) : null,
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
      acts: (v) => html`${ui.btn({ href: hrefOf("resident", { name: r.name }), kind: ["sm"], label: "Open its page" })}${canAct(v) && r.messages?.people === true && r.state !== "unknown" ? ui.btn({ href: hrefOf("resident-messages", { name: r.name }), kind: ["sm"], label: "Message it" }) : null}${residentAction(r, v) ?? null}`,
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
      project: null, needs: items.length, items, mark: items.length > 0 ? markOfItem(items[0]) : null, off: false, spent: false, canStart: workflow && !row.paused && !row.unavailable,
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
        needs: items.length, items, mark: items.length > 0 ? markOfItem(items[0]) : null, off: false, spent: false, canStart: real?.on === true && !stopped,
        sentence: html`When a <b>Now</b> slot on ${p.id}'s roadmap frees, pi ${real?.on === true ? "starts" : "would start"} the next item.`,
        last: "not known", state, props: [["Mode", "drive"]], adds: [], note: [],
        acts: () => ui.btn({ href: hrefOf("project-roadmap", { id: p.id }), kind: ["sm"], label: "Open the roadmap" }),
      });
    }
    if (p.council && p.council.mode !== "off") {
      const n = Array.isArray(p.council.members) ? p.council.members.length : 0;
      rows.push({
        key: `council:${p.id}`, kind: "council", group: "learning", name: `${p.id} council`, href: hrefOf("council", { id: p.id }), project: p.id,
        needs: 0, items: [], mark: null, off: false, spent: false, canStart: false,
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
      needs: 0, items: [], mark: null, off: false, spent: false, canStart: false,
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
  const model = { rows, unread, waiting, never, list, file, fileRead, fleetChat: rs?.fleetChat ?? null, problems: listProblems(list) };
  MODEL.set(view, model);
  return model;
}

/** Which of the card's kinds a row is: its group, every forge's as one. */
export const kindOf = (row) => (row.group.startsWith("forge:") ? "forge" : row.group);

/** The rows a filter and a project choose. */
export function rowsChosen(m, view) {
  const kind = view?.query?.kind ?? "all";
  const project = view?.query?.project ?? null;
  return m.rows.filter((r) => (project === null || r.project === project) && (kind === "all" || (kind === "needs" ? r.needs > 0 : kindOf(r) === kind)));
}

// ---- what the page draws beside its rows ---------------------------------------------------------------------------------

/** The head's end: New automation, an operator's on a console that takes changes. */
export function automationsTitleEnd(view) {
  return changesOffered(view) ? ui.btn({ href: hrefOf("trigger-add"), icon: "plus", label: AUTOMATIONS_WORDS.newOne }) : null;
}

/** How the list reader begins the clause of a count that is a floor (`triggerListOf`). */
const FLOOR_LEAD = "Counts and spend are lower bounds: ";

/**
 * What the Triggers list's reader says of its own read (`triggerListOf`'s `problems`) that no part of this page says already: a
 * row the file holds that cannot be drawn, records of a newer release left out, more windows than are drawn. Not its caveat
 * that a renumbered rule can take an older rule's runs (a rule's number is its row, everywhere), nor what the tiles, the line
 * under the filters and the week say: the file's trouble, Valkey unread, schedules read in part, a count that is a floor.
 */
function listProblems(list) {
  const said = new Set([SCHEDULERS_UNREAD_TEXT, SCHEDULERS_UNREAD_NO_RULES_TEXT, SCHEDULES_PART_TEXT, TRIGGERS_FILE_ABSENT_TEXT, "Quiet windows could not be read; bands are unknown.", "Run history could not be read; counts and spend are unknown.", "Only the first quiet windows are projected.", "Only the first schedule lanes are projected."]);
  return (Array.isArray(list?.problems) ? list.problems : []).slice(1).filter((p) => !said.has(p) && !p.startsWith("The triggers file ") && !p.startsWith(FLOOR_LEAD));
}
/** Why a count of the run history is a floor, in the list reader's own clause; null where it was read whole. */
export const floorCauseOf = (list) => (Array.isArray(list?.problems) ? list.problems : []).find((p) => p.startsWith(FLOOR_LEAD))?.slice(FLOOR_LEAD.length).replace(/\.$/, "") ?? null;

/**
 * Why the schedules could not be read, in the words of the cause (issue #1073): a Valkey that said nothing, one that answered with
 * an error (its code and what that means), a read the page's deadline cut, or the console's own fault.
 */
export function schedulesUnreadText(view) {
  const cause = unreadCauseOf(view?.data);
  const after = unreadAfter(cause);
  return `${cause.kind === "silent" ? AUTOMATIONS_WORDS.schedulesSilent : unreadLead(cause)}: ${AUTOMATIONS_WORDS.schedulesUnread}${after === null ? "" : ` ${after}`} ${AUTOMATIONS_WORDS.schedulesFile}`;
}

/** Until when quiet hours hold a rule now: hours over everything, over its repository, or over the folder its schedule works in; null where none do. */
export function heldUntil(view, row) {
  const all = view.data?.snapshot?.pauseWindows?.windows;
  return Array.isArray(all) ? quietUntil(all.filter((w) => quietHolds(w, row.t, row.recent ?? [])), view.now) : null;
}
