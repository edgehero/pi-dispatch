/**
 * Spend, Breakdown (issues #1361 and #1716, the WorkSpendBreakdownCalm card): what was paid by day, by automation, repository and
 * model, what each plan is worth, and where the numbers come from. Two columns of money everywhere, paid and what plans carried at list
 * price, and never one sum of both.
 */
import { FILE_WORDS } from "../../file-case.mjs";
import { normFold } from "../../spend-slices.mjs";
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { PLAN_WINDOWS_MAX, PLAN_WINDOW_PERS, PLAN_WINDOW_UNITS } from "../../subscription-plans.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, noChangeText, plural } from "./common.mjs";
import { moreLink } from "./fleet-parts.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { creditRan, creditText, loginRows, loginRuns } from "./spend-credit.mjs";
import { BREAKDOWN_WAYS, NOT_KNOWN, acts, atListText, box, card, coverageNote, dayName, dayWords, daysChart, facts, field, fold, followedNote, key, link, listText, marked, mergedKey, modelParts, noRun, noneSaid, note, numbersOf, offPlans, paidInPart, paidText, payload, pctOf, pick, ptag, rangeOf, rangeSaid, rangeShort, runsWord, say, send, stats, table, tick, usd, wholeTime } from "./spend-parts.mjs";

const RECORDS_UNREAD = "The run records could not be read, so no money is drawn.";
export const foldOf = (v) => normFold(payload(v).fold);

/** What an automation's row says: its name as the page's other parts give it, or why the runs have none. */
function automationCell(v, r) {
  if (r.row !== null) return html`<a class="link" href="${hrefOf("trigger", { index: r.row - 1 })}">${r.label ?? `row ${r.row}`}</a>`;
  return r.kind === "unattributed" ? "Not known which" : "No automation: a person or another run started it";
}
const placeCell = (r) => (r.name === null ? "no repository" : r.folder ? html`${r.name}, a folder` : r.name);
const modelCell = (r) => { const m = modelParts(r.model); return m.provider === null ? m.model : `${m.provider}/${m.model}`; };

export function breakdownTop(v) {
  const n = numbersOf(v);
  if (n.paid === null) return card("The same in one table", say(RECORDS_UNREAD));
  const top = n.bySkill.find((r) => r.paidMicros > 0) ?? null;
  const p = foldOf(v)?.provenance;
  const first = (rows, name) => { const row = rows?.[0]; return row === undefined ? null : [name(row), paidText(row), listText(row)]; };
  const rows = [
    ["Automation", n.byAutomation === null ? ["not known", "", ""] : first(n.byAutomation, (r) => automationCell(v, r))],
    ["Repository", first(n.byRepository, placeCell)],
    ["Model", first(n.byModel, modelCell)],
    ["Plan", n.byPlan.length === 0 ? null : [agentLabel(n.byPlan[0].plan), "nothing", n.byPlan[0].agentRuns > 0 ? listText({ ...n.byPlan[0], planRuns: n.byPlan[0].runs }) : marked(n.byPlan[0].planListMicros, { atLeast: n.byPlan[0].planListAtLeast })]],
    ["Skill", first(n.bySkill, (r) => r.skill ?? "no skill")],
  ].filter(([, cells]) => cells !== null);
  return card("The same in one table", html`${stats([
    ["Paid", paidText(n.paid), n.paid.notPriced > 0 ? `${plural(n.paid.notPriced, "run")} could not be priced` : `in ${rangeSaid(v)}`],
    ["Runs", String(n.paid.runs), p ? `${Math.max(0, p.runsTotal - p.runsUnledgered - p.runsUnmetered)} with every call recorded` : null],
    ["On plans", runsWord(n.paid.planRuns), n.paid.runs === 0 ? null : n.paid.planRuns === 0 ? offPlans(n) : `${atListText(n.paid)}, not paid`],
    ...(n.paid.creditRuns > 0 ? [["On included credit", runsWord(n.paid.creditRuns), "each login's own, below"]] : []),
    ["Most", top?.skill ?? (top !== null ? "no skill" : paidInPart(n) ? NOT_KNOWN : "nothing paid"), top === null ? null : `${paidText(top)}, ${pctOf(top.paidMicros, n.paid.paidMicros)} of what was paid`],
  ])}${rows.length === 0 ? null : table("The top of each", ["By", "Top", ["Paid", "num"], ["On plans, at list price", "num"]], rows.map(([by, cells]) => [by, ...cells]))}${loginRuns(v)}${coverageNote(v)}`);
}

