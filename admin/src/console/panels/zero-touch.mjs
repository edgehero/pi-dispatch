/**
 * Zero touch (issue #1360; calm since issue #1713: the WorkZeroTouchCalm card), drawn from text-free facts (#770): what runs keep asking, and
 * whether the last fix helped. In sight:
 *   - `p-wzc-ask`, an operator's: the question that came most, the sentence pi wrote for it, and the one thing to do next;
 *   - `p-wzc-score`, how often a run needed a person, by week, against the goal;
 *   - `p-wzc-fix`, the newest fixes, each with how often it was asked before and after, and Undo of the last one;
 *   - `p-wzc-proj` and `p-wzc-why`, the same by project and by what a person did, the longest first.
 * And what their lines open: `p-wzc-nums` (the window, the coverage and every number), `p-wzc-asks` (all question groups and what groups and
 * answers them), `p-wzc-projs` (each project against the goal, opening to its repositories), `p-wzc-fixed` (each fix, before and
 * after) and `p-wzc-rules` (the six causes, each with its fix, and how touches are counted).
 *
 * A page with nothing to count (tracking not started, a report that could not be read, touches that wait to be settled) draws
 * the numbers panel alone, which says why once and offers the settle; the other panels are then empty (`zeroTouchLayout`).
 *
 * THE DRAFT (issue #1314) is a sentence pi wrote for a group, after a person's paid press. It is drawn as text, it fills the Add to
 * instructions field, and nothing but that action's own Confirm writes it. A group shows where its draft stands and, where it cannot be
 * used, why; one that is over is bought again only by another press.
 */
import { TRIAL_STOP_WORDS, trialText } from "../../fix-trial-view.mjs";
import { FIX_DRAFT_RUN_MS, FIX_DRAFT_WAIT_MS } from "@edgehero/pi-dispatch/fix-draft";
import { FIX_VERDICT_RUNS, FIX_VERDICT_RUNS_BEFORE } from "@edgehero/pi-dispatch/zero-touch-fixes";
import { FIX_DRAFT_NOT } from "../../fix-draft-view.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { moneyHtml, plural } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { zeroTouchView } from "../../zero-touch-view.mjs";
import { barList, sparkDrawn, sparkList } from "./bars.mjs";
import { wfCard } from "./frame.mjs";
import { projectSlot } from "./overview.mjs";
import { runsTabs } from "./section-tabs.mjs";

export const ZERO_TOUCH_WORDS = Object.freeze({
  unavailable: "Zero touch could not be read. Reload to try again; missing history is never counted as zero touches.",
  readFailed: "The read itself failed on this console. Its log has the reason.",
  notStarted: "Touch tracking has not started. A worker turns it on when it starts, and runs are counted from then on. Until then there is no interval to measure, so no rate, count or streak is shown.",
  empty: "No workload runs ended in the covered interval.",
  drafts: "sent by a person, edited or as drafted, so each run still counts",
  draftsPartial: "Partial history; this counts retained runs only.",
  viewer: "The questions runs keep asking are for operators. Rates, causes, streaks and fixes are shown here.",
  noGroups: "No question groups yet. Group retained questions with a capped decision job; name each group yourself.",
  noFixes: "No cause-linked fixes recorded yet. Start a change from a refusal or a question group to measure it here.",
  settleBy: "An operator settles what waits from this page, on a writable console. Settling records each once and never runs an action again.",
  waitingPartial: "Waiting history is incomplete. An older park predates retained answer history; its current state and wait time are not known.",
  asks: "A question runs keep asking",
  asksNote: "Groups show a name, counts and run links, never the question text: read that on a run's page.",
  projects: "By project",
  projectsNote: "The tick is the goal, 5%. A project opens to its repositories and folders. A run counts once, however often a person stepped in.",
  fixed: "Fixes and how they do",
  rules: "What counts as a touch",
  notATouch: "Not a touch: a merge (always a person's), reading a run, opening a sandbox, or a start by a label or a schedule.",
  counting: "The rate counts workload runs with a retained record that ended in the covered interval. Each run counts once. Bars assign it to its first successful human intervention; later interventions remain in history. Jobs stopped before starting are separate. Reads, sandbox opens, automatic starts and internal grouping jobs do not enter the touch count.",
  tryOn: "Try on kept runs",
  tryHost: "Run it on the machine that kept the runs, while no job is running.",
  tryNote: "It replays up to five of them with this sentence added, under the one cap in the command, and changes nothing. Reload the page when it is done.",
  draftFoot: "A draft and a replay are paid runs, and neither counts as a run or as a touch here.",
  settings: "Questions and drafts",
});

/** The six causes: `fix` is what lowers it, `to` where that is (`anchor` on this page, an operator's where `operator`). */
export const ZERO_TOUCH_CAUSES = Object.freeze([
  { cause: "question-answer", label: "Questions", short: "questions", icon: "parked", tone: "parked", detail: "A person answered a question a run asked.", fix: "The questions they ask", to: () => "#p-wzc-asks", operator: true },
  { cause: "approval-decision", label: "Approvals", short: "approvals", icon: "shield", tone: "attention", detail: "A person approved or declined a request. One that expired is not counted.", fix: "Raise the limit that asks", to: () => hrefOf("automation") },
  { cause: "rerun", label: "Failed, then run again", short: "re-run", icon: "failed", tone: "failed", detail: "A person started a failed or refused run again.", fix: "What failed", to: () => hrefOf("runs", { outcome: "failed" }) },
  { cause: "config-fix", label: "Setup was wrong", short: "config fixed", icon: "refused", tone: "refused", detail: "A person changed the setup because of the refusal.", fix: "The fixes", to: () => "#p-wzc-fixed" },
  { cause: "steer", label: "Steered", short: "steered", icon: "steer", tone: "running", detail: "A person's message reached the run while it worked.", fix: "Say it in its instructions", to: () => hrefOf("automation") },
  { cause: "cancel", label: "Cancelled", short: "cancelled", icon: "cancel", tone: "idle", detail: "A person cancelled the run while it worked.", fix: "What was cancelled", to: () => hrefOf("runs", { outcome: "cancelled" }) },
]);
export const ZERO_TOUCH_SOURCE_WORDS = Object.freeze({
  unassigned: "Not grouped yet.", pending: "A grouping job is pending.", assigned: "Assigned to a question group.",
  "source-expired": "The retained question context expired. Open the run to read what remains; a new grouping job cannot restore it.",
  "source-unavailable": "The worker could not retain safe question context. Check transcript capture on the source host.",
  "source-oversize": "The private question context exceeds its byte limit. It remains ungrouped rather than being cut.",
  "candidates-expired": "A group's representative context expired. Review the groups before trying again.",
  "group-limit": "The repository reached the bounded group limit. Review existing groups before trying again.",
  stale: "The group revision changed during classification. Preview a fresh grouping job.",
  refused: "The grouping job was refused. Open its run to see the policy reason.",
  failed: "The grouping job failed. Open its run and review the failure before trying again.",
});
/** Why a window is covered in part, in words: the report's codes. A sentence the run history gives is said as it is. */
export const ZERO_TOUCH_COVERAGE_WORDS = Object.freeze({
  "legacy-touch-history-incomplete": "Runs from before touches were counted are left out.",
  "answer-source-unavailable": "An answer's own run could not be found, so what came before it is not counted.",
  "touch-events-missing": "Older touches have left the history.",
  "touch-index-lost": "The touch index was lost and starts again.",
  "touch-actions-unresolved": "Some actions wait to be settled.",
});
const causesByKey = new Map(ZERO_TOUCH_CAUSES.map((c) => [c.cause, c]));
/** The goal, the rate from which it reads High, and the rate a full meter stands for, in percent. */
const GOAL = 5;
const HIGH = 30;
const METER_FULL = 40;
/** A project with no touch for this many days is a zero-touch project (the report's `zeroTouch`). */
const ZERO_TOUCH_DAYS = 30;

