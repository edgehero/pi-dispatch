/**
 * What an automation's History tab says and does (issues #1359 and #1710), a part at a time: its runs, how it starts, its schedule with
 * Fire now, a one-shot and a command, what a change does to a job in line, what its jobs get on each machine, and Delete. The page that
 * holds them is `history-calm.mjs`, the WorkAutomationHistoryCalm card.
 *
 * NOTHING HERE DECIDES: every fact is a read the page's load made, and a read that did not answer is said as not known, never as
 * none. A viewer reads the runs, their outcomes and costs and every row of What its jobs get, with no reason code, no title and
 * no button; an agent token reads ids, outcomes, times and counts (`automationHistoryForAgent`), and no row of what its jobs get.
 */
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { scheduledOccurrences, scheduleOffInstalledText } from "../../trigger-list.mjs";
import { TRIGGER_GETS_WORDS, triggerGetsOf } from "../../trigger-gets-view.mjs";
import { MACHINES_WORDS, triggerMachinesOf } from "../../trigger-machines-view.mjs";
import { localEventFilterValue } from "../../run-filter.mjs";
import { listed, outcomeKey, recordReason } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { machinesFor, needWords, triggerSandboxHosts } from "../trigger-sandbox.mjs";
import { automationOf, automationRowMissing, automationTabHref, props, tile } from "./automation-page.mjs";
import { canAct, changesOffered, count, noChangeText, exactTimeHtml, hostsUnread, plural, schedulesShort, shownPath } from "./common.mjs";
import { fileRefused, fileTrouble } from "./config.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { SCHEDULE_UNREAD, SKEW_UNKNOWN_TEXT, STALL_CAP_UNREAD } from "./trigger.mjs";
import { ELSEWHERE_WORDS, askLines, elsewhereAskOf } from "./elsewhere-parts.mjs";

/** The parts' own words, for the docs and the tests. */
export const HISTORY_WORDS = Object.freeze({
  notKnown: "Not known",
  runsNone: "It never ran: no run of it is in the available history.",
  runsUnread: "The run history could not be read just now, so its runs and the day are not known, never none. The jobs in line come from the queue and stay.",
  lineNone: "Nothing of it waits in line.",
  lineFloor: "None of it was found in line, and a job may be missing.",
  lineUnread: "What waits in line is not known: the queue could not be read.",
  // A file the snapshot could not use gives this page its row from the file itself, and no run or job can be matched to it.
  unmatched: "This page could not match runs to this row, so it says nothing of them.",
  lineUnmatched: "Which jobs in line are its own cannot be checked here.",
  beforeUnmatched: "Jobs that would be refused cannot be checked here.",
  fireTitle: "Fire now",
  fireAfter: "Run after, if not now",
  fireAfterHint: "Held until then; the automation is read again at that moment. Empty fires now.",
  firePreview: "Preview Fire now",
  fireUnreachable: "Fire now could not be checked: the deployment's queue did not answer. Reload the page to check again.",
  fireUnchecked: "Fire now cannot be checked here.",
  fireOff: "It is switched off, so Fire now refuses it. Switch it on in the head first.",
  getsHelp: Object.freeze({ what: "What its jobs get", body: MACHINES_WORDS.help, docs: "docs/console.md#what-a-triggers-jobs-get" }),
  deleteLabel: "Delete",
  askAgain: "Ask each machine again",
  changeIt: "Change it",
  backTile: "Bringing one back",
  backText: "Its lines, pasted on New automation as JSON, make it again, with a new record and its row at the end.",
  backLink: "Paste lines on New automation",
  fireSays: Object.freeze([
    "It runs once, exactly as its own hour would, and the next hour still fires.",
    "It counts toward this hour's starts, and reserves its limit before it runs.",
  ]),
  beforeSays: Object.freeze([
    "A job in line keeps what it was queued with, and runs without your change. A new job size is the exception: it takes that as it starts.",
    "Where the automation gained something the job lacks, the worker refuses the job before it spends. Run again starts it as the automation is now.",
  ]),
});

/** The three words a job in line is refused with after a change , each with what it means. */
export const BEFORE_WORDS = Object.freeze([
  Object.freeze(["trigger-skew", "it was queued without something you add, such as a server, a limit or a list of models"]),
  Object.freeze(["wait-skew", "what it waits for changed"]),
  Object.freeze(["model-selection-policy-changed", "its model pool changed"]),
]);

