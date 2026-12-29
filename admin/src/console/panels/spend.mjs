/**
 * System, Spend (issues #1361 and #1716, the WorkSpendCalm card): what was paid, what plans carried, and what it delivered. Its
 * other views are `spend-split.mjs`, `spend-breakdown.mjs` and `capacity-pulse.mjs`, and what they share is `spend-parts.mjs`.
 *
 * Every amount is `spendNumbers`' (admin/src/spend-view.mjs), which `GET /api/spend` gives too.
 */
import { NO_PLAN_REPORTED, PLAN_MAY_BE_MISSING, planWindowSummary } from "../../pool-cost-words.mjs";
import { FILE_WORDS } from "../../file-case.mjs";
import { newerSkippedSentence } from "../../newer-release.mjs";
import { capitalised } from "../../words.mjs";
import { BY_HAND, BY_HAND_EACH, WINDOW_WORDS } from "../../counter-restore.mjs";
import { hrefOf } from "../addresses.mjs";
import { html, trustedRenderer as raw } from "../html.mjs";
import * as ui from "../kit.mjs";
import * as capacity from "./capacity-pulse.mjs";
import * as room from "./capacity-front.mjs";
import { canAct, plural, shownPath } from "./common.mjs";
import { loginsDrawn, loginsOf, planOf } from "./logins.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import * as breakdown from "./spend-breakdown.mjs";
import { creditRan, creditRowsShort, creditRunsWord, creditShort, creditStat, creditText, loginRuns, spendCreditAll } from "./spend-credit.mjs";
import * as front from "./spend-front.mjs";
import * as split from "./spend-split.mjs";
import { noRun, NOT_KNOWN, RANGE_WORDS, SPEND_VIEWS, WHATIF_FLOW_RE, acts, box, card, compact, coverageNote, creditOf, dayName, dayOf, dayWords, daysChart, deliveredNote, evidenceCells, facts, field, fold, insightsFullPaths, key, link, listText, marked, mergedKey, modelParts, moneyRows, note, numbersOf, offPlans, paidText, payload, pick, ptag, rangeOf, rangeSaid, rangeShort, runsWord, say, send, stateTiles, stats, table, usd, when, whole, wholeTime } from "./spend-parts.mjs";

export { RANGE_WORDS, SPEND_VIEWS, spendTabs, spendTabsRow } from "./spend-parts.mjs";
export { SPLIT_EVIDENCE_WHY_WORDS } from "./spend-split.mjs";

/** For how many running jobs money is held; "how many is not known" where the machines could not be read (#962), never 0. */
export const heldLabel = (jobs) => (whole(jobs) === null ? "Held for running jobs, how many is not known" : `Held for ${plural(jobs, "running job")}`);
export const HELD_PART_TEXT = "Not every machine answered, so what their jobs hold is not known and is not in this.";
/** What a dollar limit counts (#1008): said wherever limits and plans are seen together. */
export const BILLED_ONLY_TEXT = "Limits count what is billed. A run on a plan is billed nothing, so no dollar limit counts it, unless the plan's paid extra use is on.";
/** The same of a credit (issue #1606), said only where a run was paid by one. */
export const CREDIT_NO_LIMIT_TEXT = "No dollar limit here counts what a plan's included credit paid: that has its own amount.";

// ---- the numbers at the top ---------------------------------------------------------------------------------------------------

/** What one merged change cost, in words: the mean over those with a known cost, and how many have none. Never "≥" for those, nor where runs of the range are missing: what is not known may have cost less than the mean. */
export function perMergedText(d) {
  if (d === null || d.state !== "ready") return NOT_KNOWN;
  if (d.costPerMergedMicros === null) return d.merged === 0 ? "nothing merged" : "cost not known";
  return `${usd(d.costPerMergedMicros)}${d.creditPerMergedMicros > 0 ? ` and ${creditOf(d.creditPerMergedMicros)}` : ""} each${d.costInPart ? ", in part" : ""}${d.costUnknown > 0 ? `, ${d.costUnknown} of ${d.merged} with no known cost` : ""}`;
}
const DELIVERED_WHY = Object.freeze({ off: "no run's work is followed here", "not-started": "no worker follows its runs' work yet", unavailable: "could not be read", unread: "could not be read" });
const mergedCount = (d) => (d === null || d.state !== "ready" ? NOT_KNOWN : `${d.partial ? "≥" : ""}${d.merged}`);

/** The number, opening the runs behind what was delivered: Outcomes over the same days where it has them, else the next longer it has. */
const OUTCOMES_DAYS_OF = Object.freeze({ "24h": "7", "7d": "7", "30d": "30", "90d": "90", mtd: "30" });
const outcomesLink = (v, d) => (d?.state !== "ready" ? mergedCount(d) : html`<a class="link" href="${hrefOf("outcomes", { days: OUTCOMES_DAYS_OF[rangeOf(v)], ...(typeof v.query?.project === "string" ? { project: v.query.project } : {}) })}">${mergedCount(d)}</a>`);