const model = (v) => zeroTouchView(v?.data?.zeroTouch, { role: v?.role, windowDays: v?.query?.days ?? 30, nowMs: v?.now ?? 0 });
const acts = (v) => v?.role === "operator" && !v?.readOnly;
const pct = (n) => (Number.isFinite(n) ? `${Math.round(n)}%` : "not known");
const amount = (n) => (Number.isFinite(n) ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(n) : "not known");
const days = (n) => `${amount(n)} ${n === 1 ? "day" : "days"}`;
const date = (n) => (Number.isFinite(n) && n >= 0 && n <= 8640000000000000 ? new Date(n).toISOString().slice(0, 10) : "not known");
const span = (ms) => (ms === null ? "not known" : ms >= 172800000 ? days(ms / 86400000) : ms >= 3600000 ? `${amount(ms / 3600000)}h` : `${amount(ms / 60000)}m`);
const link = (id) => html`<a class="link code" href="${`/run?id=${encodeURIComponent(id)}`}">${id}</a>`;
const line = (body) => html`<p class="wf-sys__l">${body}</p>`;
const status = (body) => html`<p class="wf-sys__l" role="status">${body}</p>`;
const tile = (title, text, mark = null) => html`<article class="stt">${mark ?? ui.mark()}<div><b>${title}</b><p>${text}</p></div></article>`;
const fold = (title, sub, body, id = null) => html`<details class="wf-fold"${id === null ? null : html` id="${id}"`}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
/** This page narrowed to a project or one of its repositories, over the window it draws. */
const pageHref = (m, over = {}) => `/runs/zero-touch?${new URLSearchParams({ days: String(over.days ?? m.windowDays), ...(over.project ? { project: over.project } : {}), ...(over.scope ? { scope: over.scope } : {}) })}`;

/** The rate against the goal: its tone, its icon and its word. */
const rateWord = (rate) => (rate < GOAL ? "Under goal" : rate < HIGH ? "Above goal" : "High");
const level = (rate) => ({ tone: rate < GOAL ? "ok" : rate < HIGH ? "attention" : "failed", icon: rate < GOAL ? "done" : "attention", word: rateWord(rate) });

export const ZERO_TOUCH_NO_SCRIPT = "Enable JavaScript to preview and confirm a change. Reading and navigation work without it.";
function guardedForm(action, { hidden = [], fields = null, label, kind = ["sm"] } = {}) {
  return html`<form class="act" data-action="${action}" autocomplete="off"><fieldset data-config-controls disabled>${hidden.map(([name, value, type]) => html`<input type="hidden" name="${name}" value="${value}"${type ? html` data-type="${type}"` : null}>`)}${fields}${ui.btn({ type: "submit", kind, label })}</fieldset><noscript>${line(ZERO_TOUCH_NO_SCRIPT)}</noscript><p class="field__err" data-form-error hidden role="alert"></p></form>`;
}

/** Issue #1259: Runs' tab row (Runs, Sandboxes for an operator, Zero touch), the section's own (`section-tabs.mjs`). */
export const zeroTouchTabs = (view) => runsTabs(view);

// ---- the numbers ---------------------------------------------------------------------------------------------------------

/**
 * What waits for a settle (issue #1076). A page view reads and never settles, so the accounting an earlier write left
 * pending is said here with the action that records it, for an operator who can act, and with who can for anyone else.
 */
const settle = (view) => (acts(view) ? guardedForm("zero-touch-settle", { label: "Settle them", kind: ["sm", "primary"] }) : line(ZERO_TOUCH_WORDS.settleBy));
function touchesWaiting(m, view) {
  const n = m.waiting.touches;
  if (n === 0) return null;
  const one = n === 1;
  const said = m.state === "waiting"
    ? `Zero touch is waiting for ${plural(n, "action")} to be settled: ${one ? "it" : "they"} ran, and ${one ? "its touch was" : "their touches were"} not recorded.`
    : `${plural(n, "action")} that ran ${one ? "is" : "are"} waiting to be settled, so ${one ? "its touch is" : "their touches are"} not counted yet.`;
  return html`<div class="wf-card">${status(said)}${m.state === "waiting" ? line("Until then the rate is not shown; missing history is never counted as zero touches.") : null}${settle(view)}</div>`;
}

/** The window's three choices, which keep the project and repository the page is narrowed to. */
const windowSeg = (m, view) => ui.seg([7, 30, 90].map((n) => ({ label: `${n} days`, href: pageHref(m, { days: n, project: view?.query?.project, scope: view?.query?.scope }), on: n === m.windowDays })), { label: "Window" });

/**
 * What the window covers, what the page is narrowed to, and what stopped before it ran: `bar` beside the window's choice, and
 * for a window covered in part `under`, a line each, why it is short and what stopped.
 */
function coverage(m, view) {
  const covered = m.coverage.partial ? html`<b>Partial ${m.windowDays}-day window.</b> Covered from ${date(m.coverage.fromMs)} UTC. Older unknown runs are not counted as untouched.` : `The whole ${m.windowDays} days are covered.`;
  const reasons = m.coverage.reasons.map((code) => (Object.hasOwn(ZERO_TOUCH_COVERAGE_WORDS, code) ? ZERO_TOUCH_COVERAGE_WORDS[code] : `${code.replace(/\.$/, "")}.`));
  const stopped = m.totals.stopped > 0 ? `${plural(m.totals.stopped, "run")} stopped before ${m.totals.stopped === 1 ? "it" : "they"} started, and ${m.totals.stopped === 1 ? "is" : "are"} not counted.` : null;
  const unknown = m.totals.stoppedUnattributed > 0 ? `${m.totals.stoppedUnattributed} stops have no recorded project or scope, so this selection may have more.` : null;
  const only = view?.query?.scope ? "one repository" : view?.query?.project ? (view.query.project === "~" ? "runs in no project" : view.query.project) : null;
  const stops = [stopped, unknown].filter((x) => x !== null);
  const bar = [covered, ...(m.coverage.partial ? [] : stops)].map((x, i) => html`${i === 0 ? null : " "}${x}`);
  return {
    bar: status(html`${only === null ? null : html`Only ${only}. <a class="link" href="${pageHref(m)}">Show every project</a>. `}${bar}`),
    under: m.coverage.partial ? [...reasons, ...stops].map(line) : [],
  };
}

/** How the rate moved against the interval before, in words. */
const change = (points) => (points === 0 ? "no change" : `${points < 0 ? "down" : "up"} ${amount(Math.abs(points))} points`);

/** The rate week by week over the goal's dashed line; a gap where a week was not covered, and words where none was. */
function trend(m) {
  const rows = m.trend;
  if (!rows.some((r) => Number.isFinite(r.rate) && !r.partial)) return html`<div class="wzt-trend">${line("Weekly trend is not covered yet.")}</div>`;
  const top = Math.max(32, ...rows.map((r) => r.rate ?? 0));
  const x = (i) => (rows.length === 1 ? 200 : (i * 200) / (rows.length - 1));
  const y = (n) => 56 - (n / top) * 56;
  const segments = [[]];
  for (const [i, row] of rows.entries()) {
    if (row.rate === null || row.partial) segments.push([]);
    else segments[segments.length - 1].push([x(i), y(row.rate)]);
  }
  // A week alone between two gaps is a line of no length, which a round cap draws as a dot.
  const points = (s) => (s.length === 1 ? [s[0], s[0]] : s).map(([a, b]) => `${ui.svgNum(a, 0, 200)},${ui.svgNum(b, 0, 56)}`).join(" ");
  const label = `Rolling ${m.windowDays}-day touch rate at weekly intervals: ${rows.map((r) => (r.partial || r.rate === null ? "not covered" : pct(r.rate))).join(", ")}. Goal under ${GOAL} percent.`;
  return html`<div class="wzt-trend"><svg class="wzt-spark" viewBox="-4 -4 208 64" preserveAspectRatio="none" role="img" aria-label="${label}"><line class="wzt-spark__goal" x1="0" x2="200" y1="${ui.svgNum(y(GOAL), 0, 56)}" y2="${ui.svgNum(y(GOAL), 0, 56)}"/>${segments.filter((s) => s.length > 0).map((s) => html`<polyline class="wzt-spark__l" points="${points(s)}"/>`)}</svg><p class="wzt-spark__ax"><span>${date(rows[0]?.atMs)}</span><span>goal, dashed</span><span>now</span></p></div>`;
}

const stat = (label, value, sub, extra = null) => html`<div class="wf-stat"><span>${label}</span><b>${value}</b><small>${sub}</small>${extra}</div>`;
const causeCount = (m, cause) => m.causes.find((c) => c.cause === cause)?.count ?? 0;

/** The longest zero-touch streak of a project nothing waits in now, or null. */
const longest = (m) => m.projects.filter((p) => p.streakDays !== null && !p.waitingNow).sort((a, b) => b.streakDays - a.streakDays)[0] ?? null;

function streakStat(m) {
  const best = longest(m);
  if (best === null) return stat("Zero-touch streak", "not known", `${ZERO_TOUCH_DAYS} days of observed activity make a zero-touch project`);
  const badge = best.zeroTouch ? ui.badge("ok", `Zero touch, ${ZERO_TOUCH_DAYS}+ days`) : null;
  return stat("Zero-touch streak", days(best.streakDays), `${best.name}, the longest now${best.zeroTouch ? "" : `. ${ZERO_TOUCH_DAYS} days make a zero-touch project`}`, badge);
}

function waitStat(m) {
  const t = m.totals;
  if (t.waitingPartial) return stat("Waited for a person", "not known", ZERO_TOUCH_WORDS.waitingPartial);
  const now = t.pending === 0 ? "nothing waits now" : html`${t.pending} ${t.pending === 1 ? "waits" : "wait"} now${m.waitingRuns.length > 0 ? ": " : ""}${m.waitingRuns.slice(0, 3).map((r, i) => html`${i > 0 ? ", " : ""}${link(r.runId)}, ${span(m.nowMs - r.parkedAt)}`)}`;
  return stat("Waited for a person", `${amount(t.waitingHours)}h`, html`${t.medianWaitMs === null ? "" : `median ${span(t.medianWaitMs)}; `}${now}`);
}

export function zeroTouchNumbers(view) {
  const m = model(view);
  const seg = windowSeg(m, view);
  if (m.state !== "ready") {
    const why = m.state === "not-started" ? tile("Tracking has not started", ZERO_TOUCH_WORDS.notStarted) : m.state === "unavailable" ? tile("Not read", `${ZERO_TOUCH_WORDS.unavailable}${m.failure === "read-failed" ? ` ${ZERO_TOUCH_WORDS.readFailed}` : ""}`, ui.mark("fix")) : null;
    return html`<div class="wzt-bar">${seg}</div>${why === null ? null : html`<div role="status">${why}</div>`}${touchesWaiting(m, view)}`;
  }
  const t = m.totals;
  const known = t.runs > 0 && Number.isFinite(t.rate);
  const at = known ? level(t.rate) : null;
  const same = m.groups.reduce((a, g) => Math.max(a, g.count), 0);
  const rate = html`<div class="wf-stat wzt-rate"><span>Touches per 10 attempts</span><b>${known ? amount(t.rate / 10) : "No runs"}</b><small>${known ? `${pct(t.rate)}, ${Number.isFinite(t.deltaPoints) ? `${change(t.deltaPoints)}${t.previousRate === null ? "" : ` from ${pct(t.previousRate)}`}` : "the interval before was not covered"}` : ZERO_TOUCH_WORDS.empty}</small>${at === null ? null : ui.badge(at.tone, at.word, { icon: at.icon })}${trend(m)}</div>`;
  const cover = coverage(m, view);
  return html`<div class="wzt-bar">${seg}${cover.bar}</div>${cover.under}${touchesWaiting(m, view)}<div class="wf-stats wf-stats--4">${rate}