const operatorOf = (view) => view?.role === "operator";
const agentOf = (view) => view?.role === "agent";
export const DAY_MS = 86_400_000;
const detail = (view) => view?.data?.triggerDetail ?? null;
const span = (text) => html`<span class="code">${text}</span>`;
// A run's id in the runs table: a schedule's (`repeat:tidy-site:1759896000000`) may break after each colon, never inside a
// part, so a long one keeps the table in its card and a short one (`gh-7b21`) stays whole.
const runIdHtml = (id) => html`${String(id).split(/(?<=:)/).map((part, i) => html`${i > 0 ? html`<wbr>` : ""}${span(part)}`)}`;
const say = (text) => html`<p class="wf-say"><span>${text}</span></p>`;
const sys = (text) => html`<p class="wf-sys__l">${text}</p>`;
export const startedAt = (r) => { const t = Date.parse(r?.startedAt ?? r?.endedAt ?? ""); return Number.isFinite(t) ? t : null; };
export const mayPress = (view) => changesOffered(view) && Number.isSafeInteger(view?.query?.index) && typeof view?.data?.triggerGets?.pageDigest === "string";
const nextLine = (icon, b, small) => html`<li>${typeof icon === "string" ? ui.icon(icon, { size: "sm" }) : icon}<span><b>${b}</b>${small === null ? null : html`<small>${small}</small>`}</span></li>`;

/** What the console's read of the triggers file says, where something is wrong with it or with the reads beside it: null where all is well. */
export function fileTroubleOf(view) {
  if (!view?.data?.snapshot && Boolean(view?.data?.triggerGets)) return TRIGGER_GETS_WORDS.othersUnread;
  const s = view?.data?.snapshot ?? null;
  return fileTrouble(s?.triggers, "triggers file", s) ?? fileRefused(s?.triggers, "triggers file", s);
}

/** Whether this tab draws its row's parts at all: a row past the file's end draws the one card every tab draws, and nothing else. */
export const drawn = (view) => automationOf(view) !== null && !automationRowMissing(view);

// ---- the day and its runs ------------------------------------------------------------------------------------------------------

/**
 * The runs this tab lists, newest first by when they started: those that started in the last 24 hours, else its last five, with
 * whether they are the day's. An agent token's copy keeps no run record, so its runs are the ones the load judged for it.
 */
export function listedRuns(view) {
  const now = Number.isFinite(view?.now) ? view.now : Date.now();
  if (agentOf(view)) {
    const runs = Array.isArray(view?.data?.automationHistory) ? view.data.automationHistory : [];
    const day = runs.filter((r) => startedAt(r) !== null && startedAt(r) >= now - DAY_MS && startedAt(r) <= now);
    return { day: true, runs: day, all: runs.length };
  }
  const d = detail(view);
  const history = Array.isArray(d?.history) ? d.history : [];
  const sorted = [...history].sort((a, b) => (startedAt(b) ?? -Infinity) - (startedAt(a) ?? -Infinity));
  const day = sorted.filter((r) => startedAt(r) !== null && startedAt(r) >= now - DAY_MS && startedAt(r) <= now);
  return day.length > 0 ? { day: true, runs: day, all: history.length } : { day: false, runs: sorted.slice(0, 5), all: history.length };
}

/** Whether the page could match runs and jobs to its row: with a file the snapshot could not use, it has the row and nothing tied to it. */
export const matched = (view) => agentOf(view) || detail(view) !== null || !view?.data?.snapshot;

/**
 * Whether the history was read: no snapshot, or a fleet mirror that did not answer with no run of it found here, is a history not
 * read, never no runs (the card's "The run history is unread"). A mirror that did not answer beside runs this host read is a floor.
 */
export const historyRead = (view) => (agentOf(view) ? Array.isArray(view?.data?.automationHistory) : Array.isArray(detail(view)?.history) && !(detail(view)?.historyUnread === true && detail(view).history.length === 0));

/** The key of a run's outcome (`OUTCOME_KEYS`), from its record, or from what an agent's copy keeps. */
export const keyOf = (r) => (typeof r?.key === "string" ? r.key : outcomeKey(r?.outcome, recordReason(r)));

/** Its runs on the Runs page, by the filter that page takes for this automation (its schedule's id, its command's event, its row). */
export function runsHref(view, t) {
  if (t.runKind === "local") { const value = localEventFilterValue(t); return value === null ? null : hrefOf("runs", { trigger: String(value) }); }
  return hrefOf("runs", { trigger: String(["cron", "after_merge"].includes(t.type) ? t.id : view.query.index) });
}

// ---- how it starts -------------------------------------------------------------------------------------------------------------