/** `p-wspc-each`: the page's numbers with what each of them leaves out, then every day, and the same in words. */
export function spendEach(v) {
  const n = numbersOf(v);
  const { today, week, delivered: d, paid } = n;
  const short = rangeShort(v), title = "Each day in numbers";
  const cap = today === null ? "could not be read" : today.capMicros > 0 ? `of ${usd(today.capMicros)}${today.heldMicros > 0 ? `, ${usd(today.heldMicros)} of it held` : ""}` : today.capRead ? "no daily cap" : "the counter could not be read";
  const weekly = week?.capMicros > 0 && week.usedMicros !== null ? `${usd(week.usedMicros)} of ${usd(week.capMicros)} this week` : null;
  const top = html`${stats([
    ["Paid today", marked(today?.usedMicros ?? null, today ?? {}), cap],
    [`Paid, ${short}`, paid === null ? NOT_KNOWN : paidText(paid), paid === null ? "the run records could not be read" : paid.notPriced > 0 ? `${plural(paid.notPriced, "run")} could not be priced` : weekly ?? runsWord(paid.runs)],
    [`Merged, ${short}`, outcomesLink(v, d), d === null || d.state !== "ready" ? DELIVERED_WHY[d?.state] ?? DELIVERED_WHY.unread : perMergedText(d), d?.state === "ready" && d.merged > 0 ? "ok" : null],
    [`On plans, ${short}`, paid === null ? NOT_KNOWN : runsWord(paid.planRuns), paid === null ? "the run records could not be read" : paid.runs === 0 ? null : paid.planRuns === 0 ? offPlans(n) : `${listText(paid)} at list price, not paid`],
    creditStat(v),
  ].filter(Boolean))}${front.spendFaults(v, { never: neverOf(v, numbersOf(v).lostCounters.length) })}${loginRuns(v)}${coverageNote(v, { plansSaid: front.plansFault(v) !== null })}${d?.state === "ready" ? deliveredNote(d) : null}`;
  if (n.days === null) return card(title, html`${top}${say("The run records could not be read, so no day is drawn.")}`);
  const own = n.project === null || n.today?.ofProject === true;
  return card(title, html`${top}${daysChart(n.days, { capMicros: own && n.today?.capMicros > 0 ? n.today.capMicros : null, label: "Paid and merged by day" })}${key(["sp-k", "Paid"], ["sp-k sp-k--held", "Held for jobs that run now"], mergedKey(n.days))}${facts([...n.days].reverse().map((d) => [dayName(d.date), dayWords(d)]))}${note("Dollars billed, by UTC day. A run on a plan bills nothing and is not in a bar.")}${note(`≥ means at least this much, ~ means estimated.${rangeOf(v) === "mtd" ? "" : " The first day counts from the hour the range begins."}`)}`);
}
export const spendPaid = (v) => front.spendPaidDays(v, { merged: outcomesLink(v, numbersOf(v).delivered) });

// ---- every cap ----------------------------------------------------------------------------------------------------------------

const WHEN_WORDS = Object.freeze({ day: "today", week: "this week", month: "this month" });
/** One limit: its name, what it is of, its bar, and the amounts. Full and the tick are said in words too; `at` is `[name, words]` of it on the first screen. */
function capRow({ name, small, used, cap, money = true, hold = null, shut = false, at = [name, small], scope = null, dollars = false }) {
  const say_ = money ? usd : compact;
  const known = whole(used) !== null && cap > 0;
  // A dollar window is full where the reader says the next job no longer fits, which is before its amount reaches the cap.
  const full = known && (shut || used >= cap);
  const held = known && !full && hold !== null && (100 * used) / cap >= hold;
  const draw = (called, of) => {
    const words = [of, full ? "full, so no new job starts" : held ? `over ${hold}%, so no new job starts` : hold !== null ? `new starts stop at ${hold}%` : null].filter(Boolean).join("; ");
    return html`<div class="meterrow"><span class="meterrow__l">${called}<small>${words}</small></span>${ui.meter({ value: known ? used : 0, max: cap > 0 ? cap : 1, label: `${called}, ${words}: ${known ? `${say_(used)} of ${say_(cap)}` : NOT_KNOWN}`, status: !known ? "idle" : full ? "failed" : held ? "attention" : "ok", hold, height: 10 })}<span class="meterrow__v">${known ? say_(used) : NOT_KNOWN} <span>/ ${say_(cap)}</span></span></div>`;
  };
  return { row: draw(name, small), short: draw(...at), stops: full || held, scope, dollars };
}
/** Why an amount is not known, by its cause (#988): the counters, the settings file, a cap that does not parse, or the limits file. */
export function capsTroubleText(b, dollar) {
  const causes = [
    b.unreachable || dollar.countersUnreachable ? "the counters could not be read" : null,
    b.settingsInvalid || dollar.settingsInvalid ? `the settings file ${FILE_WORDS[b.settingsCase] ?? FILE_WORDS.refused}` : null,
    dollar.invalid?.length ? "a dollar cap in the settings does not parse" : null,
    dollar.limits?.invalid || b.scopedInvalid ? `the limits file ${FILE_WORDS.refused}` : null,
  ].filter(Boolean);
  return causes.length === 0 ? null : `${capitalised(causes.join(", and "))}. An amount that is not known is not zero.`;
}
/** What a limit is of, for a person: a project's id, a repository, a model, or a folder's last part. */
function scopeName(v, name) {
  const text = String(name ?? "");
  const folder = /^(folder:|local:|(?=[/~]))/.exec(text);
  if (folder) return insightsFullPaths(v) ? text.slice(folder[0].length) : shownPath(text.slice(folder[0].length));
  return text.replace(/^(project|repo|repository|model):/, "");
}
const restoreForm = (window, label, kind = "primary") => ui.actForm({ action: "dollar-counter-restore", hidden: [["window", window]], label, kind: [kind], icon: "rerun" });

/**
 * Why this page cannot put a lost counter back, or `counters` of them, or null: an always-on automation pays from the same counters and writes no run
 * record. `why` is the whole of it, `way` what a person does instead, and `brief` the first screen's: who it is, with the rest behind its line.
 */