/** The days added up, as a line of its own under the bars, its last sum in words. A day nobody could price adds nothing, and the sum says ≥. */
function sumLine(days, gaps) {
  let run = 0;
  const pts = days.map((d) => (run += d.paidMicros ?? 0));
  const n = days.length;
  const at = (i) => `${Math.round(((i + 0.5) / n) * 10_000) / 100}%`;
  const y = (m) => Math.round(74 - (m / Math.max(1, run)) * 52);
  const said = marked(run, { atLeast: gaps || days.some((d) => d.atLeast || d.paidMicros === null), estimated: days.some((d) => d.estimated) });
  return html`<svg class="sp-chart" height="80" role="img" aria-label="Paid, added up day by day, to ${said}"><line class="sp-base" x1="0" x2="100%" y1="76" y2="76"></line>${pts.slice(1).map((m, i) => html`<line class="sp-line" x1="${at(i)}" y1="${y(pts[i])}" x2="${at(i + 1)}" y2="${y(m)}"></line>`)}${n > 31 ? null : pts.map((m, i) => html`<circle class="sp-dot" cx="${at(i)}" cy="${y(m)}" r="3"></circle>`)}<text class="sp-v" x="100%" y="14" text-anchor="end">${said}</text></svg>`;
}
export function breakdownDaily(v) {
  const { days, delivered, gaps } = numbersOf(v);
  if (days === null) return card("Paid by day", say(RECORDS_UNREAD));
  return card("Paid by day", html`${daysChart(days, { capMicros: payload(v).dayCapMicros ?? null, held: false })}${sumLine(days, gaps)}${key(["sp-k", "Paid that day"], ["sp-k sp-k--line", "Added up"], mergedKey(days))}${followedNote(delivered)}${payload(v).dayCapUnread ? note("The daily cap could not be read, so it is not drawn.") : null}${fold("Each day in numbers", facts([...days].reverse().map((d) => [dayName(d.date), dayWords(d, { held: false })])))}`);
}
const SKILLS_DRAWN = 4;
export function breakdownBySkill(v) {
  const n = numbersOf(v);
  const title = "By day, for each skill";
  if (n.skillDays === null) return card(title, say(RECORDS_UNREAD));
  // In the tables' own order, most paid first; a skill that paid nothing has no line of its own.
  const order = n.bySkill.filter((r) => r.paidMicros > 0);
  if (order.length === 0) return card(title, say(noneSaid(n, rangeSaid(v))));
  const drawn = order.slice(0, SKILLS_DRAWN).map((r) => ({ ...r, days: n.skillDays.find((s) => s.skill === r.skill).days }));
  const top = Math.max(1, ...drawn.flatMap((r) => r.days.map((d) => d.paidMicros ?? 0)));
  const w = 100 / Math.max(1, n.days.length);
  const x = (m) => `${Math.round(m * 100) / 100}%`;
  const rest = order.slice(SKILLS_DRAWN);
  const restPaid = rest.reduce((sum, r) => sum + r.paidMicros, 0);
  return card(title, html`${drawn.map((r) => html`<p class="wf-sys__l"><b>${r.skill ?? "no skill"}</b> ${paidText(r)}</p><svg class="sp-chart" height="34" role="img" aria-label="${r.skill ?? "no skill"} by day">${r.days.map((d, i) => { const h = d.paidMicros > 0 ? Math.max(1, Math.round((d.paidMicros / top) * 30)) : 0; return html`<g><title>${d.date}: ${marked(d.paidMicros, d)}</title>${d.paidMicros === null ? html`<text class="sp-gap" x="${x((i + 0.5) * w)}" y="32" text-anchor="middle">?</text>` : html`<rect class="sp-hbin" x="${x((i + 0.15) * w)}" y="${32 - h}" width="${x(0.7 * w)}" height="${h}" rx="3"></rect>`}</g>`; })}</svg>`)}${note(`${drawn.length > 1 ? "One scale for all of them. " : ""}${rest.length > 0 ? `The other ${plural(rest.length, "skill")} come to ${marked(restPaid, { atLeast: rest.some((r) => r.atLeast), estimated: rest.some((r) => r.estimated) })}.` : ""}`.trim())}`);
}

