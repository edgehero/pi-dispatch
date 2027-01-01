/**
 * What Spend's four pages share (issue #1361): the tabs, the range and project, how money is written, and the parts their cards are
 * made of. Every class is bundle.css's own ("Spend's views"), so no page here writes a style.
 *
 * MONEY IN WORDS. `≥` is at least this much, `~` is estimated, and an amount nobody could read is "not known", never $0.00.
 */
import { spendNumbers } from "../../spend-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { exactTimeHtml, plural, timeHtml } from "./common.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { costsSinceMs } from "../../costs.mjs";
import { newerSkippedSentence } from "../../newer-release.mjs";

/**
 * The spend window's choices, in the order the picker shows them, and the one a bare `/spend` shows. Issue #1361: a day and
 * 90 days beside the three; the tools' own windows (`COSTS_WINDOWS`) stay the three.
 */
export const INSIGHTS_RANGES = Object.freeze(["24h", "7d", "mtd", "30d", "90d"]);
export const INSIGHTS_DEFAULT_RANGE = "7d";

/**
 * Whether this view draws full local folder paths: `?paths=full`, and the OPERATOR role. A viewer always gets
 * basenames, whatever the query says: a host's directory layout is host detail (`../panels.mjs`'s PATHS rule),
 * and the console reads the data once for both roles (`loadPageData` asks the assembly for full paths only on an
 * operator's request, so a viewer's page never even holds them).
 */
export function insightsFullPaths(view) {
  return view?.role === "operator" && view?.query?.paths === "full";
}

/** A flow name, the worker's skill charset (`SKILL_NAME_RE`), restated for the datalist and held to it by a test. */
export const WHATIF_FLOW_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;

export const SPEND_VIEWS = Object.freeze([
  ["insights", hrefOf("insights"), "Spend"],
  ["insights-breakdown", hrefOf("insights-breakdown"), "Breakdown"],
  ["insights-budget-split", hrefOf("insights-budget-split"), "Budget split"],
  ["insights-capacity", hrefOf("insights-capacity"), "Capacity"],
]);
/** The ways Breakdown's first card groups the money (`?by=`), the first where the address names none. */
export const BREAKDOWN_WAYS = Object.freeze(["automation", "repository", "model", "plan", "skill"]);
/** The range picker's words, one per range every Spend view takes, and each as a sentence says it. */
export const RANGE_WORDS = Object.freeze({ "24h": "24 hours", "7d": "7 days", "30d": "30 days", "90d": "90 days", mtd: "Month to date" });
const RANGE_SAID = Object.freeze({ "24h": "the last 24 hours", "7d": "the last 7 days", "30d": "the last 30 days", "90d": "the last 90 days", mtd: "this month" });
export const rangeOf = (v) => (Object.hasOwn(RANGE_WORDS, v?.query?.range ?? "") ? v.query.range : INSIGHTS_DEFAULT_RANGE);
/** "7 days", as a number's title says its range; "this month" for the month to date. */
export const rangeShort = (v) => (rangeOf(v) === "mtd" ? "this month" : RANGE_WORDS[rangeOf(v)]);
export const rangeSaid = (v) => RANGE_SAID[rangeOf(v)];