/** What starts it, in a sentence, where it is no schedule: the card's "It starts when its label is added." in each kind's words. */
export function startWords(view, t) {
  const agent = agentOf(view);
  const labels = Array.isArray(t.any) ? t.any : Array.isArray(t.labels) ? t.labels : [];
  if (t.type === "label") return agent || labels.length === 0 ? "It starts when its label is added to an issue." : `It starts when its label is added. Add ${listed(labels)} on the issue${operatorOf(view) ? ", or make a task with this automation" : ""}.`;
  if (t.type === "comment") return agent || typeof t.phrase !== "string" ? "It starts when its phrase is written in a comment." : `It starts when someone with write access writes ${t.phrase} in a comment on an issue or a pull request.`;
  if (t.type === "pull_request") return "It starts when a pull request does what it matches, on its forge.";
  if (t.type === "issue") return t.once ? "It starts once, when its issue is closed by someone with write access." : "It starts when an issue it matches is closed.";
  if (t.type === "after_merge") return t.main?.proof === "checks" ? "It starts no run: it reads the repository's own checks on main after a merge that changes a file it names." : "It starts after a merge into the default branch that changes a file it names, whoever merged it. Test main now, on its Overview, asks for one test more.";
  if (t.type === "watch") return "It starts when a finding meets its rule, on Watch.";
  return "It starts on its event.";
}

export const START_TITLES = Object.freeze({ label: "Start it on an issue", comment: "Start it with a comment", pull_request: "Start it on a pull request", issue: "Start it on an issue", watch: "Start it from a finding" });

/** The projects with a roadmap whose repositories are on the automation's forge: each open issue there has Start it (issue #1724). */
const roadmapsFor = (view, t) => (Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : []).filter((p) => p?.roadmap && p.roadmap.mode !== "off" && (Array.isArray(p.members) ? p.members : []).some((m) => memberRepo(m)?.kind === (t.forge ?? t.runKind)));

/** How it starts where it is no schedule: `{ title, body }`, with an issue to pick and New task for a label automation. */
export function startPart(view) {
  const t = automationOf(view);
  if (!drawn(view) || t.type === "cron") return null;
  const off = t.off === true ? " It is switched off, so nothing starts it now." : "";
  const plans = t.type === "label" ? roadmapsFor(view, t) : [];
  const pick = plans.length === 0 ? null : ui.btn({ kind: ["sm"], icon: "issue", label: plans.length === 1 ? "Pick an issue" : "Pick a project", href: plans.length === 1 ? hrefOf("project-roadmap", { id: plans[0].id }) : hrefOf("projects") });
  const task = t.type === "label" && canAct(view) && changesOffered(view) && t.off !== true ? html`<div class="tk__acts">${pick}${ui.btn({ kind: ["sm"], icon: "plus", label: "New task", href: hrefOf("task-new", { automation: String(view.query.index + 1) }) })}</div>` : null;
  return { title: START_TITLES[t.type] ?? "How it starts", body: html`${say(`${startWords(view, t)}${off}`)}${task}` };
}

// ---- a schedule ----------------------------------------------------------------------------------------------------------------

/** Whether this schedule's absence from a list read in part leaves it not known (issue #986). */
const schedulePartUnread = (view, d) => d?.cron?.next == null && schedulesShort(view?.data?.snapshot);

/** A schedule's health: On time, Overdue, Not known or Never again as `word`, its badge and why, and whether it is `wrong`: a person should look. */
export function healthOf(view, t, d) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return { word: "not known", wrong: true, mark: null, text: SCHEDULE_UNREAD };
  if (schedulePartUnread(view, d)) return { word: "not known", wrong: true, mark: ui.badge("attention", HISTORY_WORDS.notKnown), text: "not every queue's schedules could be read, so this one may be registered" };
  if (d?.cron?.next == null) {
    if (t.off === true) return { word: "switched off", wrong: false, mark: ui.badge("idle", "Not installed"), text: "it is switched off" };
    // Never again only where the machines were read and none serves its folder (`scheduleZones`); else it is not published.
    const whole = Array.isArray(s.schedulers) && s.schedulersUnread !== true && Array.isArray(s.hostBudgets) && s.hostBudgets.length > 0;
    const serves = Array.isArray(view?.data?.scheduleZone?.hosts) ? view.data.scheduleZone.hosts : null;
    return whole && serves !== null && serves.length === 0 ? { word: "never again", wrong: true, mark: ui.badge("refused", "Never again"), text: "its folder is on no machine that is up, so it does not fire", what: true } : { word: "not known", wrong: true, mark: null, text: "not known (schedule not published)" };
  }
  if (Number.isFinite(d.cron.overdueMs) && d.cron.overdueMs > 0) return { word: "overdue", wrong: true, mark: ui.badge("attention", "Overdue"), text: html`due ${exactTimeHtml(d.cron.next)} and not started; after ${count(d.cron.stallLimit ?? 3)} stalls in a row it stops until a person looks` };
  return { word: "on time", wrong: false, mark: ui.badge("ok", "On time"), text: null };
}