export function noRestore(holders, counters = 1) {
  if (!Array.isArray(holders) || holders.length === 0) return null;
  const [first] = holders;
  const more = holders.length - 1, them = counters > 1 ? "them" : "it";
  const who = `This page cannot put ${them} back: ${first.name} on ${first.worker}${more > 0 ? ` and ${more} more are` : " is"} always on`;
  return { brief: `${who}.`, why: `${who} and ${more > 0 ? "pay" : "pays"} from ${them} without a record.`, way: `${counters > 1 ? BY_HAND_EACH : BY_HAND}.` };
}
const EVERYTHING = Object.freeze({ day: ["Today", "everything"], week: ["This week", "since Monday"], month: ["This month", "everything"] });
const A_WINDOW = Object.freeze({ day: "a day", week: "a week", month: "a month" });
/** Every limit as a row of this page: `{ rows, trouble }`, `rows` null where the settings or the counters were not read. */
export function limitRows(v) {
  const b = payload(v).budget;
  if (!b) return { rows: null, trouble: null };
  const dollar = b.dollars ?? {};
  const project = (name) => /^project:(.+)$/.exec(String(name ?? ""))?.[1] ?? null;
  const rows = [
    ...(Array.isArray(dollar.windows) ? dollar.windows : []).map((d) => {
      const at = { used: d.counterMicros, cap: d.capMicros, shut: d.full === true, dollars: true };
      if (d.ledger === "deployment") return capRow({ ...at, name: `Paid ${WHEN_WORDS[d.window]}`, small: "this deployment", at: EVERYTHING[d.window] });
      const name = scopeName(v, d.name ?? d.ledger);
      return capRow({ ...at, name, small: `its own limit, ${WHEN_WORDS[d.window]}`, at: [`${name}, ${A_WINDOW[d.window]}`, "its own"], scope: project(d.name) });
    }),
    ...["day", "week", "month"].flatMap((w) => (b[w]?.cap ? [capRow({ name: `Jobs ${WHEN_WORDS[w]}`, small: null, used: b[w].reserved ?? b[w].spent ?? b[w].used, cap: b[w].cap, money: false, hold: b.softHoldPct ?? null })] : [])),
    ...(b.tokens?.cap ? [capRow({ name: "Tokens today", small: null, used: b.tokens.spent, cap: b.tokens.cap, money: false })] : []),
    ...(b.scoped ?? []).flatMap((r) => ["day", "week", "month"].flatMap((w) => (r[w]?.cap ? [capRow({ name: scopeName(v, r.scope), small: `its own jobs, ${WHEN_WORDS[w]}`, used: r[w].used, cap: r[w].cap, money: false, scope: project(r.scope) })] : []))),
  ];
  return { rows, trouble: capsTroubleText(b, dollar) };
}
export const spendLimits = (v) => front.spendLimits(v, limitRows(v));
/** Why an operator cannot put a lost counter back from here, or null where they can or are none. */
const neverOf = (v, counters = 1) => (canAct(v) ? noRestore(payload(v).restoreHeldBy, counters) : null);
export const spendState = (v) => front.spendState(v, { never: neverOf(v, numbersOf(v).lostCounters.length), restore: (window, label = "Put it back") => (canAct(v) && neverOf(v) === null ? restoreForm(window, label) : null) });
/** The deployment's counters a person may ask the machines to add up again: one that is known to be lost has its button on top. */
const restorable = (v) => (canAct(v) ? (payload(v).budget?.dollars?.windows ?? []).filter((d) => d.ledger === "deployment" && !numbersOf(v).lostCounters.some((l) => l.window === d.window)).map((d) => d.window) : []);
export function spendRestore(v) {
  const again = restorable(v), never = neverOf(v);
  if (again.length === 0) return html``;
  return card("If Valkey lost its history", never === null ? html`${say("After a flush or a restore Valkey no longer knows what was spent, and a cap opens again. Each machine's worker adds up its own runs, and you see the sum before anything is written. A counter is only ever raised.")}${acts(again.map((w) => restoreForm(w, `Check ${WINDOW_WORDS[w].its} counter`, "sm")))}` : say(`After a flush or a restore Valkey no longer knows what was spent, and a cap opens again. ${never.why} ${never.way}`));
}
export function spendCaps(v) {
  const { rows, trouble } = limitRows(v), title = "Every limit";
  if (rows === null) return card(title, say("The settings or the counters could not be read, so nothing is said of any cap."));
  const dollars = rows.some((r) => r.dollars);
  return card(title, html`${trouble === null ? null : note(trouble)}${rows.length === 0 ? say(trouble === null ? "No cap is set, so nothing holds a job back." : "No cap can be drawn.") : rows.map((r) => r.row)}${rows.length === 0 ? null : note("Money held for running jobs counts. At full another job waits; nothing that runs is stopped.")}${dollars && numbersOf(v).paid?.planRuns > 0 ? note(BILLED_ONLY_TEXT) : null}${dollars && creditRan(numbersOf(v)) ? note(CREDIT_NO_LIMIT_TEXT) : null}`, { end: v.role === "operator" ? html`<a class="link" href="${hrefOf("settings-defaults")}#p-wdfc-xall">Edit caps</a>` : null });
}

// ---- plans, and what a dashboard reads -----------------------------------------------------------------------------------------

const PLAN_WINDOWS = Object.freeze({ "five-hour": "5 hours", "seven-day": "week", monthly: "month", other: "another window" });
/**
 * Each plan's own windows, as its provider last said them, a row each: `{ rows: [{ used, html, row }], stopped, none, part }`, or null where nobody
 * read them. `html` is the row of the first screen and `row` the one with when it resets, `stopped` what is said of a plan that has no window or
 * cannot run, `none` why there is no plan at all. A plan is never added to what was paid.
 */