${stat("Attempts with no person", known ? pct(100 - t.rate) : "not known", `${known ? `${t.runs - t.touched} of ${t.runs}. ` : ""}The goal is over ${100 - GOAL}%`)}
${stat("Questions", causeCount(m, "question-answer"), same > 1 ? `the most asked one came ${same} times` : "answered by a person")}
${stat("Approvals", causeCount(m, "approval-decision"), "approved or declined by a person")}
${streakStat(m)}
${waitStat(m)}
${stat("Answered from a draft", t.draftAnswers, `${ZERO_TOUCH_WORDS.drafts}${m.coverage.partial ? `. ${ZERO_TOUCH_WORDS.draftsPartial}` : ""}`)}</div>`;
}

// ---- By project ----------------------------------------------------------------------------------------------------------

function meter(row) {
  if (row.rate === null) return html`<span>Not enough history</span>`;
  const at = level(row.rate);
  return html`<span><svg class="${`pbar tone-${at.tone}`}" height="10" role="meter" aria-valuenow="${ui.svgNum(row.rate, 0, 100)}" aria-valuemin="0" aria-valuemax="100" aria-label="${`${row.name}: ${pct(row.rate)} of runs needed a person, goal under ${GOAL} percent; meter scale ${METER_FULL} percent`}"><rect class="pbar__bed" width="100%" height="10" rx="5"/><rect class="pbar__fill" width="${`${ui.svgNum((row.rate / METER_FULL) * 100, 0, 100)}%`}" height="10" rx="5"/><line class="wzt-goal" x1="12.5%" x2="12.5%" y1="-4" y2="14"/></svg><span class="wzt-mv"><b>${pct(row.rate)}</b><span class="${`wzt-lv tone-${at.tone}`}">${ui.icon(at.icon, { size: "sm" })}${at.word}</span></span></span>`;
}

/** Since when nothing was touched there, or that something waits for a person now. */
const since = (row) => (row.waitingPartial ? "waiting history incomplete" : row.waitingNow ? "waiting now" : row.streakDays === null ? "not enough history" : row.zeroTouch ? `zero touch, ${ZERO_TOUCH_DAYS}+ days` : days(row.streakDays));

function rowCells(row, m, repository, slot = null) {
  const top = causesByKey.get(row.topCause);
  const name = repository ? html`<a class="link" href="${pageHref(m, { project: row.project, scope: row.scopeId })}">${row.name}</a>` : html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${row.name}</span>`;
  const moved = Number.isFinite(row.deltaPoints);
  return html`<span>${repository ? null : ui.icon("chev-r", { size: "sm" })}</span><span>${name}<small>${row.touched} of ${plural(row.runs, "run")}</small></span>${meter(row)}<span>${moved ? change(row.deltaPoints) : "Previous interval not covered"}${moved && row.previousRate !== null ? html`<small>from ${pct(row.previousRate)}</small>` : null}</span><span>${since(row)}${top ? html`<small>most often: ${top.short}</small>` : row.touched > 0 ? null : html`<small>no touches</small>`}</span>`;
}