export function breakdownRows(v) {
  const n = numbersOf(v);
  if (n.paid === null) return card("Every row", say(RECORDS_UNREAD));
  const credited = creditRan(n);
  const money = [["Runs", "num"], ["Paid", "num"], ["On plans, at list price", "num"], ...(credited ? [["Included credit", "num"]] : [])];
  const cells = (r) => [String(r.runs), paidText(r), listText(r), ...(credited ? [creditText(r)] : [])];
  const h3 = (words) => html`<h3 class="wf-h3">${words}</h3>`;
  const none = say(noRun(n, null, rangeSaid(v)));
  const failed = new Map((foldOf(v)?.byTrigger ?? []).map((r) => [r.key, r.outcomes.failed]));
  const file = payload(v).fold?.triggersFile;
  const paths = v.role === "operator" ? html`<a class="link" href="${link(v, hrefOf("insights-breakdown"), { paths: v.query?.paths === "full" ? null : "full" })}">${v.query?.paths === "full" ? "Last folder" : "Full paths"}</a>` : null;
  return card("Every row", html`${h3("By automation")}${n.byAutomation === null ? say(`The triggers file ${FILE_WORDS[file] ?? FILE_WORDS.unreadable}, so what each automation paid is not known.`) : n.byAutomation.length === 0 ? none : table("By automation", ["", ["Failed", "num"], ...money], n.byAutomation.map((r) => [automationCell(v, r), String(failed.get(r.key) ?? 0), ...cells(r)]))}${h3("By repository")}${n.byRepository.length === 0 ? none : table("By repository", ["", "Project", ...money], n.byRepository.map((r) => [placeCell(r), r.projects.length === 0 ? (v.role === "agent" ? LEFT_OUT_TEXT : "no project") : html`${r.projects.map((id, i) => html`${i > 0 ? " " : null}${ptag(v, id)}`)}`, ...cells(r)]))}${h3("By model")}${n.byModel.length === 0 ? none : table("By model", ["", ...money], n.byModel.map((r) => [modelCell(r), ...cells(r)]))}${n.byModel.length > 1 ? note("A run that asked two models is in both of their rows, and its money is split between them.") : null}${h3("By plan")}${n.byPlan.length === 0 ? say(noRun(n, "on a plan", rangeSaid(v))) : table("By plan", ["", ["Runs", "num"], ["On plans, at list price", "num"]], n.byPlan.map((r) => [agentLabel(r.plan), String(r.runs), listText({ ...r, planRuns: r.runs })]))}${h3("By skill")}${n.bySkill.length === 0 ? none : table("By skill", ["", ...money], n.bySkill.map((r) => [r.skill ?? "no skill", ...cells(r)]))}${loginRows(v)}`, { end: paths });
}

// ---- plans -----------------------------------------------------------------------------------------------------------------------------