export const NOT_KNOWN = "not known";
export const payload = (v) => v.data?.insights ?? {};
/** How many of the range's runs a newer pi-dispatch wrote, by the fold of the range itself; `spend.newerSkipped` counts from Monday or a day back, whatever the range is. */
const newerIn = (p) => whole(p.fold ? p.fold.newerSkipped : p.spend?.newerSkipped) ?? 0;
/** Every number of the range, `newer` as above, and `gaps`: whether some of its runs may not be here, missing or of a newer pi-dispatch, so that "none" is said of the rest alone. */
export const numbersOf = (v) => { const newer = newerIn(payload(v)), n = spendNumbers(payload(v), { fullPaths: insightsFullPaths(v), lacking: newer > 0 }); return { ...n, newer, gaps: n.coverage.short || newer > 0 }; };
/** The same of the last 24 hours, which can begin before the range does: early on the first of a month, for one. */
export const dayOf = (v) => {
  const p = payload(v), r = p.records ?? null;
  const from = p.nowMs - 86_400_000;
  // No count is of these 24 hours alone. One the range holds and one since Monday or a day back may be of them; where either is none, none is.
  // A range that began within them, as this month's does on the 1st, says nothing of the hours before it.
  const counts = [...(p.spend ? [whole(p.spend.newerSkipped) ?? 0] : []), ...(!p.spend || costsSinceMs(rangeOf(v), p.nowMs) <= from ? [newerIn(p)] : [])];
  return { gaps: Math.min(...counts) > 0 || (r !== null && (r.partial === true || r.fromMs > from)) };
};
export const whole = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
export const usd = (micros) => (Number.isFinite(micros) && micros >= 0 ? `$${(micros / 1e6).toFixed(2)}` : NOT_KNOWN);
/** An amount with its marks: `~` estimated, `≥` at least. */
export const marked = (micros, { atLeast = false, estimated = false } = {}) => (Number.isFinite(micros) && micros >= 0 ? `${estimated ? "~" : ""}${atLeast ? "≥" : ""}${usd(micros)}` : NOT_KNOWN);
/** What the credit that comes with a plan paid (issue #1606): an amount of its own beside what was paid, never a part of it. */
export const creditOf = (micros) => `${usd(micros)} of included credit`;
/** What a sum paid, in words, and what its plans carried, or nothing where they carried nothing. */
export const paidText = (row) => (row === null || row === undefined ? NOT_KNOWN : marked(row.paidMicros, row));
export const listText = (row) => (row?.planListMicros > 0 ? marked(row.planListMicros, { atLeast: row.planListAtLeast }) : row?.planRuns > 0 ? (row.agentRuns === row.planRuns ? NO_LIST_PRICE : NOT_KNOWN) : "");
/** What another agent than pi ran on its own plan (issue #1843): its provider names no price for it. */
const NO_LIST_PRICE = "no list price";
/** The same as a part of a sentence: `$1.20 at list price`, and `with no list price` where there is none to name. */
export const atListText = (row) => { const words = listText(row); return words === NO_LIST_PRICE ? `with ${words}` : `${words} at list price${row.agentRuns > 0 && row.planListMicros > 0 ? `, without the ${row.agentRuns} that ${row.agentRuns === 1 ? "has" : "have"} none` : ""}`; };
export const compact = (n) => (!Number.isFinite(n) || n < 0 ? NOT_KNOWN : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString("en-US"));
export const pctOf = (used, cap) => (Number.isFinite(used) && cap > 0 ? `${Math.round((100 * used) / cap)}%` : NOT_KNOWN);
const msOf = (value) => (typeof value === "string" ? Date.parse(value) : value);
export const when = (value) => (Number.isFinite(msOf(value)) ? timeHtml(msOf(value)) : NOT_KNOWN);
export const wholeTime = (value) => (Number.isFinite(msOf(value)) ? exactTimeHtml(msOf(value)) : NOT_KNOWN);