export function zeroTouchProjects(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  const sub = `${m.totals.touched} of ${plural(m.totals.runs, "run")} needed a person`;
  if (m.projects.length === 0) return wfCard({ title: ZERO_TOUCH_WORDS.projects, sub, body: html`<p class="wf-say">${ZERO_TOUCH_WORDS.empty}</p>` });
  const rows = m.projects.map((p) => {
    const runs = acts(view) && p.touchedRunIds.length > 0 ? html`<a class="link" href="${`/runs?${new URLSearchParams({ project: p.project ?? "", touched: "1", days: String(m.windowDays) })}`}">Open as runs</a>` : null;
    const narrowed = p.project !== null && view?.query?.project !== p.project ? html`<a class="link" href="${pageHref(m, { project: p.project })}">Only this project</a>` : null;
    return html`<li><details class="wzt-p"${view?.query?.project === p.project ? html` open` : null}><summary class="wzt-row">${rowCells(p, m, false, projectSlot(p.project, view?.data))}</summary><ul>${p.repositories.map((r) => html`<li class="wzt-row">${rowCells(r, m, true)}</li>`)}</ul>${runs || narrowed ? html`<p>${runs}${runs && narrowed ? " · " : null}${narrowed}</p>` : null}</details></li>`;
  });
  return wfCard({ title: ZERO_TOUCH_WORDS.projects, sub, body: html`<div class="wzt-row wzt-row--head" aria-hidden="true"><span></span><span>Project</span><span>Needed a person</span><span>Against the ${m.windowDays} days before</span><span>Last touch</span></div><ul class="wzt-ps">${rows}</ul>${line(ZERO_TOUCH_WORDS.projectsNote)}` });
}

// ---- What counts as a touch ----------------------------------------------------------------------------------------------

const causeCounts = (values) => ZERO_TOUCH_CAUSES.map((c) => ({ ...c, count: values.find((v) => v.cause === c.cause)?.count ?? 0 }));

/** The causes as one bar of `max` runs. Percent geometry with no viewBox keeps the numbers at one size on a phone. */
function causeBar(values, max, name) {
  const all = causeCounts(values).filter((r) => r.count > 0);
  // A partial or inconsistent summary must not put the stack outside its SVG viewport.
  const whole = Math.max(1, max, all.reduce((sum, r) => sum + r.count, 0));
  const label = `${name}: ${all.map((r) => `${r.label} ${r.count}`).join(", ") || "no touches"}; full scale ${whole} touched runs`;
  let at = 0;
  return html`<svg class="wzt-cb" height="22" role="img" aria-label="${label}">${all.map((r) => {
    const x = (at / whole) * 100;
    const w = (r.count / whole) * 100;
    at += r.count;
    return html`<g class="${`tone-${r.tone}`}"><rect x="${`${ui.svgNum(x, 0, 100)}%`}" y="0" width="${`${ui.svgNum(w, 0, 100)}%`}" height="22" rx="5"/>${w >= 5 ? html`<text x="${`${ui.svgNum(x + w / 2, 0, 100)}%`}" y="16" text-anchor="middle">${r.count}</text>` : null}</g>`;
  })}</svg>`;
}

export function zeroTouchRules(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  const whose = view?.query?.scope ? "The selected repository" : view?.query?.project ? "The selected project" : "Every project";
  // One scale for every project's bar, wide enough for the longest stack even where a summary counts fewer runs than its causes.
  const max = Math.max(1, ...m.projects.map((p) => Math.max(p.touched, p.causes.reduce((sum, c) => sum + (c.count ?? 0), 0))));
  const row = (name, touched, runs, values, scale, words = null) => html`<li><span><b>${name}</b><small>${touched} of ${runs}</small></span>${causeBar(values, scale, name)}${words === null ? null : html`<small>${words}</small>`}</li>`;
  const whys = causeCounts(m.causes).map((c) => html`<li class="${`tone-${c.tone}`}">${ui.icon(c.icon, { size: "sm" })}<span><b>${c.label}</b><small>${c.detail}</small>${c.operator && view?.role !== "operator" ? null : html`<a class="link" href="${c.to()}">${c.fix}</a>`}</span><b>${c.count}</b></li>`);
  // In words under each project's bar too: a thin part has no room for its number, and a colour is no word.
  const said = (p) => causeCounts(p.causes).filter((c) => c.count > 0).map((c) => `${c.short} ${c.count}`).join(" · ") || "no touches";
  const by = m.projects.length > 0 ? fold(ZERO_TOUCH_WORDS.projects, null, html`<ul class="wzt-cbs">${m.projects.map((p) => row(p.name, p.touched, p.runs, p.causes, max, said(p)))}</ul>`) : null;
  return wfCard({ title: ZERO_TOUCH_WORDS.rules, sub: `the last ${m.windowDays} days`, body: html`<ul class="wzt-cbs">${row(whose, m.totals.touched, m.totals.runs, m.causes, m.totals.touched)}</ul><ul class="wzt-why">${whys}</ul>${by}${fold("How touches are counted", null, html`<p>${ZERO_TOUCH_WORDS.counting}</p>`, "zt-counting")}${line(ZERO_TOUCH_WORDS.notATouch)}` });
}

// ---- A question runs keep asking -------------------------------------------------------------------------------------------

function nameForm(g, index) {
  const key = `zt-name-${index}`;
  return fold(g.name ? "Rename this group" : "Name this group", null, guardedForm("zero-touch-name", { hidden: [["groupId", g.id]], fields: ui.field({ label: "Group name", id: key, control: ui.input({ id: key, name: "name", value: g.name, required: true }), hint: "Write your own name, up to 120 characters. Question text is read only on its run page." }), label: "Name it" }));
}
/** The Add to instructions form: empty for a sentence a person writes, or with pi's in it, which they read and change first. */
function instructionForm(g, index, { draft = null } = {}) {
  if (!g.runIds[0] || g.triggerIndex === null) return line("Add to instructions is unavailable: a retained run and a current non-cron trigger are required.");
  const key = `zt-${draft === null ? "sentence" : "draft"}-${index}`;
  const hidden = [["runId", g.runIds[0]], ["groupId", g.id], ["index", g.triggerIndex, "int"], ...(draft === null ? [] : [["draft", draft.id]])];
  const said = draft === null ? null : html`Drafted by run ${link(draft.jobId)}. `;
  return fold(draft !== null ? "Edit first" : g.draft?.state === "drafted" && g.draft.unusable === null ? "Write your own" : "Add to instructions", `trigger ${g.triggerIndex + 1}`, guardedForm("zero-touch-instruction", { hidden, fields: ui.field({ label: "Sentence to add", id: key, control: ui.textarea({ id: key, name: "sentence", value: draft?.sentence ?? "", required: true, rows: 3, maxlength: 2000 }), hint: html`${said}The preview shows the exact change to triggers.json, then Confirm.${g.room === null ? " The trigger's own instructions count toward the 2,000 characters." : ` ${roomText(g.room)} are left.`}` }), label: "Add it", kind: ["sm", "primary"] }));
}
const roomText = (room) => `${Math.max(0, room).toLocaleString("en-US")} of 2,000 characters`;

/** Why a draft came to nothing, `[title, text]`, by the closed words of `FIX_DRAFT_WHY`. */
const draftFailed = (d) => ({
  cap: ["The cap had no room for a draft", "The questions are too long for it on this model. Give drafts a higher cap or another model under Questions and drafts."],
  bound: ["The draft was stopped", "Its model was billed more for the call than the most it was weighed at, so nothing of it is shown."],
  budget: ["No room for a draft now", "A limit of the deployment, of the project or of the repository is reached."],
  model: ["pi could not use the model", `It may not be used on ${d.host ?? "its machine"}, or did not let it in. Look at Connections.`],
  image: ["That machine's job image is too old", `The image on ${d.host ?? "the machine that took it"} is from before drafted fixes. Rebuild it.`],
  changed: ["Not drafted", "The trigger or the draft's model changed after you confirmed."],
  off: ["Not drafted", "Drafting was turned off after you confirmed, here or for the project."],
  gone: ["Not drafted", "None of the group's questions is kept any more."],
  "no-draft": ["pi came back without a draft", "What it handed in is empty, too long for the room there is, or does not read as a sentence, so none of it is shown."],
  stopped: ["The draft was stopped", d.costMicros === 0 ? "Its container never started." : "It ended before it was done."],
}[d.why] ?? ["The draft failed", "It ended before it was done."]);
const draftCost = (d) => (d.costMicros === 0 ? "Nothing was spent." : d.costMicros === null ? html`Its whole cap, ${moneyHtml(d.capMicros ?? 0)}, counts as spent.` : html`It cost ${moneyHtml(d.costMicros)}.`);