const PER_WORDS = Object.freeze({ "5h": "5 hours", "7d": "7 days", "30d": "30 days", month: "a month" });
/** Whether a plan is worth its price over this range, in words; none where nothing can be compared. */
export function verdictText(p, { currency = "USD", short = false } = {}) {
  if (currency !== "USD") return `priced in ${currency}, so not compared`;
  if (p.attributedRuns === 0) return short ? "no run that is here was on it" : "no run on it in this range";
  if (p.verdict.kind === "NO_BASELINE" || p.verdict.usd === null) return "nothing to compare with";
  const cut = p.verdict.usd.floor || short;
  const amount = usd(p.verdict.usd.usd * 1e6);
  // What is missing would have cost more at list price: a saving is at least this much, a loss at most.
  return { SAVING: `saves ${cut ? "≥" : ""}${amount}`, WOULD_SAVE: `would save ${cut ? "≥" : ""}${amount}`, LOSING: `costs ${cut ? "up to " : ""}${amount} more`, WOULD_LOSE: `would cost ${cut ? "up to " : ""}${amount} more` }[p.verdict.kind];
}
function planForm(fields) {
  const f = fields ?? {};
  const has = (i) => f[`w${i}per`] !== undefined;
  const count = Array.from({ length: PLAN_WINDOWS_MAX }, (_, i) => i + 1).filter(has).length;
  // Its limits and one empty line; the rest come once that one is filled in and saved.
  const lines = Array.from({ length: Math.min(PLAN_WINDOWS_MAX, count + 1) }, (_, i) => i + 1);
  return html`<form class="wf-stack" data-action="plan-save" autocomplete="off">${fields ? html`<input type="hidden" name="was" value="${f.was}">` : null}<div class="sp-form">${field("Its name", box("id", f.id ?? "", { required: true, maxlength: 64 }))}${field("Sold by", box("vendor", f.vendor ?? "", { required: true, maxlength: 64 }))}${field("Provider in pi", box("provider", f.provider ?? "", { required: true, maxlength: 64 }))}${field("Models it covers", box("models", f.models === "*" ? "" : f.models ?? ""), { hint: "Empty means every one; * matches any end" })}${field("Price a month", box("amount", f.amount ?? "", { inputmode: "decimal", required: true }))}${field("Currency", box("currency", f.currency ?? "USD", { maxlength: 3 }))}${field("Compare it with", box("baseline", f.baseline ?? "", { maxlength: 193, placeholder: "provider/model" }), { hint: "At its list price" })}${tick("considered", "We only consider it", f.considered === true)}${tick("shared", "Used outside pi-dispatch too", f.shared === true)}</div>${fold("Its limits", html`<div class="sp-limits">${lines.map((i) => html`<div class="sp-limit">${field("Over", pick(`w${i}per`, [["", "no limit"], ...PLAN_WINDOW_PERS.map((w) => [w, PER_WORDS[w]])], f[`w${i}per`] ?? ""))}${field("Counted in", pick(`w${i}unit`, [["", "not said"], ...PLAN_WINDOW_UNITS.map((u) => [u, u])], f[`w${i}unit`] ?? ""))}${field("At least", box(`w${i}min`, f[`w${i}min`] ?? "", { inputmode: "decimal" }))}${field("At most", box(`w${i}limit`, f[`w${i}limit`] ?? "", { inputmode: "decimal" }))}${field("Only these models", box(`w${i}scope`, f[`w${i}scope`] ?? ""))}${tick(`w${i}rolling`, "From the first use", f[`w${i}rolling`] === true)}</div>`)}</div>`, { sub: String(count) })}${send("Preview the change")}</form>`;
}
const limitWords = (w) => { const n = (x) => x.toLocaleString("en-US"); const many = w.limit === null ? "a limit nobody says" : Array.isArray(w.limit) ? `${n(w.limit[0])} to ${n(w.limit[1])}` : n(w.limit); return `${many}${w.unit === "units" ? "" : ` ${w.unit}`}`; };
export function breakdownPlans(v) {
  const p = payload(v);
  if (p.plansUnread) return card("Every plan", say("The plans file (subscriptions.json) does not load, so no plan is known, and runs on one count as paid."), { sub: "subscriptions.json" });
  const f = foldOf(v);
  const raw = Array.isArray(p.fold?.plans) ? p.fold.plans : [];
  const forms = Array.isArray(p.planForms) && changesOffered(v) ? p.planForms : null;
  const plans = f?.plans ?? [];
  const days = f?.window.days || 0;
  const short = numbersOf(v).gaps;
  const priceOf = (id) => raw.find((r) => r.id === id)?.price ?? {};
  const top = Math.max(1e-6, ...plans.flatMap((x) => [(x.price.amount * days) / 30, x.apiEquiv?.usd ?? 0]));
  const wide = (n) => `${Math.round((1000 * n) / top) / 10}%`;
  const rows = plans.map((x) => {
    const currency = typeof priceOf(x.id).currency === "string" ? priceOf(x.id).currency : "USD";
    const share = (x.price.amount * days) / 30;
    const list = x.apiEquiv?.usd ?? 0;
    const cost = (c) => (c === null ? NOT_KNOWN : marked(c.usd * 1e6, { atLeast: c.floor || short }));
    const form = forms?.find((row) => row.id === x.id);
    return html`<ul class="sp-rows"><li class="sp-row"><span><b>${x.id}</b><small>${v.role === "agent" && x.vendor === "?" ? `its vendor is ${LEFT_OUT_TEXT}` : x.vendor}, ${currency === "USD" ? `$${x.price.amount.toFixed(2)}` : `${x.price.amount.toFixed(2)} ${currency}`} a month${x.hypothetical ? ", only considered" : ""}</small></span><svg class="sp-chart" height="12" aria-hidden="true"><rect class="sp-row__bed" width="100%" height="12" rx="6"></rect><rect class="sp-row__fill" width="${wide(share)}" height="12" rx="6"></rect>${list > 0 ? html`<rect class="sp-row__list" x="0.5%" y="1" width="${wide(Math.max(0, list - top / 100))}" height="10" rx="5"></rect>` : null}</svg><b>${verdictText(x, { currency, short })}</b></li></ul>${facts([["Runs", String(x.attributedRuns)], ["Tokens", x.attributedTokens.toLocaleString("en-US")], ["Its price, a run", x.amortizedPerRun === null ? (short ? NOT_KNOWN : "no run") : currency === "USD" ? `~${usd(x.amortizedPerRun.usd * 1e6)}` : NOT_KNOWN], ["The same runs, on the model compared", cost(x.apiEquiv)], ...x.windows.map((w) => [v.role === "agent" && w.per === "?" ? `Its busiest stretch, how long is ${LEFT_OUT_TEXT}` : `Busiest ${PER_WORDS[w.per] ?? w.per}`, `${plural(w.peakRuns, "run")}, ${w.peakTokens.toLocaleString("en-US")} tokens, of ${limitWords(w)}`])])}${forms === null ? null : form?.fields ? html`${fold(`Change ${x.id}`, planForm(form.fields))}${acts(ui.actForm({ action: "plan-remove", hidden: [["id", x.id]], label: `Remove ${x.id}`, kind: ["sm", "danger"] }))}` : note("It has more limits than this form holds. Change it in the file.")}`;
  });
  // A plan whose runs were not folded (no records) can still be changed.
  const bare = forms === null || f !== null ? [] : forms.filter((row) => row.fields).map((row) => fold(`Change ${row.id}`, planForm(row.fields)));
  return card("Every plan", html`${rows.length === 0 && bare.length === 0 ? say(f === null ? RECORDS_UNREAD : "No plan is set up here. Add one to see what its runs would have cost at list price.") : html`${rows}${bare}`}${plans.length === 0 ? null : key(["sp-k", "This range's share of its price"], ["sp-k sp-k--list", "The same runs on the model it is compared with"])}${forms === null ? (canAct(v) ? say(noChangeText(v, "plans file")) : null) : fold("Add a plan", planForm(null))}${note("A plan here changes how runs are shown. It signs in to nothing and moves no cap.")}`, { sub: "subscriptions.json" });
}