export function planRows(v) {
  const m = v.role !== "agent" && v.data?.subscriptionAuth ? loginsOf(v) : null, view = m?.auth ?? null;
  if (view === null || view.unread || view.state !== "ready") return null;
  const plans = loginsDrawn(m), stopped = [], rows = [];
  for (const c of plans) {
    const name = planOf(m, c);
    const windows = (c.quota?.windows ?? []).filter((w) => w.scope === "account" && Number.isFinite(w.usedPercent));
    const state = planWindowSummary(c);
    if (windows.length === 0 || /signing in|disconnected|unavailable|uncertain/.test(state)) stopped.push(html`<b>${name}</b>: ${state}.`);
    for (const w of windows) {
      const small = [w.state === "exhausted" ? "used up" : null, w.resetAt === null ? null : html`resets ${wholeTime(w.resetAt)}`, c.quota.fresh ? null : html`last read ${when(c.quota.observedAt)}`].filter(Boolean);
      const label = `${name}, ${PLAN_WINDOWS[w.window]}`;
      // The reserve is the percent used at which the worker holds new starts (`quotaReserveBlock`), not what it keeps free.
      const hold = Number.isInteger(c.reservePercent) ? c.reservePercent : null;
      const draw = (called, words) => html`<div class="meterrow"><span class="meterrow__l">${called}<small>${words}</small></span>${ui.meter({ value: Math.round(w.usedPercent), max: 100, label, status: w.state === "exhausted" ? "failed" : hold !== null && w.usedPercent >= hold ? "attention" : "ok", hold, height: 10 })}<span class="meterrow__v">${Math.round(w.usedPercent)}% <span>/ 100%</span></span></div>`;
      rows.push({ used: w.state === "exhausted" ? 101 : w.usedPercent, html: draw(name, [PLAN_WINDOWS[w.window], w.state === "exhausted" ? "used up" : null, c.quota.fresh ? null : "read a while ago"].filter(Boolean).join(", ")), row: draw(label, html`${small.map((s, i) => html`${i > 0 ? "; " : null}${s}`)}`) });
    }
  }
  return { rows, stopped, none: plans.length > 0 ? null : view.partial ? PLAN_MAY_BE_MISSING : view.silent ? NO_PLAN_REPORTED : "No plan is signed in, so every run is paid by its key.", part: view.partial === true && plans.length > 0 };
}
export const spendOnPlans = (v) => front.spendOnPlans(v, { plans: planRows(v), credits: creditRowsShort(v) });
/** `p-wspc-planall`: every window of every plan, with when it resets and when it was read. */
export function spendPlans(v) {
  const end = html`<a class="link" href="${hrefOf("models")}">Models</a>`, title = "Every plan";
  // An agent's page load asks for neither the plans nor the metrics file, which is no failed read.
  if (v.role === "agent") return card(title, say(`What the plans have left is ${LEFT_OUT_TEXT}. Models shows each plan.`), { end });
  const plans = planRows(v);
  if (plans === null) return card(title, say("What the plans and the credit they include have left could not be read."), { end });
  return card(title, html`${plans.none === null ? null : say(plans.none)}${plans.rows.map((r) => r.row)}${plans.stopped.map((l) => note(l))}${plans.part ? note(PLAN_MAY_BE_MISSING) : null}${plans.rows.length + plans.stopped.length === 0 ? null : note("Each plan in its own unit, never added to what was paid.")}`, { end });
}

/**
 * What the metrics file holds, a line of words for the metrics it stands for. The names are here for the test that holds them against
 * what `metricsOf` prints: a line of words nobody prints, or a metric no line names, is a page that says something untrue of a file.
 */
export const METRICS_HELD = Object.freeze([
  ["Runs", "how many ended, by skill, project and outcome, and by reason, and how long they took, over 24 hours and 7 days", ["runs", "runs_by_reason", "run_seconds"]],
  ["Money", "settled today, this week and this month, by project and model; the list price of what plans carried; the caps", ["settled_usd", "notional_usd", "cap_usd"]],
  ["Logins", "how many runs each one's plan and its included credit paid for, over 24 hours and 7 days; what a credit paid today, this week and this month, and what is spent, set aside and left of it now", ["login_runs", "credit_settled_usd", "credit_usd"]],
  ["Merged", "pull requests merged, closed and open, and what one merged change cost, over 7 and 30 days", ["pull_requests", "cost_per_merged_pr_usd", "credit_per_merged_pr_usd"]],
  ["Queues", "what waits, runs, is delayed, failed or paused, and how long a first attempt waited for a slot", ["queue_jobs", "queue_wait_seconds"]],
  ["Machines", "how many are online, and how long ago each was last seen", ["hosts_online", "host_beat_age_seconds"]],
  ["Zero touch", "the share a person had to touch, the runs that wait for a person and the hours they waited, over 7 and 30 days", ["touch_rate", "parked_runs", "waiting_hours"]],
]);
export function spendExport(v) {
  const m = v.data?.metricsFile ?? null;
  const operator = canAct(v);
  const every = m?.everyMin === 1 ? "every minute" : `every ${m?.everyMin} minutes`;
  const state = m === null ? `Whether the metrics file is written here is ${v.role === "agent" ? LEFT_OUT_TEXT : "not known"}.`
    : m.foreign ? `${m.host} has a timer of that name that pi-dispatch did not make, so it is left alone.`
      : m.state === "off" ? html`The metrics file for Prometheus is off on ${m.host}. While it is on it is written every minute.${m.writtenMs === null ? null : html` Last written ${when(m.writtenMs)}.`}`
        : m.state === "waiting" ? `The metrics file for Prometheus is on, on ${m.host}, and not written yet. It is written ${every}.`
          : m.state === "late" ? html`The metrics file could not be written: ${m.host} writes it ${every}, and it was last written ${wholeTime(m.writtenMs)}.`
            : html`The metrics file for Prometheus is written on ${m.host} ${every}, last ${when(m.writtenMs)}.`;
  const address = `/api/spend?range=${rangeOf(v)}${v.query?.project ? `&project=${v.query.project}` : ""}`;
  return card("For your dashboards", html`${say("Spend, Zero touch and Outcomes as JSON, for a browser that is signed in. No route takes a token in a header.")}<div class="cmd"><code>${address}</code><button class="btn btn--sm" type="button" data-copy hidden>Copy the address</button></div>${m?.state === "late" ? ui.banner({ status: "attention", sm: true, title: "The metrics file is old", body: state }) : say(state)}${operator && m !== null && !m.foreign ? acts(ui.switchHtml({ action: "host-metrics-timer", hidden: m.on ? [["host", m.host], ["on", "0"]] : [["host", m.host], ["on", "1"], ["everyMin", "1"]], on: m.on, label: "Write the metrics file" })) : null}${fold("What they hold", html`${facts([
    ["/api/spend", "range=24h, 7d, 30d, 90d or mtd, and project"], ["/api/zero-touch", "range=7, 30 or 90, and project"], ["/api/outcomes", "range=7, 30 or 90, and project"], ["For a viewer or an agent token's sign-in", "the same numbers, without question groups"],
  ])}${operator ? note(html`The metrics file is <span class="code">metrics/pi-dispatch.prom</span> in the deployment's folder. These are in it.`) : note("These are in the metrics file.")}${facts(METRICS_HELD.map(([name, words]) => [name, words]))}${note(html`Where something could not be read, its numbers are left out and <span class="code">pidispatch_evidence_complete</span> is 0, never a zero in their place.`)}`)}`);
}