/** The command that tries a sentence on the trigger's kept runs, folded: a person runs it, on the machine that kept them. */
const trialFold = ({ trialArgv: argv, trialStop }) => (argv === null ? (trialStop === null ? null : line(TRIAL_STOP_WORDS[trialStop])) : fold(ZERO_TOUCH_WORDS.tryOn, null, html`${ui.cmd(argv, { host: ZERO_TOUCH_WORDS.tryHost })}${line(ZERO_TOUCH_WORDS.tryNote)}`));

/** Where a group's fix by pi stands, and the one thing to do next: `{ body, over }`, `over` where Draft a fix is offered again. */
function draftPart(g, index, view) {
  const d = g.draft;
  const ask = (label, again = null) => (!acts(view) ? null : g.draftNot !== null ? line(FIX_DRAFT_NOT[g.draftNot]) : guardedForm("zero-touch-draft", { hidden: [["groupId", g.id], ...(again === null ? [] : [["again", again]])], label, kind: ["sm", "paid"] }));
  if (d === null) return ask("Draft a fix");
  const said = (title, text, { fix = false, again = null, acts: more = null } = {}) => html`<article class="${fix ? "stt stt--fix" : "stt"}">${ui.mark(fix ? "fix" : undefined)}<div><b>${title}</b><p>${text}</p>${again === null ? null : ask(again, d.id)}${more}</div></article>`;
  const stop = acts(view) ? guardedForm("zero-touch-draft-stop", { hidden: [["draft", d.id]], label: "Stop the draft", kind: ["sm", "ghost"] }) : null;
  if (d.state === "pending") return said("Waiting for a machine", `One takes it within ${FIX_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent.`, { acts: stop });
  if (d.state === "running") return said("pi is drafting a fix", html`Run ${link(d.jobId)}, up to ${moneyHtml(d.capMicros ?? 0)}. It has ${FIX_DRAFT_RUN_MS / 60_000} minutes at most.`, { acts: stop });
  if (d.state === "stopped") return said("You stopped the draft", "It had not begun, so nothing was spent.", { again: "Draft a fix" });
  if (d.state === "expired") return said("No machine took it", "Nothing was spent. Look at Fleet, then ask again.", { fix: true, again: "Draft a fix" });
  if (d.state === "lost") return said("Not known how the draft ended", html`${d.host ?? "Its machine"} took run ${link(d.jobId)} and said nothing more. Its whole cap, ${moneyHtml(d.capMicros ?? 0)}, counts as spent, and nothing asks again by itself.`, { fix: true, again: "Draft again" });
  if (d.state === "failed") return said(draftFailed(d)[0], html`${draftFailed(d)[1]} ${draftCost(d)}`, { fix: true, again: "Draft again" });
  if (d.unusable !== null) return said("This draft is not usable", html`${d.unusable === "changed" ? "The trigger changed after pi drafted it, so its sentence may not fit any more." : "The instructions have no room for its sentence any more."} Run ${link(d.jobId)}. ${draftCost(d)} Nothing asks again by itself.`, { fix: true, again: "Draft again" });
  const add = acts(view) && g.runIds[0] ? html`<div class="tk__acts">${guardedForm("zero-touch-instruction", { hidden: [["runId", g.runIds[0]], ["groupId", g.id], ["index", g.triggerIndex, "int"], ["draft", d.id], ["sentence", d.sentence]], label: "Add to instructions", kind: ["sm", "primary"] })}</div>${instructionForm(g, index, { draft: d })}` : null;
  const from = `${plural(d.addresses, "question")} of the ${d.read} it read${d.skill ? "" : ", without the skill, which no kept run here still had"}`;
  return html`<h4 class="wf-h4">Drafted by run ${link(d.jobId)}, for trigger ${g.triggerIndex + 1}'s instructions</h4><pre class="sk-yaml" aria-label="Drafted sentence"><code>${d.sentence}</code></pre>${d.because === null ? null : line(html`<b>Why:</b> ${d.because}`)}<dl class="wf-props"><div><dt>Room left</dt><dd>${g.room === null ? "not known" : roomText(g.room)}</dd></div>${g.trial === null ? null : html`<div><dt>Tried on</dt><dd>${trialText(g.trial)}</dd></div>`}<div><dt>Made from</dt><dd>${from}</dd></div></dl>${add}${acts(view) ? trialFold(g) : null}${line(html`The draft was a paid job. ${draftCost(d)}`)}`;
}

/** Whether a fixed group's fix was observed over whole spans with runs after it and no question since. */
const noneSince = (m, g) => m.fixes.some((f) => f.groupId === g.id && f.afterCount === 0 && f.subsequentRuns > 0 && !f.partial && f.undoneAt === null);

function groupRow(m, g, index, view) {
  const fixed = g.status === "fixed";
  const state = fixed ? ui.badge("ok", "Fixed") : ui.badge("parked", `${plural(g.count, "run")}${g.status === "unassigned" ? ", unassigned" : ""}`);
  const asked = g.runIds.length > 0 ? line(html`Asked in ${g.runIds.slice(0, 8).map((id, at) => html`${at ? ", " : ""}${link(id)}`)}${g.count > Math.min(8, g.runIds.length) ? ` and ${g.count - Math.min(8, g.runIds.length)} more` : null}.`) : null;
  const done = fixed ? line(html`${g.fixedAt === null ? "Fixed" : `Fixed ${date(g.fixedAt)} UTC`}${noneSince(m, g) ? ", none since" : ""}. <a class="link" href="#p-wzc-fixed">See the fix</a>`) : null;
  return html`<li><div class="wzt-q__h"><span><b>${g.name ?? `${g.count} similar questions, not named yet`}</b><small>${g.repo ?? g.project ?? "Repository not known"}</small></span>${state}</div>${asked}${done}${fixed || g.status === "unassigned" ? null : draftPart(g, index, view)}${acts(view) ? html`${fixed ? null : instructionForm(g, index)}${nameForm(g, index)}` : null}</li>`;
}