export const note = (body) => html`<p class="wf-sys__l">${body}</p>`;
export const say = (body) => html`<p class="wf-say">${body}</p>`;
export const stat = ([title, value, small = null, tone = null]) => html`<div class="wf-stat${tone === null ? "" : ` tone-${tone}`}"><span>${title}</span><b>${value}</b>${small === null ? null : html`<small>${small}</small>`}</div>`;
export const stats = (items) => html`<div class="wf-stats">${items.map(stat)}</div>`;
export const facts = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
export const fold = (title, body, { sub = null, open = false, id = null } = {}) => html`<details class="wf-fold"${id === null ? null : html` id="${id}"`}${open ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
/** `heads` are words, or `[words, "num"]` for a column of numbers. */
export const table = (label, heads, rows) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt"><thead><tr>${heads.map((h) => { const [words, cls] = Array.isArray(h) ? h : [h, null]; return html`<th scope="col"${cls ? html` class="${cls}"` : null}>${words}</th>`; })}</tr></thead><tbody>${rows.map((cells) => html`<tr>${cells.map((cell, i) => html`<td${Array.isArray(heads[i]) ? html` class="num"` : null}>${cell}</td>`)}</tr>`)}</tbody></table></div>`;
export const key = (...items) => html`<p class="keyrow">${items.filter(Boolean).map(([cls, words]) => (cls === null ? html`<span class="sp-nw">${words}</span>` : html`<span><i class="${cls}"></i>${words}</span>`))}</p>`;
export const acts = (...items) => html`<div class="tk__acts">${items}</div>`;
export const stateTiles = (items) => html`<div class="stts">${items.map(([kind, title, text, more = null]) => html`<article class="stt">${ui.mark(kind)}<div><b>${title}</b><p>${text}</p>${more === null ? null : acts(more)}</div></article>`)}</div>`;
export const card = (title, body, { sub = null, end = null, help = null } = {}) => wfCard({ title, help, sub, end, body });
export const field = (label, control, { hint = null, wide = false } = {}) => html`<label class="field${wide ? " wide" : ""}"><span class="field__l">${label}</span>${control}${hint === null ? null : html`<span class="field__hint">${hint}</span>`}</label>`;
export const box = (name, value = "", { type = "text", ...attrs } = {}) => html`<input class="input" name="${name}" type="${type}" value="${value}"${Object.entries(attrs).map(([k, v]) => (v === false || v === null ? null : v === true ? html` ${k}` : html` ${k}="${v}"`))}>`;
export const pick = (name, options, value = null) => html`<select class="select" name="${name}">${options.map(([v, words]) => html`<option value="${v}"${v === value ? html` selected` : null}>${words}</option>`)}</select>`;
export const tick = (name, label, on = false) => html`<label class="field__check"><input type="checkbox" name="${name}"${on ? html` checked` : null}>${label}</label>`;
/** A form's own button: it works once the script has armed it, so without one no typed address lands in this page's own. A form that asks a page by its address (GET) needs none. */
export const send = (label, { scripted = true } = {}) => acts(ui.btn({ type: "submit", kind: "primary", label, scripted }));

/** A project's tag, in the colour its place in the projects file gives it, as on every other page. */
export function ptag(v, id) {
  if (typeof id !== "string") return "no project";
  if (id === "_other") return "every other project";
  const at = (payload(v).projects ?? []).findIndex((p) => p.id === id);
  return html`<span class="wf-ptag${at < 0 || at > 3 ? "" : ` wf-ptag--${at + 1}`}">${id}</span>`;
}

/**
 * Rows of a name, a bar as wide as its share of the largest, and its money. Dashed on the same scale, what plans carried at list
 * price, which is never in the money at the right.
 */
export function moneyRows(items) {
  const top = Math.max(1, ...items.flatMap((r) => [r.paidMicros ?? 0, r.planListMicros ?? 0]));
  const wide = (n) => Math.round((1000 * n) / top) / 10;
  return html`<ul class="sp-rows">${items.map((r) => html`<li class="sp-row"><span><b>${r.name}</b>${r.small ? html`<small>${r.small}</small>` : null}</span><svg class="sp-chart" height="12" aria-hidden="true"><rect class="sp-row__bed" width="100%" height="12" rx="6"></rect>${r.paidMicros > 0 ? html`<rect class="sp-row__fill" width="${wide(r.paidMicros)}%" height="12" rx="6"></rect>` : null}${r.planListMicros > 0 ? html`<rect class="sp-row__list" x="0.5%" y="1" width="${Math.max(0.5, wide(r.planListMicros) - 1)}%" height="10" rx="5"></rect>` : null}</svg><b>${paidText(r)}</b></li>`)}</ul>`;
}

/** A page of Spend's views with the range, the project and the paths it is on, changed by `over`. */
export function link(v, path, over = {}) {
  const q = { range: rangeOf(v), project: v.query?.project, by: path === hrefOf("insights-breakdown") ? v.query?.by : null, paths: v.query?.paths, ...over };
  if (path === hrefOf("insights-capacity")) delete q.project;
  const p = new URLSearchParams();
  for (const [k, value] of Object.entries(q)) if (value !== null && value !== undefined && value !== "") p.set(k, String(value));
  return `${path}?${p}`;
}