/** A schedule's pattern, where it runs, its next fires, its health and its stalls. */
export function schedulePart(view) {
  const t = automationOf(view);
  if (!drawn(view) || t.type !== "cron") return null;
  const d = detail(view);
  const zone = view?.data?.scheduleZone ?? null;
  const pattern = typeof t.pattern === "string" ? html`${span(t.pattern)}${typeof zone?.zone === "string" ? ` in the machines' time, ${zone.zone}` : ""}` : agentOf(view) ? "not in an agent's read" : "not known";
  const hosts = Array.isArray(zone?.hosts) ? zone.hosts : [];
  const folder = typeof t.folder === "string" ? shownPath(t.folder) : null;
  const where = hosts.length > 0 ? `${listed(hosts)}, which ${hosts.length === 1 ? "has" : "have"} ${folder === null ? "it" : `the folder ${folder}`}` : typeof t.repository === "string" ? "the worker its run.worker names, or any" : "not known: no live machine says it has the folder";
  const health = healthOf(view, t, d);
  const next = d?.cron?.next ?? null;
  const then = next === null || typeof t.pattern !== "string" ? [] : scheduledOccurrences({ pattern: t.pattern, zone: zone?.zone ?? null, start: next + 1, end: next + 8 * DAY_MS, now: view.now ?? next, limit: 2 }).occurrences;
  const stalls = t.stalls ?? d?.cron?.stalls ?? null;
  // The stall cap is a deployment setting (`schedulerStallMax`): the snapshot's, else the file views', else not read.
  const held = view?.data?.snapshot ?? view?.data?.files ?? null;
  const cap = Number.isSafeInteger(d?.cron?.stallLimit) ? d.cron.stallLimit : held === null ? null : (Number.isSafeInteger(held.schedulerStallMax) ? held.schedulerStallMax : 2) + 1;
  // Switched off over a read of the schedules in part: whether its schedule is still installed is not known, never "not installed".
  const off = t.off === true ? html`<p class="wf-sys__l">${d?.cron?.next != null ? scheduleOffInstalledText(view?.data?.snapshot?.hostBudgets) : view?.data?.snapshot == null || schedulePartUnread(view, d) ? "Switched off, so Fire now refuses it. Whether its schedule is still installed is not known: not every queue's schedules could be read." : "Switched off, so its schedule is not installed and Fire now refuses it."}</p>` : null;
  return html`${props([
      ["Pattern", pattern],
      ["Runs on", where],
      ["Next", next !== null ? exactTimeHtml(next) : view?.data?.snapshot == null || schedulePartUnread(view, d) ? "not known" : "not installed"],
      ...(then.length > 0 ? [["Then", html`${then.map((o, i) => html`${i > 0 ? " " : ""}${exactTimeHtml(o.at)}`)}`]] : []),
      ["Health", html`${health.mark}${health.text === null ? null : html`${health.mark === null ? "" : " "}${health.text}`}${health.what ? html` <a class="link" href="${hrefOf("trigger", { index: view.query.index })}#p-wa1c-state">What to do</a>` : null}`],
      ["Stalls", Number.isSafeInteger(stalls) && Number.isSafeInteger(cap) ? `${stalls} of ${cap} in a row` : `not known of ${Number.isSafeInteger(cap) ? cap : STALL_CAP_UNREAD}`],
    ])}${off}`;
}

/** A schedule's Fire now, with Run after, for an operator on a console that takes changes. */
export function fireNowPart(view) {
  const t = automationOf(view);
  if (!drawn(view) || t.type !== "cron" || !changesOffered(view)) return null;
  const check = view?.data?.triggerFireCheck ?? null;
  if (check?.why === "elsewhere") return null;
  if (t.off === true) return sys(HISTORY_WORDS.fireOff);
  if (typeof check?.refusal === "string") return say(check.refusal);
  if (check?.plan === undefined || check?.plan === null) return sys(check?.unreachable ? HISTORY_WORDS.fireUnreachable : HISTORY_WORDS.fireUnchecked);
  const after = ui.field({ label: HISTORY_WORDS.fireAfter, id: "wah-after", control: ui.input({ id: "wah-after", name: "after", placeholder: "2026-12-10 or 2026-12-10T08:00Z", maxlength: 64, autocomplete: "off", spellcheck: false }), hint: HISTORY_WORDS.fireAfterHint });
  // The entry the page drew, as its other forms send it: a row reordered since is refused at the preview.
  const hidden = [["index", view.query.index, "int"], ...(typeof view?.data?.triggerGets?.pageDigest === "string" ? [["pageDigest", view.data.triggerGets.pageDigest]] : [])];
  return html`${ui.actForm({ action: "trigger-fire", hidden, fields: after, label: HISTORY_WORDS.firePreview, kind: ["sm", "primary"], icon: "bolt" })}${HISTORY_WORDS.fireSays.map(sys)}`;
}