/** What is kept of the questions runs ask, and what groups and drafts from them (issue #1314): the `zeroTouch` section as a form. */
function settingsForm(m, view) {
  const g = m.grouping;
  if (!acts(view) || g.settings === undefined || ["configuration-unavailable"].includes(g.state)) return null;
  const c = g.settings ?? { capture: false, model: "", maxCostUsd: "0.05", confidence: 0.9, keys: [], secretsProfile: null, drafts: true, draftModel: "role:strong", draftMaxCostUsd: "0.20" };
  const onOff = (id, name, on) => ui.select({ id, name, value: on ? "on" : "off", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }] });
  const text = (label, name, value, hint = null, more = {}) => ui.field({ label, id: `zt-set-${name.toLowerCase()}`, control: ui.input({ id: `zt-set-${name.toLowerCase()}`, name, value, code: true, spellcheck: false, ...more }), hint });
  const sub = !c.capture ? "off" : `on, grouping at most $${c.maxCostUsd} each, drafts ${c.drafts ? `at most $${c.draftMaxCostUsd}` : "off"}`;
  const fields = html`${ui.field({ label: "Keep the questions runs ask", id: "zt-set-capture", control: onOff("zt-set-capture", "capture", c.capture), hint: "Private, with secrets taken out, for at most 90 days. Off, nothing new is kept, grouped or drafted." })}
    ${text("Model that groups them", "model", c.model, "A decision model, as provider/model. It picks a group and writes no text.", { required: true, placeholder: "provider/model" })}
    ${text("Most one grouping may cost, in dollars", "maxCostUsd", c.maxCostUsd, null, { required: true })}
    ${text("How sure it must be", "confidence", String(c.confidence), "Above 0.5, at most 1. Below it a question stays in no group.", { required: true })}
    ${ui.field({ label: "Let pi draft fixes", id: "zt-set-drafts", control: onOff("zt-set-drafts", "drafts", c.drafts), hint: "Each draft is a paid run you confirm. A project can opt out in its Settings." })}
    ${text("Model that drafts", "draftModel", c.draftModel, "provider/model, or a role such as role:strong.", { required: true })}
    ${text("Most one draft may cost, in dollars", "draftMaxCostUsd", c.drafts ? c.draftMaxCostUsd : "0.20", "At most 1.00.", { required: true })}
    ${ui.field({ label: "Its own provider keys", id: "zt-set-secrets", control: ui.textarea({ id: "zt-set-secrets", name: "secrets", type: "json", rows: 2, placeholder: '{"ANTHROPIC_API_KEY": "a reference your resolver reads"}' }), hint: `${c.keys.length === 0 ? "None: grouping uses this deployment's keys." : `Now ${c.keys.join(", ")}. What they point at is not shown.`} Leave it empty to keep that, or write the whole map as JSON. {} takes them out.` })}
    ${text("Secret profile that reads them", "secretsProfile", c.secretsProfile ?? "", "Only with keys of its own. Empty is the profile named default.")}`;
  return fold(ZERO_TOUCH_WORDS.settings, sub, guardedForm("zero-touch-settings", { fields, label: "Preview the change", kind: ["sm", "primary"] }), "zt-settings");
}

export function zeroTouchAsks(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  if (view?.role !== "operator") return wfCard({ title: ZERO_TOUCH_WORDS.asks, sub: "for operators", body: line(ZERO_TOUCH_WORDS.viewer) });
  const g = m.grouping;
  const unread = ["unavailable", "configuration-unavailable"].includes(g.state);
  const unreadText = g.state !== "configuration-unavailable"
    ? "Question groups could not be read. Reload to retry; missing assignments are not an empty group list."
    : g.configuration === "invalid"
      ? "The triggers file does not load, so the grouping configuration is not known. Fix the reviewed triggers file before starting a grouping job."
      : "Grouping configuration could not be read. Check the reviewed triggers file before starting a grouping job.";
  const rows = m.groups.map((x, i) => groupRow(m, x, i, view));
  const list = rows.length > 0 ? html`<ol class="wzt-qs">${rows}</ol>` : unread ? null : html`<p class="wf-say">${ZERO_TOUCH_WORDS.noGroups}</p>`;
  const sources = g.sources.length > 0 ? g.sources : m.ungroupedRunIds.map((runId) => ({ runId, status: "unassigned" }));
  const ungrouped = sources.length === 0 ? null : fold(`${plural(sources.length, "question")} in no group yet`, null, html`<ul class="wzt-src">${sources.slice(0, 20).map((x) => html`<li data-group-status="${x.status}">${link(x.runId)}<span>${ZERO_TOUCH_SOURCE_WORDS[x.status]}</span>${acts(view) && ["unassigned", "stale", "refused", "failed"].includes(x.status) ? guardedForm("zero-touch-group", { hidden: [["runId", x.runId]], label: "Group it", kind: ["sm", "paid"] }) : null}</li>`)}</ul>${sources.length > 20 ? line(`And ${sources.length - 20} more.`) : null}${line("A small paid job groups a question by its meaning. You name each group.")}`);
  const pending = g.enabled
    ? `${plural(g.pending, "grouping job")} pending; ${plural(g.unassigned, "question")} unassigned. Expired or unavailable context stays ungrouped.`
    : `No question is kept, so none is grouped or drafted from. Turn it on under ${ZERO_TOUCH_WORDS.settings}.`;
  return wfCard({
    title: ZERO_TOUCH_WORDS.asks,
    sub: "operators only",
    body: html`${g.partial || g.state === "partial" ? status("Question grouping is partial. Missing or unclassified sources are not evidence that a question stopped recurring.") : null}${unread ? status(unreadText) : null}${list}${ungrouped}${g.draftsUnread ? status("Whether pi drafted a fix for one of these could not be read. Reload to try again.") : null}${line(ZERO_TOUCH_WORDS.asksNote)}${line(ZERO_TOUCH_WORDS.draftFoot)}${line(pending)}${settingsForm(m, view)}`,
  });
}

// ---- Fixes and how they do -------------------------------------------------------------------------------------------------

/** How often it was asked in a span: `5 of 22 runs`, or that no run of the automation is known from then. */
const often = (count, runs) => (count === null || runs === null ? "not known" : runs === 0 ? "no run" : `${count} of ${plural(runs, "run")}`);
/** Whether too few runs came before a fix to compare with (issue #1652), once enough came after it. */
const fewBefore = (f) => f.subsequentRuns >= FIX_VERDICT_RUNS && f.beforeRuns !== null && f.beforeRuns < FIX_VERDICT_RUNS_BEFORE;
const onlyBefore = (f) => (f.beforeRuns === 0 ? "No run" : `Only ${plural(f.beforeRuns, "run")}`);
/** A fix's word (`fixVerdictOf`, by rate), its tone, and the sentence behind it. */
function verdict(f) {
  const rates = `It was asked in ${often(f.afterCount, f.subsequentRuns)}, against ${often(f.beforeCount, f.beforeRuns)} before.`;
  const said = f.undoneAt !== null ? "undone" : f.status;
  return {
    undone: { status: "idle", word: "Undone", bar: "idle", text: `Taken out ${date(f.undoneAt)} UTC, so nothing more is said of it.` },
    helping: { status: "ok", word: "Helping", bar: "ok", text: `${rates} That is at most half as often.` },
    worse: { status: "failed", word: "Worse", bar: "failed", text: `${rates} That is more often, so the fix does not help.` },
    "no-change": { status: "attention", word: "No change", bar: "attention", text: `${rates} That is not half as often, and not more.` },
    unknown: { status: "idle", icon: "clock", word: "Unknown", bar: "idle", text: "A part of the days before or after it is not covered, so its counts are not compared." },
    observing: { status: "idle", icon: "clock", word: "Observing", bar: "idle", text: f.subsequentRuns < FIX_VERDICT_RUNS ? `${f.subsequentRuns} of ${FIX_VERDICT_RUNS} runs so far. Nothing is said of it before that.` : fewBefore(f) ? `${onlyBefore(f)} came before it in the same time. It takes ${FIX_VERDICT_RUNS_BEFORE} to compare with.` : "It was asked in no run before it or after it, so there is nothing to compare yet." },
  }[said];
}
function beforeAfter(label, value, max, tone = "attention") {
  return html`<p class="wzt-ba"><span>${label}</span><svg class="${`pbar tone-${tone}`}" height="8" role="img" aria-label="${`${label}: ${value === null ? "not known" : value}`}"><rect class="pbar__bed" width="100%" height="8" rx="4"/>${value ? html`<rect class="pbar__fill" width="${`${ui.svgNum((value / max) * 100, 0, 100)}%`}" height="8" rx="4"/>` : null}</svg><b>${value ?? "?"}</b></p>`;
}
function fixRow(m, f, view) {
  const v = verdict(f);
  const max = Math.max(f.beforeCount ?? 0, f.afterCount ?? 0, 1);
  // A group's name is an operator's (the projection holds none for a viewer), so a viewer reads what kind of fix it was.
  const group = f.groupId === null ? null : m.groups.find((g) => g.id === f.groupId) ?? null;
  const what = f.reason ? `${f.reason} refusals` : group?.name ?? "A question runs kept asking";
  const where = f.triggerIndex === null ? "Trigger not known" : `Trigger ${f.triggerIndex + 1}`;
  const how = f.kind === "instructions" ? `${where}'s instructions gained a sentence` : "Configuration changed to address a refusal";
  const drafted = f.draftRun === null ? null : html` Drafted by run ${link(f.draftRun)}.`;
  // Offered where the fix does not help (issue #1314). It can be taken back at any time, from a fold where there is no reason to.
  const undo = acts(view) && f.kind === "instructions" && f.undoneAt === null ? guardedForm("zero-touch-undo", { hidden: [["fixId", f.id], ["days", m.windowDays, "int"]], label: "Undo", kind: ["sm"] }) : null;
  const offered = undo === null ? null : ["worse", "no-change"].includes(f.status) ? html`<div class="tk__acts">${undo}</div>` : fold("Undo this fix", null, undo);
  return html`<li><div class="wzt-q__h"><span><b>${what}</b><small>${how}, ${date(f.at)} UTC. The same ${span(f.spanMs)} before and after.${drafted}</small></span>${ui.badge(v.status, v.word, v.icon ? { icon: v.icon } : {})}</div>${beforeAfter("Before", f.beforeCount, max)}${beforeAfter("After", f.afterCount, max, v.bar)}${line(v.text)}${offered}</li>`;
}