// ---- what each project got for it ------------------------------------------------------------------------------------------------

export function spendProjects(v) {
  const n = numbersOf(v);
  const a = payload(v).allocation ?? {};
  const allocations = a.state?.allocations ?? {};
  const end = html`<a class="link" href="${link(v, hrefOf("insights-budget-split"))}">Budget split</a>`;
  const ids = [...new Set([...(payload(v).projects ?? []).map((p) => p.id), ...(n.byProject ?? []).map((r) => r.project)])].filter((id) => n.project === null || id === n.project);
  if (ids.length === 0) return card("By project", html`${say("No project is set up, so nothing is split by one.")}${v.role === "operator" ? acts(ui.btn({ label: "Projects", href: hrefOf("projects"), kind: "sm" })) : null}`, { end });
  const read = n.byProject !== null;
  const rowOf = (id) => n.byProject?.find((r) => r.project === id);
  const rows = ids.sort((x, y) => (rowOf(y)?.paidMicros ?? -1) - (rowOf(x)?.paidMicros ?? -1)).map((id) => {
    const got = evidenceCells(n.snapshot?.projects?.[id]);
    const mine = rowOf(id);
    return [ptag(v, id), !read ? NOT_KNOWN : mine === undefined ? marked(0, { atLeast: n.gaps }) : paidText(mine), id === null ? "" : Number.isSafeInteger(allocations[id]) ? usd(allocations[id]) : a.kind === "unreachable" || a.unreachable ? NOT_KNOWN : "no share", ...(id === null ? ["", "", "", ""] : [got.merged, got.each, got.lanes, got.cost])];
  });
  const window = { day: "a day", week: "a week", month: "a month" }[a.window] ?? null;
  const from = n.snapshot === null ? "What was merged, the roadmap and an item's cost come from the portfolio job's last snapshot, and there is none this console can read." : html`What was merged, the roadmap and an item's cost are what the last snapshot gave the portfolio job, ${when(n.snapshot.at)}.`;
  return card("By project", html`${table("Spend by project", ["Project", [`Paid, ${rangeShort(v)}`, "num"], [`Allocated${window === null ? "" : ` ${window}`}`, "num"], ["Merged, 30 days", "num"], ["Paid for each", "num"], "On the roadmap", "Its cost, measured"], rows)}${note(from)}`, { sub: "what the budget split saw", end });
}

// ---- today, sizes, skills and models ------------------------------------------------------------------------------------------------

export function spendToday(v) {
  const s = payload(v).spend;
  const t = s?.today;
  const n = numbersOf(v);
  if (!t) return card("Today", say("Today's numbers could not be read."));
  const capped = t.counterConfigured === true || t.capMicros > 0;
  const avg = s.average;
  // What ended runs paid is the bar's own amount where both are about the same runs. What the limits were charged may be more: a
  // provider's price for a plan's call counts there, and nobody was billed it.
  const day = n.project === null || n.today.ofProject ? n.days?.find((d) => d.today) ?? null : null;
  const ended = day ?? { paidMicros: n.today.endedMicros, atLeast: n.today.endedAtLeast, estimated: t.settledEstimated };
  const charged = Number.isSafeInteger(t.ledgerMicros) ? t.ledgerMicros : t.settledMicros;
  const over = Number.isSafeInteger(charged) && charged !== ended.paidMicros;
  return card("Today", html`${facts([
    ["Paid, in runs that ended", paidText(ended)],
    [heldLabel(t.heldJobs), usd(t.heldMicros)],
    ...(over ? [["Charged to the limits", usd(charged)]] : []),
    ...(capped ? [["In the counter and in neither", usd(t.unattributedMicros)]] : []),
    ...(s.week?.capMicros > 0 ? [["This week", `${usd(s.week.usedMicros)} of ${usd(s.week.capMicros)}`]] : []),
    ["Tokens", whole(s.tokens?.cap) > 0 ? `${compact(s.tokens?.used)} of ${compact(s.tokens.cap)}` : `${compact(s.tokens?.used)}, no cap`],
    ["A paid run, on average", avg?.runs > 0 ? `${usd(avg.costMicros)}, ${plural(avg.runs, "run")} in 24 hours` : payload(v).recent24h === null ? NOT_KNOWN : dayOf(v).gaps ? "none that is here in 24 hours" : "none in 24 hours"],
    ...(day?.planRuns > 0 ? [["On plans, at list price", listText(day)]] : []),
    ...(day?.creditRuns > 0 ? [["On included credit", `${creditText(day)}, ${runsWord(day.creditRuns)}`]] : []),
  ])}${t.hostsReadInPart === true ? note(HELD_PART_TEXT) : null}${t.unknownHosts?.length ? note(`${t.unknownHosts.join(", ")} ${t.unknownHosts.length === 1 ? "does" : "do"} not say what ${t.unknownHosts.length === 1 ? "its" : "their"} jobs hold, so that is missing here.`) : null}${n.project !== null && !n.today.ofProject ? note("This project has no daily limit of its own: today, the week and held money are the whole deployment's.") : null}${t.reconciliationMismatch ? ui.banner({ status: "attention", sm: true, title: "The counter holds less than the runs and what is held", body: "A run may be ending right now. Reload; if it stays, Valkey lost some of today's counter." }) : null}${fold("How these add up", capped ? html`${note("The counter holds what ended runs were charged and what running jobs hold. What is in neither may be runs this console cannot read.")}${note("Held money comes from the jobs themselves, never from what is left over.")}` : note(t.capMicros === null && t.usedSource === "unknown-counter" ? "The counter could not be read, so today's amount is not known. The runs alone do not stand in for it." : "There is no daily limit, so nothing counts today but the runs themselves: what the ended ones paid, and what the running ones hold."))}`);
}