/**
 * A schedule another machine serves (issue #1359 row 11). Fire now goes to that machine's worker as a request
 * (`trigger-fire-elsewhere`): its preview is this console's row of it with its reserve and that machine's own plan, its Confirm
 * paid, and below the button where the last request is (Sent, Taken, Done, Refused with that machine's reason, No answer). An
 * operator's on a console that takes changes; every other role reads that an operator fires it here.
 */
export function elsewherePart(view) {
  const t = automationOf(view);
  if (!drawn(view) || t.type !== "cron" || view?.data?.triggerFireCheck?.why !== "elsewhere") return null;
  const hosts = Array.isArray(view?.data?.scheduleZone?.hosts) ? view.data.scheduleZone.hosts.filter((h) => typeof h === "string" && h !== view?.data?.snapshot?.doctorSelf) : [];
  const name = hosts.length > 0 ? listed(hosts) : "another machine";
  const head = html`<h3 class="wf-h4">${`With its folder on ${name}`}</h3>`;
  if (hosts.length === 0) return html`${head}${say(ELSEWHERE_WORDS.fireNoHost)}`;
  if (!operatorOf(view)) return html`${head}${say(ELSEWHERE_WORDS.fireSay(name))}${sys(ELSEWHERE_WORDS.fireViewer)}`;
  if (t.off === true) return html`${head}${say(ELSEWHERE_WORDS.fireSay(name))}${sys(HISTORY_WORDS.fireOff)}`;
  const runs = Array.isArray(detail(view)?.history) ? detail(view).history : [];
  const active = Array.isArray(view?.data?.snapshot?.active) ? view.data.snapshot.active : [];
  const forms = hosts.map((host) => {
    const ask = elsewhereAskOf(view, "cron-fire", t.id, host);
    const job = typeof ask?.plan?.jobId === "string" ? ask.plan.jobId : null;
    const done = job !== null && (runs.some((r) => r?.jobId === job) || active.some((r) => r?.jobId === job));
    // The entry the page drew, as its other forms send it: a row reordered since is refused at the preview.
    const hidden = [["host", host], ["index", view.query.index, "int"], ...(typeof view?.data?.triggerGets?.pageDigest === "string" ? [["pageDigest", view.data.triggerGets.pageDigest]] : [])];
    const form = mayPress(view) ? ui.actForm({ action: "trigger-fire-elsewhere", hidden, label: hosts.length === 1 ? ELSEWHERE_WORDS.fireLabel : `${ELSEWHERE_WORDS.fireLabel} on ${host}`, kind: ["sm", "primary"], icon: "bolt" }) : null;
    return html`${form}${askLines(ask, { done })}`;
  });
  return html`${head}${say(ELSEWHERE_WORDS.fireSay(name))}${forms}`;
}

// ---- a one-shot and a command --------------------------------------------------------------------------------------------------

/** A one-shot, armed or spent with Arm again, and a command's current generation and the follow-up that waits. */
export function otherLines(view) {
  const t = automationOf(view);
  if (!drawn(view) || (t.once !== true && t.runKind !== "local")) return [];
  const rows = [];
  if (t.once === true) {
    const spent = t.disarmed !== undefined && t.disarmed !== null;
    const arm = spent && operatorOf(view) && mayPress(view) ? ui.actForm({ action: "trigger-arm", hidden: [["index", view.query.index, "int"], ["pageDigest", view.data.triggerGets.pageDigest]], label: "Arm again", kind: ["sm"] }) : null;
    const by = typeof t.disarmed?.jobId === "string" ? t.disarmed.jobId : null;
    rows.push({ mark: ui.icon(spent ? "minus" : "bolt", { size: "sm" }), title: spent ? `Spent${by === null ? "" : `: fired by ${by}`}` : "Armed", small: spent ? "it matches nothing until a person arms it again" : "it fires once, when its event comes", href: spent && by !== null ? hrefOf("run", { id: by }) : null, act: arm });
  }
  if (t.runKind === "local") {
    const ev = detail(view)?.localEvent;
    const state = ev?.unreadable || ev === undefined ? null : ev.status ?? false;
    const line = (title, small, href = null, act = null) => rows.push({ mark: ui.icon("terminal", { size: "sm" }), title, small, href, act });
    if (state === null) line("Its command", "its generations could not be read, so no idle state is inferred");
    else if (state === false || (!state.current && !state.next)) line("Its command", "no generation is pending or active");
    else {
      const c = state.current;
      if (c) line(`At work: ${c.jobId}`, `${agentOf(view) ? "" : `${c.blocked === "queue-job-missing" ? "its queue job is missing" : c.cancelled ? "cancelled" : c.phase}, `}${plural(c.count, "matching event")}`, hrefOf("run", { id: c.jobId }));
      const cancel = state.next && operatorOf(view) && changesOffered(view) ? ui.actForm({ action: "cancel-queued", hidden: [["jobId", state.next.jobId]], label: "Cancel", kind: ["sm", "ghost"] }) : null;
      if (state.next) line(`A follow-up: ${state.next.jobId}`, html`waits for ${plural(state.next.count, "event")}, due ${exactTimeHtml(state.next.dueAt)}`, hrefOf("run", { id: state.next.jobId }), cancel);
    }
  }
  return rows;
}