/** Spend's tab row: its four views, each keeping the range and the project it can take, and Models, which takes neither and is also current on Change models, as its card draws it. */
export function spendTabsRow(v) {
  return html`<nav class="wf-views" aria-label="Spend views">${SPEND_VIEWS.map(([name, path, label]) => html`<a href="${link(v, path)}"${v.page === name ? html` aria-current="page"` : null}>${label}</a>`)}<a href="${hrefOf("models")}"${["models", "models-all", "models-edit"].includes(v.page) ? html` aria-current="page"` : null}>Models</a></nav>`;
}
/** The row and, under it, the range and the project the whole page is about. Budget split has the envelope's window, not a range; a machine's hours are no project's. */
export function spendTabs(v) {
  const path = SPEND_VIEWS.find(([name]) => name === v.page)?.[1] ?? hrefOf("insights");
  const project = v.query?.project ?? null;
  const projects = (payload(v).projects ?? []).filter((p) => /^[a-z0-9][a-z0-9-]{0,31}$/.test(p?.id ?? ""));
  return html`${spendTabsRow(v)}<div class="flt sp-controls">${v.page === "insights-budget-split" ? null : ui.seg(INSIGHTS_RANGES.map((range) => ({ label: RANGE_WORDS[range], href: link(v, path, { range }), on: rangeOf(v) === range })), { label: "Range" })}${v.page === "insights-capacity" || projects.length === 0 && project === null ? null : ui.seg([{ label: "All projects", href: link(v, path, { project: null }), on: project === null }, ...projects.map((p) => ({ label: p.name ?? p.id, href: link(v, path, { project: p.id }), on: project === p.id })), ...(project !== null && !projects.some((p) => p.id === project) ? [{ label: project, href: link(v, path), on: true }] : [])], { label: "Projects" })}</div>${v.role !== "operator" && v.query?.paths === "full" ? note("Only an operator sees a folder's whole path. Here it is its last part.") : null}`;
}

/** What the sums on a page may miss, in one line, or null where nothing is: said once, beside the `≥` each of them carries. `plansSaid`: the plans file stands above it already. */
export function coverageNote(v, { plansSaid = false } = {}) {
  const n = numbersOf(v);
  const r = payload(v).records;
  const said = [
    !n.coverage.fleet && n.coverage.runsRead ? "These are this machine's runs alone." : null,
    n.coverage.short && n.coverage.runsRead ? (r?.partial ? html`Not every machine's runs could be read, so every sum is at least this much (≥).` : html`Every machine's runs are here since ${wholeTime(r?.fromMs)}. Before that some are missing, so every sum is at least this much (≥).`) : null,
    n.coverage.plansRead || plansSaid ? null : "The plans file does not load, so runs on a plan of its own count as paid.",
    n.newer > 0 ? `${newerSkippedSentence(n.newer)}: they are in no sum.` : null,
  ].filter(Boolean);
  return said.length === 0 ? null : note(html`${said.map((s, i) => html`${i > 0 ? " " : null}${s}`)}`);
}
export const runsWord = (n) => (whole(n) === null ? "runs not known" : plural(n, "run"));

/**
 * What was paid each day: a bar, dashed on top of today's what running jobs hold, the day cap across, and what was merged under each
 * day. A day nobody could read is a "?", never an empty bar.
 */