export function spendSizes(v) {
  const s = payload(v).spend;
  const end = v.role === "operator" ? html`<a class="link" href="${hrefOf("settings-defaults")}#p-wdfc-xall">Change the job cap</a>` : null;
  const cap = whole(s?.jobCapMicros);
  const bins = Array.isArray(s?.histogram) ? s.histogram : [];
  if (!(cap > 0) || bins.length === 0) return card("Job sizes", say(s?.daily === null || !s ? "The run records could not be read." : "No job has a cap, so there is no scale to draw its size on."), { sub: "paid runs", end });
  if (!(s.meteredRangeRuns > 0)) return card("Job sizes", say(noRun(numbersOf(v), "paid", rangeSaid(v))), { sub: "paid runs", end });
  const top = Math.max(1, ...bins.map((b) => b.runs));
  const w = 97 / bins.length;
  const x = (n) => `${Math.round(n * 100) / 100}%`;
  return card("Job sizes", html`<svg class="sp-chart" height="150" role="img" aria-label="Paid runs by cost, up to the job cap of ${usd(cap)}">${bins.map((b, i) => { const h = Math.round((b.runs / top) * 90); return html`<g><title>${usd(b.fromMicros)} to ${usd(b.toMicros)}: ${plural(b.runs, "run")}</title><rect class="sp-hbin" x="${x((i + 0.1) * w)}" y="${120 - h}" width="${x(0.8 * w)}" height="${h}" rx="4"></rect><text class="sp-v" x="${x((i + 0.5) * w)}" y="${113 - h}" text-anchor="middle">${b.runs}</text></g>`; })}<line class="sp-base" x1="0" x2="100%" y1="120" y2="120"></line><line class="sp-cap" x1="99%" x2="99%" y1="10" y2="120"></line><text class="sp-ll" x="98%" y="10" text-anchor="end">job cap ${usd(cap)}</text><text class="sp-d" x="0" y="140">${usd(0)}</text><text class="sp-d" x="98%" y="140" text-anchor="end">${usd(cap)}</text></svg>${note(`The largest run paid ${usd(s.largestRangeMicros)}. Each run holds its cap before it starts, so a lower one holds less.`)}${s.overJobCapRuns > 0 ? note(`${plural(s.overJobCapRuns, "run")} paid more than the cap is now, and ${s.overJobCapRuns === 1 ? "is" : "are"} in the last bar.`) : null}`, { sub: "paid runs", end });
}

const TOP_ROWS = 6;
function topRows(v, title, rows, named) {
  if (rows === null) return card(title, say("The run records could not be read."));
  if (rows.length === 0) return card(title, say(noRun(numbersOf(v), null, rangeSaid(v))));
  const rest = rows.length - TOP_ROWS;
  return card(title, html`${moneyRows(rows.slice(0, TOP_ROWS).map((r) => ({ ...r, ...named(r) })))}${rows.some((r) => r.planListMicros > 0) ? note("Dashed: what plans carried, at list price.") : null}`, { end: rest > 0 ? html`<a class="link" href="${link(v, hrefOf("insights-breakdown"))}">${rest} more</a>` : null });
}
const planSmall = (r) => `${r.planRuns === 0 ? "" : r.planRuns === r.runs ? ", on a plan" : `, ${r.planRuns} on a plan`}${r.creditRuns > 0 ? `, ${creditRunsWord(r)}: ${creditText(r)}` : ""}`;
export const spendByFlow = (v) => topRows(v, "By skill", numbersOf(v).bySkill, (r) => ({ name: r.skill ?? "no skill", small: `${runsWord(r.runs)}${planSmall(r)}` }));
export const spendByModel = (v) => topRows(v, "By model", numbersOf(v).byModel, (r) => { const m = modelParts(r.model); return { name: m.model, small: `${m.provider === null ? "" : `${m.provider}, `}${runsWord(r.runs)}${planSmall(r)}` }; });