export const breakdownLegend = (v) => card("How money is shown", table("How money is shown", ["Shown", "What it is"], [
  ["$1.20", "What the provider bills, at pi's list prices"], ["~$1.20", "Estimated, for a provider that names no price, or from part of the calls"], ["≥$1.20", "At least this much: something could not be priced or read"],
  ["$1.20 at list price", "What a plan's runs would have cost. Never added to what was paid"], ...(creditRan(numbersOf(v)) ? [["Included credit", "What the credit that comes with a plan paid. Neither paid nor on a plan, and never added to either"]] : []), ["$0.00", "Nothing was billed: a model without a price, or a run on a plan"], [NOT_KNOWN, "Nothing could be priced. Never counted as $0.00"],
]));
export function breakdownProvenance(v) {
  const f = foldOf(v);
  const n = numbersOf(v);
  if (f === null) return card("Where these numbers come from", say(RECORDS_UNREAD));
  const p = f.provenance;
  const from = !n.coverage.fleet ? "of this machine" : payload(v).records.partial ? "not of every machine" : html`of every machine since ${wholeTime(n.coverage.wholeFromMs)}`;
  return card("Where these numbers come from", html`${facts([["Runs", html`${String(p.runsTotal)}, ${from}`], ["Without usage", String(p.runsUnmetered)], ["Without each call", String(p.runsUnledgered)], ["Cut call lists", String(p.runsLedgerTruncated)], ["Priced with other rates", String(p.ratesDrifted)], ["Rates of", p.piAiPin === null ? (v.role === "agent" ? LEFT_OUT_TEXT : NOT_KNOWN) : `pi-ai ${p.piAiPin}`], ["From", html`${wholeTime(f.window.fromMs)} to ${wholeTime(f.window.toMs)}`]])}${note("Paid is pi's list prices, not an invoice. Money held for running jobs is in no run yet, and stands on Spend.")}`);
}
/** `p-wsbk-state`: what hides the page's numbers now, or a range with no run in it. Nothing where neither is so. */
export function breakdownStates(v) {
  const n = numbersOf(v);
  if (n.paid === null) return ui.banner({ status: "failed", icon: "attention", sm: true, title: "The run records were not read", body: "No money is drawn. The other views still work. Reload to try again." });
  if (n.paid.runs > 0) return html``;
  const wider = ["30d", "90d"].includes(rangeOf(v)) ? null : ui.btn({ label: "Try 30 days", href: link(v, hrefOf("insights-breakdown"), { range: "30d" }), kind: "sm" });
  return ui.banner({ status: "idle", sm: true, title: noRun(n, null, rangeSaid(v)).slice(0, -1), body: "So there is nothing to break down.", actions: wider });
}