export function zeroTouchFixed(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  // A change whose accounting did not finish and that no settle can commit (issue #987) is said as what it is: its file
  // does not show it, so nothing settles it, and "Reload to retry" was untrue of it. Nothing is promised of making the
  // change again: a settle commits such a row once its file shows it, whoever wrote that. One whose file does show it
  // waits for a settle (issue #1076), since the page's read no longer commits it: said with the action.
  // A change this host knows was not made, whose refusal Valkey did not take (issue #1072), waits for a settle too: it
  // closes the row, which is then never read as a fix, whatever bytes its file shows later. One action for both.
  const one = m.fixesOpen === 1;
  const ready = m.waiting.fixes;
  const refused = m.waiting.refused;
  const readyLine = ready > 0 ? status(`${plural(ready, "fix", "fixes")} ${ready === 1 ? "is" : "are"} waiting to be settled: ${ready === 1 ? "its change landed and its" : "their changes landed and their"} accounting did not finish. Until then ${ready === 1 ? "it is" : "they are"} not listed here.`) : null;
  const refusedLine = refused > 0 ? status(`${plural(refused, "change")} that ${refused === 1 ? "was" : "were"} not made ${refused === 1 ? "is" : "are"} waiting to be settled: ${refused === 1 ? "its" : "their"} accounting did not finish. A settle closes ${refused === 1 ? "it" : "them"}, and ${refused === 1 ? "it is" : "they are"} never listed as a fix.`) : null;
  const waitingFixes = readyLine || refusedLine ? html`${readyLine}${refusedLine}${settle(view)}` : null;
  const open = m.fixesOpen > 0
    ? html`${status(`Fix history is incomplete: the accounting of ${plural(m.fixesOpen, "change")} did not finish and ${one ? "its file does not show it" : "their files do not show them"}, so no settle records ${one ? "it" : "them"}.`)}${line(`Left alone, ${one ? "its record ends" : "their records end"} by ${one ? "itself" : "themselves"}${m.fixesOpenDays > 0 ? ` within ${plural(m.fixesOpenDays, "day")} of the attempt` : ""}. Missing changes are not evidence that no fix was made.`)}`
    : null;
  const incomplete = !m.fixesPartial ? null : waitingFixes || open ? html`${waitingFixes}${open}` : status("Fix history is incomplete. Reload to retry; missing changes are not evidence that no fix was made.");
  const list = m.fixes.length > 0 ? html`<ol class="wzt-fx">${m.fixes.map((f) => fixRow(m, f, view))}</ol>` : m.fixesPartial ? null : html`<p class="wf-say">${view.role === "agent" ? `Which fixes were made and how they do is ${LEFT_OUT_TEXT}.` : ZERO_TOUCH_WORDS.noFixes}</p>`;
  return wfCard({ title: ZERO_TOUCH_WORDS.fixed, sub: m.fixes.length > 0 ? String(m.fixes.length) : null, body: html`${incomplete}${list}` });
}

// ---- the page itself (issue #1713): a glance each ----------------------------------------------------------------------------------

/** The most lines of a list on the page; the rest are in its part. */
const FIRST = Object.freeze({ projects: 4, fixes: 3 });
const more = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const button = (href, label) => ui.btn({ kind: "sm", href, label });
const calledOf = (g) => g.called ?? (g.triggerIndex === null ? "its automation" : `trigger ${g.triggerIndex + 1}`);

/** The group that leads: one whose draft can be used now, else the one asked most. Groups that are fixed or not yet sorted never do. */
const leads = (m) => {
  const open = m.groups.filter((g) => g.status === "open").sort((a, b) => b.count - a.count);
  return open.find((g) => g.draft?.state === "drafted" && g.draft.unusable === null) ?? open[0] ?? null;
};

/** `p-wzc-ask`: the question that came most, what pi wrote for it, and the one thing to do next. */
export function zeroTouchAsk(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  const title = "The question they keep asking";
  if (view?.role !== "operator") return wfCard({ title, sub: "for operators", body: line("What runs ask is theirs to read. The numbers are below.") });
  const all = more("#p-wzc-asks", "All questions");
  if (["unavailable", "configuration-unavailable"].includes(m.grouping.state)) return wfCard({ title, end: more("#p-wzc-asks", "Why"), body: status("Which question they ask most could not be read.") });
  const g = leads(m);
  if (g === null) {
    // A question in no group yet was not compared with another, so nothing is said of how often it came.
    const loose = m.grouping.sources.length > 0 ? m.grouping.sources.length : m.ungroupedRunIds.length;
    const none = !m.grouping.enabled ? "No question is kept, so none can be found." : loose > 0 ? `${plural(loose, "question")} ${loose === 1 ? "is" : "are"} in no group yet, so whether one keeps coming is not known.`
      : m.grouping.partial || m.grouping.state === "partial" ? "The questions were read in part, so whether one keeps coming is not known." : "No question came up more than once that is not fixed.";
    return wfCard({ title, end: all, body: html`${line(none)}${m.grouping.enabled || !acts(view) ? null : html`<div class="tk__acts">${button("#zt-settings", "Keep the questions runs ask")}</div>`}` });
  }
  const others = m.groups.filter((x) => x.status === "open").length - 1;
  const d = g.draft;
  const ready = d?.state === "drafted" && d.unusable === null;
  const who = `${plural(g.count, "run")}${g.repo ?? g.project ? ` of ${g.repo ?? g.project}` : ""} asked it.`;
  const body = !ready
    ? html`<p class="kn-w">${who}</p>${draftPart(g, 0, view)}`
    : html`<p class="kn-w">${who} pi wrote one line for the instructions of ${calledOf(g)}:</p><blockquote class="kn-b">${d.sentence}</blockquote>${g.trial === null ? null : html`<p class="kn-w">Tried on kept runs: ${trialText(g.trial)}</p>`}${!acts(view) || !g.runIds[0] || g.triggerIndex === null ? null : html`<div class="tk__acts">${guardedForm("zero-touch-instruction", { hidden: [["runId", g.runIds[0]], ["groupId", g.id], ["index", g.triggerIndex, "int"], ["draft", d.id], ["sentence", d.sentence]], label: "Add to instructions", kind: ["sm", "answer"] })}${button("#p-wzc-asks", "Edit first")}${g.trialArgv === null ? null : button("#p-wzc-asks", ZERO_TOUCH_WORDS.tryOn)}</div>`}`;
  return wfCard({ title, end: others > 0 ? more("#p-wzc-asks", `${others} more ${others === 1 ? "question" : "questions"}`) : all, body: html`<p class="pg-say">${g.name ?? "Similar questions, not named yet"}</p>${m.grouping.draftsUnread && d === null ? line("Whether pi drafted a fix for it could not be read, so look there before you ask for one.") : null}${body}` });
}