/** The last day's runs, a row for each model: paid by its key, on a plan, on the credit that comes with one, or more than one of these. */
export function spendHow(v) {
  const rows = payload(v).paid24h;
  const paidHow = (r) => (r.paidMicros === null ? NOT_KNOWN : r.planRuns === 0 ? "paid" : r.planRuns === r.runs && !(r.paidMicros > 0) ? "on a plan" : "both");
  const how = (r) => (!(r.creditRuns > 0) ? paidHow(r) : r.creditRuns === r.runs ? "on included credit" : `${paidHow({ ...r, runs: r.runs - r.creditRuns })}, ${creditRunsWord(r)}`);
  const credited = Array.isArray(rows) && rows.some((r) => r.creditRuns > 0);
  const by = payload(v).triggersByModel ?? {};
  const body = !Array.isArray(rows) ? say("The runs of the last 24 hours could not be read.") : rows.length === 0 ? say(noRun(dayOf(v), null, "the last 24 hours"))
    : table("Paid and on plans", ["Model", "How", ["Runs", "num"], ["Paid", "num"], ["At list price", "num"], ...(credited ? [["Included credit", "num"]] : [])], rows.map((r) => [html`${modelParts(r.key).model}${by[r.key]?.length ? html`<span class="reason">${by[r.key].join(", ")}</span>` : null}`, how(r), r.runs, marked(r.paidMicros, { atLeast: r.paidFloor || r.paidUnpriced > 0, estimated: r.paidEstimated }), r.planListMicros > 0 ? marked(r.planListMicros, { atLeast: r.planListUnknown > 0 }) : "", ...(credited ? [creditText(r)] : [])]));
  return card("Paid and on plans", body, { sub: "last 24 hours", end: html`<a class="link" href="#p-wspc-planall">Every plan, and when it resets</a>` });
}

// ---- what if --------------------------------------------------------------------------------------------------------------------

/** What the same runs come to on another model (REQ-COST-ANALYTICS): on Spend for a day's or a week's, on Breakdown for one skill. */
export function whatIf(v, perSkill) {
  const d = v.data ?? {};
  const q = v.query ?? {};
  const p = payload(v);
  const result = d.whatIf;
  const path = perSkill ? hrefOf("insights-breakdown") : hrefOf("insights");
  // The estimate stands behind a line of the page, so its form's address opens that part again.
  const part = perSkill ? "#p-wsbk-ifflow" : "#p-wspc-whatif";
  const skills = (numbersOf(v).bySkill ?? []).map((r) => r.skill).filter((s) => WHATIF_FLOW_RE.test(s ?? ""));
  const models = (p.modelChoices ?? d.pricedModels ?? []).map((m) => (typeof m === "string" ? { id: m, label: m } : m));
  let answer = null;
  if (result?.unknown) answer = html`${say(`No price is known for ${q.whatif}.${(result.near ?? []).length > 0 ? " These are close:" : ""}`)}${(result.near ?? []).length === 0 ? null : acts(result.near.map((m) => ui.btn({ label: m, href: link(v, path, { whatif: m, ...(perSkill ? { flow: q.flow } : { runs: q.runs ?? "24h" }) }) + part, kind: "sm" })))}`;
  else if (result?.unreachable) answer = say("The run records could not be read, so there is nothing to work from.");
  else if (result?.runSet) {
    const r = result.runSet;
    const all = (r.runs ?? 0) + (r.excluded ?? 0);
    answer = html`<p class="wf-say">The same ${plural(r.runs ?? 0, "run")} on ${q.whatif} would have cost about <b>${usd(r.usd * 1e6)}</b> instead of <b>${usd(r.originalUsd * 1e6)}</b>.</p>${facts([["Runs it could price", `${r.runs ?? 0} of ${all}`], ["Rates of", r.ratesVersion ? `pi-ai ${r.ratesVersion}` : NOT_KNOWN], ...(r.planId ? [["On the plan", `${r.planId}; this is its list price`]] : [])])}`;
  } else if (result?.result) {
    const r = result.result;
    const seeded = r.class === "seeded";
    answer = facts([["A run", seeded ? `${usd(r.low * 1e6)} to ${usd(r.high * 1e6)}, a guess` : `about ${usd(r.perRun * 1e6)}`], [`In ${rangeSaid(v)}`, seeded ? (numbersOf(v).gaps ? "no priced run that is here" : "no priced run yet") : `about ${usd(r.usd * 1e6)} for ${plural(r.windowRuns ?? 0, "run")}`], ["Runs it could price", typeof r.coverage === "number" ? `${Math.round(r.coverage * 100)}%` : NOT_KNOWN], ["Rates of", r.ratesVersion ? `pi-ai ${r.ratesVersion}` : NOT_KNOWN]]);
  }
  const newer = newerSkippedSentence((result?.runSet ?? result?.result)?.newerSkipped);
  const lists = perSkill ? "spend-models-skill" : "spend-models";
  return card(perSkill ? "What if, for one skill" : "What if, for any model", html`<form class="sp-form" method="get" action="${path}${part}"><input type="hidden" name="range" value="${rangeOf(v)}">${q.project ? html`<input type="hidden" name="project" value="${q.project}">` : null}${q.paths ? html`<input type="hidden" name="paths" value="${q.paths}">` : null}${field("Model", box("whatif", q.whatif ?? "", { list: lists, required: true, maxlength: 193, placeholder: "provider/model" }))}${perSkill ? field("Skill", box("flow", q.flow ?? "", { list: "spend-skills", required: true, maxlength: 64 })) : field("Which runs", pick("runs", [["24h", "Last 24 hours"], ["week", "This week"]], q.runs ?? "24h"))}<datalist id="${lists}">${models.map((m) => html`<option value="${m.id}">${m.label}</option>`)}</datalist>${perSkill ? html`<datalist id="spend-skills">${skills.map((s) => html`<option value="${s}"></option>`)}</datalist>` : null}${send("Estimate", { scripted: false })}</form>${answer}${newer === null ? null : note(`${newer}: the totals leave them out.`)}${result?.result?.class === "seeded" ? note("The guess narrows once a run of it has every call on record.") : null}${note("From the token counts and list prices of this machine's own runs. A cheaper model can take more turns or fail more often.")}`);
}
export const spendWhatif = (v) => whatIf(v, false);