// ---- the first screen (issue #1716, the WorkSpendBreakdownCalm card) -------------------------------------------------------------------

const BY_SHOWN = 6;
const WAY_WORDS = Object.freeze({ automation: "Automation", repository: "Repository", model: "Model", plan: "Plan", skill: "Skill" });
/** The rows of one way to group the money, each with its name in words, or null where nobody can say them. */
function waysOf(v, way) {
  const n = numbersOf(v);
  const words = (r) => (r.row !== null ? r.label ?? `row ${r.row}` : r.kind === "unattributed" ? "Not known which" : "No automation");
  return {
    automation: () => n.byAutomation?.map((r) => ({ ...r, name: words(r) })) ?? null, repository: () => n.byRepository.map((r) => ({ ...r, name: placeCell(r) })), model: () => n.byModel.map((r) => ({ ...r, name: modelParts(r.model).model })),
    plan: () => n.byPlan.map((r) => ({ ...r, name: agentLabel(r.plan), paidMicros: 0, planRuns: r.runs })), skill: () => n.bySkill.map((r) => ({ ...r, name: r.skill ?? "no skill" })),
  }[way]();
}
/** Paid, and what plans carried at list price: two bars on one scale, each with its own amount, never one sum. */
function twoBars(rows, label) {
  const most = Math.max(1, ...rows.flatMap((r) => [r.paidMicros ?? 0, r.planListMicros ?? 0]));
  const bar = (micros, kind) => html`<svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/>${micros > 0 ? html`<rect class="tb--${kind}" width="${Math.max(1, Math.round((1000 * micros) / most) / 10)}%" height="10" rx="5"/>` : null}</svg>`;
  return html`<ul class="tb" aria-label="${label}"><li class="tb-h" aria-hidden="true"><span></span><span>Paid</span><span></span><span>On plans, at list price</span><span></span></li>${rows.map((r) => html`<li><a href="#p-wsbk-rows"><span class="bz-n">${r.name}</span>${bar(r.paidMicros, "paid")}<b><span class="sr">paid </span>${paidText(r)}</b>${bar(r.planListMicros, "plan")}<b><span class="sr">on plans, at list price </span>${listText(r) || "none"}</b></a></li>`)}</ul><p class="sl-k tb-k"><span><i class="sl-k2"></i>paid</span><span><i class="tb-k2"></i>on plans, at list price</span></p>`;
}
/** `p-wsbk-by`: what the money went to, one way at a time (`?by=`). */
export function breakdownBy(v) {
  const n = numbersOf(v), way = BREAKDOWN_WAYS.includes(v.query?.by) ? v.query.by : BREAKDOWN_WAYS[0], title = "What it went to";
  const end = html`<a class="link" href="#p-wsbk-rows">Every row</a>`;
  if (n.paid === null) return card(title, say(RECORDS_UNREAD));
  const seg = html`<div class="flt rn-f">${ui.seg(BREAKDOWN_WAYS.map((one) => ({ label: WAY_WORDS[one], href: link(v, hrefOf("insights-breakdown"), { by: one === BREAKDOWN_WAYS[0] ? null : one }), on: one === way })), { label: "By" })}</div>`;
  const rows = waysOf(v, way);
  const file = payload(v).fold?.triggersFile;
  const body = rows === null ? say(`The triggers file ${FILE_WORDS[file] ?? FILE_WORDS.unreadable}, so what each automation paid is not known.`)
    : rows.length === 0 ? say(noRun(n, way === "plan" ? "on a plan" : null, rangeSaid(v)))
      : html`${twoBars(rows.slice(0, BY_SHOWN), `By ${way}`)}${moreLink(rows.length - BY_SHOWN, "#p-wsbk-rows")}`;
  return card(title, html`${seg}${body}`, { end });
}