// ---- what its jobs get ---------------------------------------------------------------------------------------------------------

/** The table's inputs, from what the page read: the same as the Edit tab's form reads (`trigger-gets.mjs`). */
export function machinesOf(view) {
  const t = view?.data?.triggerGets?.trigger ?? automationOf(view);
  const snapshot = view?.data?.snapshot ?? {};
  const budgets = Array.isArray(snapshot.hostBudgets) ? snapshot.hostBudgets : [];
  const d = detail(view) ?? {};
  const hostLoads = view?.data?.hostLoads ?? (view?.data?.hostLoadsUnread === true ? { unreachable: true, hosts: [] } : null);
  const records = Array.isArray(d.history) ? d.history : [];
  const historyUnread = !Array.isArray(d.history) || d.historyUnread === true;
  const hosts = budgets.length > 0 ? triggerSandboxHosts(t, snapshot) : null;
  const fileRefused = (view?.data?.triggerGets?.fileRefused ?? snapshot.triggers?.doesNotLoad) === true;
  const fileVersion = Number.isSafeInteger(view?.data?.triggerGets?.fileVersion) ? view.data.triggerGets.fileVersion : 1;
  const defaults = view?.data?.triggerEditor?.defaults ?? {};
  const machines = triggerMachinesOf({ trigger: t, records, historyUnread, hostLoads, hosts, hostsUnread: hostsUnread(view?.data?.snapshot ?? null), budgets, defaults, defaultBackend: snapshot.defaultBackend ?? defaults.backend ?? null, fileRefused, fileVersion, retentionHours: d.sandbox?.retentionHours ?? 24, viewer: !operatorOf(view) });
  const gets = triggerGetsOf({ trigger: t, records, historyUnread, hostLoads, liveHosts: hosts === null ? null : hosts.filter((h) => h.blessed !== false && h.lacksLabels === undefined).map((h) => h.name), liveHostsUnread: hosts === null && hostsUnread(view?.data?.snapshot ?? null), defaults, fileRefused, fileVersion });
  return { t, machines, gets, place: machinesFor(t, snapshot) };
}

/**
 * Issue #1321: which live machines can run its jobs, where it names a venue or a label, above what each of them gives a job. A
 * machine that never said which venues it runs is said to be open, and then nothing is said to be impossible.
 */
export function placeLine(place) {
  if (place === null || place.serving.length + place.unsure.length + place.lacking.length === 0) return null;
  const asks = listed(place.needs.map(needWords));
  if (place.nobody) return html`${ui.badge("refused", "No live host can run this")} Its jobs ask for ${asks}, and ${place.lacking.length === 1 ? `${place.lacking[0]} does not have` : `none of ${listed(place.lacking)} has`} ${place.needs.length === 1 ? "it" : "them all"}. A job is refused before it spends anything.`;
  const lacking = place.lacking.length === 0 ? "" : `; ${listed(place.lacking.map((name) => `${name} (no ${listed(place.lacks[name].map((need) => need.slice(2)))})`))} cannot`;
  const unsure = place.unsure.length === 0 ? "" : `; whether ${listed(place.unsure)} can is not known, since ${place.unsure.length === 1 ? "its release does" : "their releases do"} not say which venues ${place.unsure.length === 1 ? "it runs" : "they run"}`;
  const lead = place.serving.length === 0 ? "No live machine is known to run its jobs" : `${listed(place.serving)} can run its jobs`;
  return html`${place.serving.length === 0 ? ui.badge("attention", "Not known") : ui.mark("ready")} ${lead}, which ask for ${asks}${lacking}${unsure}${place.inPart ? "; not every machine was read" : ""}.`;
}