export const spendRest = (v) => front.spendRest(v, { restores: restorable(v).length > 0, credit: creditShort(v) });

/** A view whose payload could not be put together (#962): one card that says so, and no other, so nothing reads as a zero. */
export function spendUnread(v) {
  return card("Not read", ui.banner({ status: "failed", title: "This view could not be read", body: `${v.data.insightsError} Nothing is drawn, so nothing here reads as a zero. Reload to try again.` }));
}
const panels = (entries) => entries.map(([id, fn], i) => [`p-${id}`, (view) => (typeof view?.data?.insightsError === "string" ? (i === 0 ? spendUnread(view) : html``) : raw(String(fn(view)).replace(/[ \t]+\n/g, "\n")))]);
export const SPEND_PANELS = Object.freeze({
  insights: panels([["wspc-state", spendState], ["wspc-days", spendPaid], ["wspc-where", front.spendWhere], ["wspc-limits", spendLimits], ["wspc-plans", spendOnPlans], ["wspc-if", front.spendIf], ["wspc-rest", spendRest], ["wspc-each", spendEach], ["wspc-caps", spendCaps], ["wspc-restore", spendRestore], ["wspc-planall", spendPlans], ["wspc-credit", spendCreditAll], ["wspc-projects", spendProjects], ["wspc-today", spendToday], ["wspc-sizes", spendSizes], ["wspc-skill", spendByFlow], ["wspc-model", spendByModel], ["wspc-planrows", spendHow], ["wspc-whatif", spendWhatif], ["wspc-export", spendExport]]),
  "insights-budget-split": panels([["wsbs-state", split.splitStates], ["wsbs-share", split.splitShare], ["wsbs-who", split.splitWho], ["wsbs-hist", split.splitBefore], ["wsbs-why", split.splitWhy], ["wsbs-env", split.splitEnv], ["wsbs-prio", split.splitPriorities], ["wsbs-envall", split.splitEnvelope], ["wsbs-manager", split.splitManagerSetup], ["wsbs-on", split.splitManagerOn], ["wsbs-histall", split.splitHistory], ["wsbs-counts", split.splitCounts], ["wsbs-reasons", split.splitReasons], ["wsbs-table", split.splitTop]]),
  "insights-capacity": panels([["wcpc-top", room.capacityRoom], ["wcpc-states", capacity.capacityStates], ["wcpc-each", room.capacityEach], ["wcpc-size", room.capacityKept], ["wcpc-who", room.capacityWho], ["wcpc-rest", room.capacityRest], ["wcpc-sum", capacity.capacityTop], ["wcpc-hosts", capacity.capacityHosts], ["wcpc-count", capacity.capacityCoverage], ["wcpc-key", capacity.capacityKey]]),
  "insights-breakdown": panels([["wsbk-state", breakdown.breakdownStates], ["wsbk-by", breakdown.breakdownBy], ["wsbk-skill", breakdown.breakdownSkills], ["wsbk-plan", breakdown.breakdownWorth], ["wsbk-note", breakdown.breakdownUnpriced], ["wsbk-rest", breakdown.breakdownRest], ["wsbk-rows", breakdown.breakdownRows], ["wsbk-plans", breakdown.breakdownPlans], ["wsbk-flowday", breakdown.breakdownBySkill], ["wsbk-daily", breakdown.breakdownDaily], ["wsbk-ifflow", (v) => whatIf(v, true)], ["wsbk-legend", breakdown.breakdownLegend], ["wsbk-from", breakdown.breakdownProvenance], ["wsbk-sums", breakdown.breakdownTop]]),
});
export const SPEND_LAYOUTS = Object.freeze({
  insights: [{ cls: "calm", items: ["p-wspc-state", { cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wspc-days", "p-wspc-where"] }, { cls: "nt-l", items: ["p-wspc-limits", "p-wspc-plans", "p-wspc-if"] }] }, "p-wspc-rest", { cls: "rg-part", items: ["p-wspc-each", "p-wspc-caps", "p-wspc-restore", "p-wspc-planall", "p-wspc-credit", "p-wspc-projects", "p-wspc-today", "p-wspc-sizes", "p-wspc-skill", "p-wspc-model", "p-wspc-planrows", "p-wspc-whatif", "p-wspc-export"] }] }],
  "insights-budget-split": [{ cls: "calm", items: ["p-wsbs-state", "p-wsbs-share", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wsbs-who", "p-wsbs-hist"] }, { cls: "nt-l", items: ["p-wsbs-why", "p-wsbs-env"] }] }, { cls: "rg-part", items: ["p-wsbs-prio", "p-wsbs-envall", "p-wsbs-manager", "p-wsbs-on", "p-wsbs-histall", "p-wsbs-counts", "p-wsbs-reasons", "p-wsbs-table"] }] }],
  "insights-capacity": [{ cls: "calm", items: ["p-wcpc-top", "p-wcpc-states", "p-wcpc-each", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wcpc-size"] }, { cls: "nt-l", items: ["p-wcpc-who"] }] }, "p-wcpc-rest", { cls: "rg-part", items: ["p-wcpc-sum", "p-wcpc-hosts", "p-wcpc-count", "p-wcpc-key"] }] }],
  "insights-breakdown": [{ cls: "calm", items: ["p-wsbk-state", "p-wsbk-by", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wsbk-skill"] }, { cls: "nt-l", items: ["p-wsbk-plan", "p-wsbk-note"] }] }, "p-wsbk-rest", { cls: "rg-part", items: ["p-wsbk-rows", "p-wsbk-plans", "p-wsbk-flowday", "p-wsbk-daily", "p-wsbk-ifflow", "p-wsbk-legend", "p-wsbk-from", "p-wsbk-sums"] }] }],
});