const SKILLS_SHOWN = 5;
/** `p-wsbk-skill`: what each skill paid, most first. */
export function breakdownSkills(v) {
  const n = numbersOf(v), title = "By skill", end = html`<a class="link" href="#p-wsbk-flowday">Each day</a>`;
  if (n.bySkill === null) return card(title, say(RECORDS_UNREAD));
  const rows = n.bySkill.filter((r) => r.paidMicros > 0);
  if (rows.length === 0) return card(title, say(noneSaid(n, rangeSaid(v))));
  const most = rows[0].paidMicros;
  return card(title, html`<ul class="bz bz--s" aria-label="Paid by skill">${rows.slice(0, SKILLS_SHOWN).map((r) => html`<li><a href="#p-wsbk-flowday"><span class="bz-n">${r.skill ?? "no skill"}</span><svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="bz-f" width="${Math.max(3, Math.round((1000 * r.paidMicros) / most) / 10)}%" height="10" rx="5"/></svg><b>${paidText(r)}</b></a></li>`)}</ul>${moreLink(rows.length - SKILLS_SHOWN, "#p-wsbk-rows")}`, { end });
}

/** `p-wsbk-plan`: whether a plan is worth its price in this range: the one with the most to say of, saved or lost. */
export function breakdownWorth(v) {
  const title = "Is a plan worth it?", p = payload(v), end = html`<a class="link" href="#p-wsbk-plans">Every plan</a>`;
  if (p.plansUnread) return card(title, say("The plans file (subscriptions.json) does not load, so no plan is known, and runs on one count as paid."));
  const f = foldOf(v), change = Array.isArray(p.planForms) && changesOffered(v);
  const add = change ? ui.btn({ label: "Add a plan", href: "#p-wsbk-plans", kind: "ghost", icon: "plus" }) : null;
  if (f === null) return card(title, html`${say(RECORDS_UNREAD)}${add === null ? null : acts(add)}`, { end });
  if (f.plans.length === 0) return card(title, html`${say("No plan is set up here. Add one to see what its runs would have cost at list price.")}${add === null ? null : acts(add)}`);
  const raw = Array.isArray(p.fold?.plans) ? p.fold.plans : [], short = numbersOf(v).gaps;
  const all = f.plans.map((x) => { const price = raw.find((r) => r.id === x.id)?.price ?? {}, currency = typeof price.currency === "string" ? price.currency : "USD"; const known = currency === "USD" && x.attributedRuns > 0 && x.verdict.usd !== null; return { x, currency, known, size: known ? Math.abs(x.verdict.usd.usd) : -1 }; });
  const { x, currency, known } = all.sort((a, b) => b.size - a.size)[0];
  const month = `${currency === "USD" ? `$${x.price.amount.toFixed(2)}` : `${x.price.amount.toFixed(2)} ${currency}`} a month${x.hypothetical ? ", only considered" : ""}.`;
  const runs = known ? ` Its ${x.attributedRuns === 1 ? "one run" : `${x.attributedRuns} runs`} would have cost ${marked((x.apiEquiv?.usd ?? 0) * 1e6, { atLeast: x.apiEquiv?.floor || short })} at list price.` : "";
  return card(title, html`<p class="pg-say">${x.id} ${verdictText(x, { currency, short })}${known ? ` in ${rangeOf(v) === "mtd" ? "this month" : `these ${rangeShort(v)}`}` : ""}.</p><p class="kn-w">${month}${runs}</p>${change ? acts(ui.btn({ label: `Change ${x.id}`, href: "#p-wsbk-plans", kind: "sm", icon: "edit" }), add) : null}`, { end });
}