/** One cell's words, its mark and the line under it. */
function cellHtml(cell, { badge = null } = {}) {
  const mark = cell.mark === "differs" ? html`${ui.badge("attention", MACHINES_WORDS.differs)} ` : cell.mark === "refuses" || cell.mark === "lacks" ? html`${ui.mark("fix")} ` : null;
  const sub = cell.mark === "refuses" ? `a job here is refused as ${cell.refuses.word}, before it spends` : cell.sub ?? null;
  return html`<span class="wt__v">${badge === null ? null : html`${ui.badge("idle", badge)} `}${mark}${wordsHtml(cell.says)}${sub === null || sub === "" ? null : html`<span class="wt__s">${sub}</span>`}</span>`;
}

/** The line above the table: a machine that would refuse its jobs first, then one that differs, then whether they are the same. */
function getsLine(m) {
  const l = m.line;
  if (l.kind === "refuses") return html`${ui.badge("refused", `${l.host} would refuse`)} its jobs as ${span(l.word)}: ${wordsHtml(l.says)}`;
  if (l.kind === "lacks") return html`${ui.badge("attention", `${l.host} would run without its skill`)} ${wordsHtml(l.says)}`;
  if (l.kind === "differs") return html`${ui.badge("attention", `${l.host} ${MACHINES_WORDS.differs}`)} ${wordsHtml(l.says)}`;
  if (l.kind === "same") return html`${ui.mark("ready")} ${wordsHtml(l.says)}`;
  return wordsHtml(l.says);
}

/**
 * What a change does to a job in line: `{ refusedNow, unknown, body }`, the three words such a job is refused with, the jobs in line now, and
 * the rules that hold a queued job to its automation as it stands. Null for a watch, which queues none, and for an agent token.
 */
export function beforePart(view) {
  const t = automationOf(view);
  if (!drawn(view) || agentOf(view) || t.type === "watch") return null;
  const d = detail(view) ?? {};
  const queued = t.runKind === "local" ? null : Array.isArray(d.queued) ? d.queued : null;
  // A command's generations are its worker's, and its Delete's preview says so.
  const refusedNow = Array.isArray(d.skewed) ? d.skewed.length : 0;
  const unknown = t.runKind !== "local" && (queued === null || d.queuedIncomplete === true || (d.skewIncomplete === true && queued.length > 0));
  const ids = queued === null ? [] : queued.filter((q) => q?.own !== false).map((q) => q.jobId ?? q.id).filter((id) => typeof id === "string");
  const line = t.runKind === "local"
    ? "Each queued generation of its command is bound to this entry. A change or a delete retires it before another container starts; a running command finishes."
    : queued === null ? (matched(view) ? "Which jobs are in line is not known: the queue could not be read." : HISTORY_WORDS.beforeUnmatched)
    : ids.length === 0 ? (unknown ? "No job of it was found in line, and one may be missing." : HISTORY_WORDS.lineNone)
    : `${plural(ids.length, "job is", "jobs are")} in line: ${ids.slice(0, 3).join(", ")}${ids.length > 3 ? " and more" : ""}. The preview of a change names each, with the word, where that change would refuse it.`;
  const notes = [
    t.mayMerge === true ? "A queued job with merge permission runs only while its reviewed entry remains unchanged. A job queued without it does not gain permission from a later edit." : null,
    "A random pool is checked again before each job starts: a changed pool, or a candidate no longer allowed, refuses the old queued policy.",
    t.awaitInput === true && t.resume !== true ? "A question it asked is withdrawn, and the run its answer queued refused, once its event, forge, flow or ask mode changes." : null,
    Array.isArray(t.gates) ? "A change to its gates, their deadline or raise, or its job cap refuses its jobs in line, and ends each approval when it is answered or due." : null,
  ].filter(Boolean);
  // Over a check that saw none, whether one would be refused now is not known, never "at least 0" (issue #1073).
  const notJudged = t.runKind !== "local" && d.skewIncomplete === true && (Array.isArray(d.skewed) ? d.skewed.length : 0) === 0 ? sys(SKEW_UNKNOWN_TEXT) : null;
  return { refusedNow, unknown, body: html`${HISTORY_WORDS.beforeSays.map(sys)}<ul class="wf-next">${BEFORE_WORDS.map(([word, means]) => nextLine("refused", span(word), means))}</ul>${sys(line)}${notJudged}${notes.map((n) => sys(n))}` };
}