/** Past this many days a bar has no room for its own numbers. */
const DENSE_DAYS = 10;
export function daysChart(days, { capMicros = null, held = true, label = "Paid by day" } = {}) {
  const topOf = (d) => (d.paidMicros ?? 0) + (held && d.today ? d.heldMicros ?? 0 : 0);
  const top = Math.max(1, capMicros ?? 0, ...days.map(topOf));
  const n = Math.max(1, days.length);
  const tall = (m) => Math.round((m / top) * 150);
  const every = Math.ceil(n / 8);
  const dense = n > DENSE_DAYS;
  const at = (x) => `${Math.round(x * 100) / 100}%`;
  const merged = days.some((d) => d.merged !== null);
  const capY = 178 - tall(capMicros ?? 0);
  return html`<svg class="sp-chart" height="${merged && !dense ? 216 : 200}" role="img" aria-label="${label}">${capMicros === null ? null : html`<line class="sp-cap" x1="0" x2="100%" y1="${capY}" y2="${capY}"></line><text class="sp-ll" x="100%" y="${capY - 7}" text-anchor="end">day cap ${usd(capMicros)}</text>`}<line class="sp-base" x1="0" x2="100%" y1="178" y2="178"></line>${days.map((d, i) => {
    const [x, mid, h, up] = [((i + 0.18) / n) * 100, ((i + 0.5) / n) * 100, tall(d.paidMicros ?? 0), held && d.today ? tall(d.heldMicros ?? 0) : 0];
    const words = dayWords(d, { held });
    const shown = !dense || (n - 1 - i) % every === 0;
    return html`<g><title>${d.date}: ${words}</title>${d.paidMicros === null ? html`<text class="sp-gap" x="${at(mid)}" y="170" text-anchor="middle">?</text>` : html`<rect class="${d.estimated ? "sp-bar sp-bar--estimated" : "sp-bar"}" x="${at(x)}" y="${178 - Math.max(1, h)}" width="${at(64 / n)}" height="${Math.max(1, h)}" rx="${dense ? 2 : 7}"></rect>`}${up > 0 ? html`<rect class="sp-held" x="${at(x)}" y="${178 - h - up}" width="${at(64 / n)}" height="${up}" rx="${dense ? 2 : 7}"></rect>` : null}${dense || d.paidMicros === null ? null : html`<text class="sp-v" x="${at(mid)}" y="${170 - h - up}" text-anchor="middle">${marked(d.paidMicros, d)}</text>`}${shown ? html`<text class="sp-d" x="${at(mid)}" y="196" text-anchor="middle">${dayName(d.date)}</text>` : null}${!merged || dense ? null : d.merged === null ? html`<text class="sp-d" x="${at(mid)}" y="211" text-anchor="middle"><tspan class="sp-w">not known</tspan></text>` : html`<text class="sp-d sp-d--ok" x="${at(mid)}" y="211" text-anchor="middle">${mergedOf(d)} <tspan class="sp-w">merged</tspan></text>`}</g>`;
  })}</svg>`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "17 Dec", a UTC day: the counters' own day. */
export const dayName = (date) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
export const dayWords = (d, { held = true } = {}) => [marked(d.paidMicros, d), ...(d.notPriced > 0 && d.paidMicros !== null ? [`${plural(d.notPriced, "run")} not priced`] : []), ...(held && d.today ? [d.heldMicros === null ? "held money not known" : `${usd(d.heldMicros)} held`] : []), ...(d.planListMicros > 0 ? [`${usd(d.planListMicros)} at list price on plans`] : []), ...(d.creditRuns > 0 ? [creditOf(d.creditMicros)] : []), ...(d.mergedNotFollowed ? ["merges not known"] : d.merged === null ? [] : [`${mergedOf(d)} merged`])].join(", ");
/** Whether what was paid is not known whole: a run is not here, or one of them has no price. Then nothing of it is "nothing paid". */
export const paidInPart = ({ paid, gaps }) => paid === null || gaps || paid.notPriced > 0 || paid.paidMicros === null;
/** That no run of a range was `what` ("paid", "on a plan"; none for any run at all), said of the runs that are here where some are not. */
export const noRun = ({ gaps }, what, range) => `No run ${gaps ? `that is here ${what === null ? "is from" : `was ${what} in`}` : what === null ? "in" : `was ${what} in`} ${range}.`;
/** Why no skill has an amount: nothing was paid, which is known only where every run is here and was priced. */
export const noneSaid = ({ paid, gaps }, range) => (paid.paidMicros === null ? `No run ${gaps ? "that is here " : ""}could be priced, so what each skill paid is not known.` : paid.notPriced > 0 ? `${plural(paid.notPriced, "run")} could not be priced, and the others ${gaps ? "that are here " : ""}paid nothing.` : gaps ? "Not every run is here, and those that are paid nothing." : `Nothing was paid in ${range}.`);
/** What runs that were on no plan were, in words. */
export const offPlans = (n) => (n.gaps ? "no run that is here was on a plan" : n.paid.creditRuns > 0 || paidInPart(n) ? "no run was on a plan" : "every run was paid");
/** On a phone the numbers under the bars have no room for their word, so the key says it there (`.sp-nw`); null where none is drawn. */
export const mergedKey = (days) => (days.length <= DENSE_DAYS && days.some((d) => d.merged !== null) ? [null, "Under each day: how many were merged"] : null);
const mergedOf = (d) => `${d.mergedAtLeast ? "≥" : ""}${d.merged}`;
/** What the merged number does not say: changes whose end nobody could read are counted neither way. */
export function deliveredNote(d) {
  const said = [
    d.notKnown > 0 ? `Whether ${d.notKnown} more ${d.notKnown === 1 ? "was" : "were"} merged is not known, so ${d.notKnown === 1 ? "it is" : "they are"} not counted.` : null,
    d.undated > 0 ? `${d.undated} merged with no date ${d.undated === 1 ? "is" : "are"} left out.` : null,
    d.recordsGone === true ? "Some runs' own records are gone, so their project and what they cost are not known." : null,
  ].filter(Boolean);
  return html`${followedNote(d)}${said.length === 0 ? null : note(said.join(" "))}`;
}
/** What the merge counts miss: a day before runs were followed has none, and a run nobody followed may have opened what was merged since. */
export function followedNote(d) {
  if (d?.state !== "ready") return null;
  return html`${sinceNote(d)}${d.missedFromMs === null || d.missedFromMs === undefined ? null : note(`${d.followedHere === false ? "This console's own machine does not follow its runs. " : ""}What some runs since ${dayName(new Date(d.missedFromMs).toISOString().slice(0, 10))} delivered was not followed, so more may have been merged.`)}`;
}
const sinceNote = (d) => (d.followedFromMs !== null ? note(`What runs delivered is followed since ${dayName(new Date(d.followedFromMs).toISOString().slice(0, 10))}, so what was merged before that is not known.`) : null);
/** A model's id as its two halves: `provider/model`. */
export const modelParts = (id) => { const at = String(id ?? "").indexOf("/"); return at < 1 ? { model: id ?? "no model on record", provider: null } : { provider: id.slice(0, at), model: id.slice(at + 1) }; };

/** What the last portfolio snapshot gave of a project (#1318), a cell each; "not known" where it had none. */
export function evidenceCells(got, { agent = false } = {}) {
  // The mean of the merged ones it could price is no floor of the others', so an incomplete one is "in part" and never "≥".
  const { roadmap: r = null, itemCost: c = null, outcomes30d: o = null } = got ?? {};
  return {
    merged: o === null ? NOT_KNOWN : `${o.complete ? "" : "≥"}${o.merged}`,
    each: o === null ? NOT_KNOWN : o.costPerMergedMicros === null ? (o.merged === 0 ? "" : NOT_KNOWN) : `${usd(o.costPerMergedMicros)}${o.creditPerMergedMicros > 0 ? ` and ${creditOf(o.creditPerMergedMicros)}` : ""}${o.complete ? "" : ", in part"}`,
    // An agent's copy has neither the counts of a roadmap nor why there is none (issue #1759).
    lanes: agent && got && whole(r?.now) === null && whole(r?.next) === null ? LEFT_OUT_TEXT : r === null ? NOT_KNOWN : `${whole(r.now) ?? NOT_KNOWN} now, ${whole(r.next) ?? NOT_KNOWN} next`,
    cost: c === null ? NOT_KNOWN : `${usd(c.medianMicros)} median, ${usd(c.p80Micros)} p80${c.complete ? "" : ", in part"}${c.creditItems > 0 ? `; ${c.creditItems} more on included credit` : ""}`,
  };
}