/** `p-wsbk-note`: how many runs nobody could price, so that no sum is read as whole. Nothing where every one was. */
export function breakdownUnpriced(v) {
  const n = numbersOf(v), count = n.paid?.notPriced ?? 0;
  if (count === 0 && !(n.paid !== null && n.gaps)) return html``;
  const end = html`<a class="link" href="#p-wsbk-legend">How money is shown</a>`;
  if (count === 0) return card("Not every run is here", html`<p class="kn-w">So the ${usd(n.paid.paidMicros)} is at least that. <a class="link" href="#p-wsbk-from">Where these numbers come from</a></p>`, { end });
  return card(`${plural(count, "run")} could not be priced`, html`<p class="kn-w">${n.paid.paidMicros === null ? "So what was paid is not known." : `So the ${usd(n.paid.paidMicros)} is at least that.`} ${count === 1 ? "It is" : "They are"} never counted as $0.00.</p>`, { end });
}

/** `p-wsbk-rest`: a line for each part that is seldom needed, with its value now. */
export function breakdownRest(v) {
  const n = numbersOf(v), cap = payload(v).dayCapMicros;
  return card(ui.REST_TITLE, ui.ways([
    { icon: "chain", title: "What if, for one skill", small: "another model", href: "#p-wsbk-ifflow" },
    { icon: "info", title: "Where these numbers come from", small: n.paid === null ? "the runs were not read" : plural(n.paid.runs, "run"), href: "#p-wsbk-from" },
    { icon: "spend", title: "How money is shown", small: "what ~ and ≥ mean", href: "#p-wsbk-legend" },
    { icon: "clock", title: "Paid by day", small: cap > 0 ? "against the limit" : "and added up", href: "#p-wsbk-daily" },
    { icon: "layers", title: "The same in one table", small: "and the top of each", href: "#p-wsbk-sums" },
  ]));
}