/** `p-wzc-score`: the share of runs that needed a person, by week, against the goal. */
export function zeroTouchScore(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  const t = m.totals;
  const known = t.runs > 0 && Number.isFinite(t.rate);
  const values = m.trend.map((r) => (r.partial ? null : r.rate));
  const only = view?.query?.scope ? "One repository" : view?.query?.project ? (view.query.project === "~" ? "Runs in no project" : view.query.project) : null;
  const now = known ? pct(t.rate) : "not known";
  const before = t.previousRate === null ? null : `${pct(t.previousRate)} before`;
  const drawn = sparkDrawn(values) ? sparkList([{ href: "#p-wzc-nums", title: "Runs that needed one", values, now, before, says: pct }], { one: true }) : html`<p class="wk__tot"><span><b>${now}</b> needed one</span>${before === null ? null : html`<span>${before}</span>`}</p>`;
  const waits = m.waiting.touches;
  const notes = [
    only === null ? null : line(html`${only} only. ${more(pageHref(m), "Every project")}`),
    m.coverage.partial ? line("Not all of these days are counted.") : null,
    waits > 0 ? line(html`${plural(waits, "action")} ${waits === 1 ? "is" : "are"} not counted yet. ${more("#p-wzc-nums", acts(view) ? "Settle" : "Why")}`) : null,
  ];
  return wfCard({ title: "How often a run needed a person", end: windowSeg(m, view), body: html`${t.runs === 0 ? line(ZERO_TOUCH_WORDS.empty) : html`${drawn}<p class="rn-p"><b>${t.touched}</b> of ${plural(t.runs, "run")}, and the goal is under ${GOAL}%</p>`}${notes}<a class="cl-more" href="#p-wzc-nums">Every number</a>` });
}

/** What a fix was for, by its reader: a question's name is an operator's. */
const fixedWhat = (m, f) => (f.reason ? `${f.reason} refusals` : m.groups.find((g) => g.id === f.groupId)?.name ?? "A question runs kept asking");
/** `p-wzc-fix`: how often each of the newest fixes was asked before and after, and Undo of the last one. */
export function zeroTouchFix(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  const title = "Did the last fixes help?";
  const end = more("#p-wzc-fixed", "In full");
  const made = m.fixes.filter((f) => f.undoneAt === null).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const gap = m.fixesPartial ? line("Not every fix is listed.") : null;
  if (made.length === 0) return wfCard({ title, end, body: view?.role === "agent" ? line(`Which fixes were made is ${LEFT_OUT_TEXT}.`) : gap ?? line(m.fixes.length > 0 ? "No fix is in use: each one was undone." : "No fix is made yet.") });
  const said = { helping: "It helps", worse: "It is asked more often", "no-change": "No change", unknown: "Not known in full" };
  const row = (f) => {
    const word = f.status === "observing" ? (fewBefore(f) ? `${onlyBefore(f)} before it` : `${plural(f.subsequentRuns, "run")} since`) : said[f.status];
    const tone = f.status === "helping" ? "ok" : ["worse", "no-change"].includes(f.status) ? "no" : null;
    return html`<li><a href="#p-wzc-fixed"><span>${fixedWhat(m, f)}<small>since ${date(f.at)}. ${word}</small></span><span class="fx"><span class="sr">asked before</span><i>${f.beforeCount ?? "?"}</i>${ui.icon("chev-r", { size: "sm" })}<span class="sr">and after</span><i${tone === null ? null : html` class="fx--${tone}"`}>${f.afterCount ?? "?"}</i></span></a></li>`;
  };
  const last = acts(view) ? made.find((f) => f.kind === "instructions") ?? null : null;
  return wfCard({ title, sub: "times asked, before and after", end, body: html`<ul class="cl cl--say">${made.slice(0, FIRST.fixes).map(row)}</ul>${gap}${last === null ? null : html`<div class="tk__acts">${guardedForm("zero-touch-undo", { hidden: [["fixId", last.id], ["days", m.windowDays, "int"]], label: last === made[0] ? "Undo the last one" : "Undo the last instruction", kind: ["sm"] })}</div>${last === made[0] ? null : line(`It takes back the line for “${fixedWhat(m, last)}”.`)}`}` });
}

/** `p-wzc-proj`: each project's share of runs that needed a person, the highest first. A name narrows the page to it. */
export function zeroTouchProj(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  const rows = [...m.projects].sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));
  const most = Math.max(1, ...rows.map((p) => p.rate ?? 0));
  const small = (p) => (p.rate === null ? "too few runs" : p.rate < GOAL ? "under the goal" : Number.isFinite(p.deltaPoints) ? change(p.deltaPoints) : null);
  const drawn = rows.slice(0, FIRST.projects).map((p) => ({
    href: p.project === null ? "#p-wzc-projs" : pageHref(m, { project: p.project }), name: html`<span class="wf-ptag${projectSlot(p.project, view?.data) === null ? "" : ` wf-ptag--${projectSlot(p.project, view?.data)}`}">${p.name}</span>`,
    small: small(p), share: p.rate === null ? null : p.rate / most, value: p.rate === null ? "?" : pct(p.rate), tone: p.rate === null ? null : p.rate < GOAL ? "ok" : p.rate >= HIGH ? "bad" : null,
  }));
  return wfCard({ title: ZERO_TOUCH_WORDS.projects, end: rows.length === 0 ? null : more("#p-wzc-projs", rows.length > FIRST.projects ? `All ${rows.length}` : "In full"), body: rows.length === 0 ? line(ZERO_TOUCH_WORDS.empty) : barList(drawn, { label: "Share of runs that needed a person, by project" }) });
}

/** `p-wzc-why`: what a person did, the most often first. Each opens what counts and what lowers it. */
export function zeroTouchWhy(view) {
  const m = model(view);
  if (m.state !== "ready") return html``;
  const rows = causeCounts(m.causes).filter((c) => c.count > 0).sort((a, b) => b.count - a.count);
  const most = Math.max(1, ...rows.map((c) => c.count));
  return wfCard({ title: "Why they needed one", end: more("#p-wzc-rules", "What counts"), body: rows.length === 0 ? line(m.totals.runs === 0 ? ZERO_TOUCH_WORDS.empty : m.waiting.touches > 0 ? `None is counted yet: ${plural(m.waiting.touches, "action")} ${m.waiting.touches === 1 ? "waits" : "wait"} to be settled.` : m.coverage.partial ? "None is known: not all of these days are counted." : "No run needed a person.") : barList(rows.map((c) => ({ href: "#p-wzc-rules", name: c.label, small: null, share: c.count / most, value: String(c.count), tone: c.cause === "question-answer" ? "you" : null })), { label: "What a person did" }) });
}

export const ZERO_TOUCH_PANELS = Object.freeze([
  ["p-wzc-ask", zeroTouchAsk], ["p-wzc-score", zeroTouchScore], ["p-wzc-fix", zeroTouchFix], ["p-wzc-proj", zeroTouchProj], ["p-wzc-why", zeroTouchWhy],
  ["p-wzc-nums", zeroTouchNumbers], ["p-wzc-asks", zeroTouchAsks], ["p-wzc-projs", zeroTouchProjects], ["p-wzc-fixed", zeroTouchFixed], ["p-wzc-rules", zeroTouchRules],
]);