/** What its jobs get on each machine: `{ machines, where, line, body }`, the table's inputs, which machines can run them, its one line, and the table. */
export function getsPart(view) {
  if (!drawn(view)) return null;
  if (agentOf(view)) return null;
  const { t, machines: m, gets, place } = machinesOf(view);
  const where = placeLine(place);
  const head = (r) => html`<th scope="row">${r.label}</th>`;
  const lastHead = m.lastRun === null ? MACHINES_WORDS.lastRun : html`${MACHINES_WORDS.lastRun}, ${span(m.lastRun)}`;
  const table = m.hosts.length === 0 && m.lastRun === null ? null : html`<div class="wt-wrap"><table class="wt wt--top"><thead><tr><th scope="col"></th><th scope="col">${MACHINES_WORDS.fileSays}</th>${m.hosts.map((h) => html`<th scope="col">${h}</th>`)}<th scope="col">${lastHead}</th></tr></thead><tbody>${m.rows.map((r) => html`<tr>${head(r)}<td>${cellHtml({ says: r.file.says, sub: r.file.sub ?? null }, { badge: r.file.badge ?? null })}</td>${r.cells.map((c) => html`<td>${cellHtml(c)}</td>`)}<td><span class="wt__v">${wordsHtml(r.last)}</span></td></tr>`)}</tbody></table></div>`;
  const acts = [
    operatorOf(view) && changesOffered(view) && t.type !== "watch" ? ui.btn({ kind: ["sm"], icon: "edit", label: HISTORY_WORDS.changeIt, href: `${automationTabHref(view, "trigger-edit")}#p-waec-gets` }) : null,
    operatorOf(view) && changesOffered(view) ? ui.btn({ kind: ["sm", "ghost"], icon: "doctor", label: HISTORY_WORDS.askAgain, href: hrefOf("fleet") }) : null,
  ].filter((b) => b !== null);
  // With no machine to draw, the line above has said why, and the note under the table would say it again.
  const note = m.hosts.length === 0 ? null : sys(html`${wordsHtml(gets.hostsNote, { now: view.now ?? null })}`);
  const body = html`${table}${note}${acts.length > 0 ? html`<div class="tk__acts">${acts}</div>` : null}`;
  return { machines: m, where, line: getsLine(m), body };
}

// ---- delete --------------------------------------------------------------------------------------------------------------------

/**
 * Delete, for every kind of automation, a person's: what a delete does, and Delete, which opens its preview
 * (`automation-delete`): the task in line it cancels, what finishes, the rows that move, and every line it deletes, to copy back.
 */
export function deletePart(view) {
  const t = automationOf(view);
  if (!drawn(view) || !operatorOf(view)) return null;
  // A page that could not read the deployment offers no change (issue #988), and says so once, where Delete would be.
  if (canAct(view) && !changesOffered(view)) return sys(noChangeText(view));
  if (!mayPress(view)) return null;
  // Its own jobs: one its row's number matched that another entry queued (`own: false`, issue #1359 row 4) its Delete keeps.
  const queued = Array.isArray(detail(view)?.queued) ? detail(view).queued.filter((q) => q?.own !== false).length : null;
  const inLine = t.runKind === "local" ? "A generation of its command in line is retired." : queued === null ? "What it has in line is read again by its preview, and cancelled." : queued === 0 ? "Nothing of it is in line." : queued === 1 ? "The one in line is cancelled." : `The ${count(queued)} in line are cancelled.`;
  // Bringing one back (the card's `p-wah-back`): its lines pasted on New automation (#1359 row 5), whose preview says them whole.
  return html`${say(`Tasks that started finish. ${inLine} There is no Undo: its preview holds the lines to copy back.`)}<div class="tk__acts">${ui.actForm({ action: "automation-delete", hidden: [["index", view.query.index, "int"], ["pageDigest", view.data.triggerGets.pageDigest]], label: HISTORY_WORDS.deleteLabel, kind: ["sm", "danger"] })}</div><div class="stts">${tile(HISTORY_WORDS.backTile, HISTORY_WORDS.backText, ui.mark(), html`<div class="tk__acts">${ui.btn({ href: hrefOf("trigger-add", { starts: "json" }), kind: ["sm", "ghost"], icon: "edit", label: HISTORY_WORDS.backLink })}</div>`)}</div>`;
}

// ---- an agent token's copy -----------------------------------------------------------------------------------------------------

/**
 * What an agent token's copy of the History tab keeps of its runs, judged before that copy is made, since the copy keeps no run
 * record (`agentReadProjection`): each run's id, its outcome's key and its times. Ids, outcomes, times and counts, which an agent reads.
 */
export function automationHistoryForAgent(triggerDetail) {
  const history = Array.isArray(triggerDetail?.history) ? triggerDetail.history : null;
  if (history === null || triggerDetail?.historyUnread === true) return null;
  return history.slice(0, 50).filter((r) => typeof r?.jobId === "string").map((r) => ({ jobId: r.jobId, key: outcomeKey(r.outcome, recordReason(r)), ...(typeof r.startedAt === "string" ? { startedAt: r.startedAt } : {}), ...(typeof r.endedAt === "string" ? { endedAt: r.endedAt } : {}) }));
}

