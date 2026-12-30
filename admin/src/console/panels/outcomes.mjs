/**
 * System, Runs, Outcomes (issue #1308; calm since issue #1713: the WorkOutcomesCalm card): what became of the work of 7, 30 or 90 days, and
 * whether it gets better. In sight:
 *   - `p-woc-held`, the pull requests as one drawing, a row a part of the row above it, and six numbers;
 *   - `p-woc-change`, what to change, a line each with its button, and gone where there is nothing;
 *   - `p-woc-better`, three numbers by week (`outcomesByWeek`), and `p-woc-for`, what the last weeks were for (week.mjs);
 *   - `p-woc-split`, where it goes well, by one of six names; `p-woc-runs`, the newest runs; `p-woc-rest`, the ways on.
 * And what their lines open: `p-woc-table` (every number, and the split in full), `p-woc-list` (the runs behind a number), `p-woc-week`,
 * `p-woc-missed` (what the numbers miss), `p-woc-learned` and `p-woc-words`.
 *
 * Every number is `outcomesView`'s, which is the worker's one report: nothing is counted here. A NUMBER NOBODY CAN VOUCH FOR IS NO
 * NUMBER: where a run may be missing (`short`), a count is at least what it says and a zero is "not known".
 */
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { outcomeModelOf } from "@edgehero/pi-dispatch/outcomes";
import { OUTCOME_DAYS, OUTCOME_ROWS, OUTCOME_SPLITS, leftNoChange } from "../../outcomes-view.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { FORGE_WORDS } from "../../new-task-view.mjs";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NO_CHANGE_WORD, outcomeAfterText, outcomeChecksText, outcomeReviewText, pullText, emptyText } from "../outcome-words.mjs";
import { wfCard } from "./automation-page.mjs";
import { changesOffered, hostSettingForm, outcomeParts, plural } from "./common.mjs";
import { NO_REPOSITORY, OUTCOME_STATES, countText, outcomeNumbers } from "./outcome-parts.mjs";
import { WHAT_IT_IS, jobTitle, moreLink, runLink, tableOf, taskOf } from "./fleet-parts.mjs";
import { slotOf } from "./overview.mjs";
import { sparkDrawn, sparkList } from "./bars.mjs";
import { changeLines, learnPanel, weekFor, weekPanel } from "./week.mjs";
import { projectTag } from "./runs.mjs";
import { NOT_KNOWN, creditOf, facts, fold, note, say, stateTiles, stats, usd, wholeTime } from "./spend-parts.mjs";

const small = (value, under) => html`${value}<small class="wt-n">${under}</small>`;
const of = (view) => view.data?.outcomes ?? { state: "unavailable" };
const daysOf = (view) => (OUTCOME_DAYS.includes(view.query?.days) ? view.query.days : OUTCOME_DAYS[0]);
const splitOf = (view) => (OUTCOME_SPLITS.some(([key]) => key === view.query?.by) ? view.query.by : OUTCOME_SPLITS[0][0]);
/** The names a reader may narrow by: an agent's token reads no repository, so no address or chip of its page has one. */
const splitsOf = (view) => OUTCOME_SPLITS.filter(([key]) => view.role !== "agent" || key !== "repository");
const narrowedOf = (view) => splitsOf(view).filter(([key]) => typeof view.query?.[key] === "string");
/** This page with `over` on top of what it is narrowed to; another window, split or name starts the list at its first page. */
function here(view, over = {}, anchor = null) {
  const q = view.query ?? {};
  const all = { days: daysOf(view), by: q.by, show: q.show, week: q.week, of: q.of, ...Object.fromEntries(splitsOf(view).map(([key]) => [key, q[key]])), ...over };
  return `${hrefOf("outcomes", Object.fromEntries(Object.entries(all).filter(([, value]) => value !== null && value !== undefined).map(([k, value]) => [k, String(value)])))}${anchor === null ? "" : `#${anchor}`}`;
}

const NOTHING = "No run that is followed ended in these days.";
export const FORGES_ELSEWHERE = "GitLab and Azure DevOps";

// ---- what the runs delivered ---------------------------------------------------------------------------------------------------

/** The row of the runs whose own record is gone, in a split by what only that record says. */
const NOT_RECORDED = "not recorded";
/** A split's name for a row or a filter's chip: a project's tag, an automation's own name, else the value as it is. */
function nameOf(view, split, key, label = null) {
  if (split === "project") return key === null || key === "~" ? "no project" : PROJECT_ID_RE.test(key) ? projectTag(key, view) : key;
  if (key === null) return { trigger: "no automation on record", flow: "no skill", model: "no model on record" }[split] ?? NOT_RECORDED;
  if (split === "forge") return FORGE_WORDS[key] ?? key;
  if (split === "repository") return key.slice(key.indexOf(":") + 1);
  if (split === "model") { const { model, agent } = outcomeModelOf(key); return agent === null ? key : `${model}, with ${agentLabel(agent)}`; }
  if (split !== "trigger") return key;
  const row = /^rule:(\d+)$/.exec(key);
  return label ?? (row !== null ? `Trigger ${Number(row[1]) + 1}` : `Schedule ${key.slice("cron:".length)}`);
}
const applied = (view) => {
  const on = narrowedOf(view);
  if (on.length === 0) return null;
  const labels = of(view).names ?? [];
  const chip = ([key, label]) => ui.fchip({ label, value: String(nameText(view, key, view.query[key], labels)), href: here(view, { [key]: null, show: view.query?.show }) });
  return html`<div class="wf-chips" role="group" aria-label="Narrowed to">${on.map(chip)}</div>`;
};
/** The same as plain text, for a chip. */
const nameText = (view, split, key, names) => (split === "project" ? (key === "~" ? "no project" : key) : nameOf(view, split, key, names.find((n) => n.key === key)?.label ?? null));

const windowSeg = (view) => ui.seg(OUTCOME_DAYS.map((n) => ({ label: `${n} days`, href: here(view, { days: n }), on: n === daysOf(view) })), { label: "Window" });

export function outcomesTable(view) {
  const o = of(view);
  if (o.state !== "ready") return html``;
  const draw = (body) => wfCard({ title: "Every number", body: html`${body}${splitTable(view)}` });
  const from = html`Runs that ended from ${wholeTime(o.coverage.fromMs)} to ${wholeTime(o.coverage.toMs)}, and what became of their pull requests since.`;
  if (o.totals.runs === 0) return draw(html`${say(o.short ? `${NOTHING} Whether others did is not known.` : NOTHING)}${note(from)}`);
  const linked = (x) => (x.key !== null && x.n > 0 ? html`<a class="link" href="${here(view, { show: x.key }, "p-woc-list")}">${x.value}</a>` : x.value);
  const under = (x) => (x.noCost ? html`<a class="link" href="${here(view, { show: "no-cost" }, "p-woc-list")}">${x.under}</a>` : x.under);
  const all = outcomeNumbers(o.totals, o).map((x) => [x.title, linked(x), under(x), x.tone ?? null]);
  const least = o.short ? " Some of what ran may be missing, so a count is at least (≥) what it says, and a zero is not known." : "";
  return draw(html`${stats(all.slice(0, 6))}${stats(all.slice(6))}${note(from)}${note(`Spend counts a merge on its day, so its number can differ.${least}`)}`);
}

// ---- what these numbers miss ---------------------------------------------------------------------------------------------------

const REASONS = Object.freeze({
  "run-records-missing": () => ["fix", "Some runs' own records are gone", "Their project, automation, skill, model and cost are not known. A split by one of those has them in a row of their own, and a page narrowed to one does not count them."],
  "run-history-unavailable": () => ["fix", "The run history could not be read", "No task, automation or cost is known of any run here."],
  "run-history-partial": () => ["fix", "Not every machine's runs could be read", "A run that is missing may have worked on one of these pull requests."],
  "outcomes-unread": () => ["fix", "Not every look got an answer", "What some runs changed, or how their pull requests ended, could not be read on the forge."],
  "pull-requests-cut": () => [null, "Some pull requests are older than the records", "What they cost and whether they were merged at the first pass is not known."],
  "outcomes-index-lost": () => ["fix", "A part of the record was lost", "Valkey lost a part of what was kept. It is a gap, never fewer runs."],
  "outcomes-missing": () => ["fix", "Some records are gone before their time", "What those runs delivered is not known."],
  "outcomes-trimmed": () => [null, "The oldest records made room for new ones", "The runs they were of are in no number."],
  "outcomes-newer": () => ["fix", "Some were written by a newer pi-dispatch", "This console does not read them yet. Upgrade it to count them."],
});
const REASONS_BESIDE = Object.freeze(["window-cut", "runs-not-followed", "costs-unknown", "touches-unknown"]);

/** The form that turns a machine's own setting on or off, for an operator who can change it, where this console's machine is off. */
export const followForm = (view, id) => (changesOffered(view)
  ? fold("Follow what runs deliver", hostSettingForm(view, { id, key: "PI_OUTCOMES", values: [{ value: "1", label: "On" }, { value: "0", label: "Off" }], label: "What its runs deliver", cls: "wf-set" }), { sub: "each machine has its own" })
  : null);

export function outcomesMissing(view) {
  const o = of(view);
  const forges = (rows) => {
    const [words, n] = [rows.map((r) => `${plural(r.runs, "run")} on ${FORGE_WORDS[r.forge]}`).join(" and "), rows.reduce((sum, r) => sum + r.runs, 0)];
    return [null, FORGES_ELSEWHERE, n === 0 ? "They are not followed yet: a run on one of them is in no number and no share." : `${words} ${n === 1 ? "is" : "are"} in no number and no share: what ${n === 1 ? "it" : "they"} delivered is not followed yet.`];
  };
  const tiles = [];
  if (o.state !== "ready") tiles.push(forges([]));
  else {
    const c = o.coverage;
    tiles.push(forges(c.elsewhere));
    if (o.short) tiles.push([null, "Not every run was read", "A count is at least what it says. A share, a time and a cost are of the runs that were read."]);
    if (c.cut) tiles.push([null, `Less than ${o.days} days are on record`, html`These numbers begin at ${wholeTime(c.fromMs)}. What ran before is in none of them.`]);
    if (c.unfollowed > 0) tiles.push(["fix", `${plural(c.unfollowed, "run")} ${c.unfollowed === 1 ? "was" : "were"} not followed`, html`${c.unfollowedFromMs === null ? null : html`Since ${wholeTime(c.unfollowedFromMs)}. `}What ${c.unfollowed === 1 ? "it" : "they"} did is not known, so each count is at least (≥) what it says, and none is said to be zero.`]);
    if (!o.followedHere) tiles.push([null, "This console's own machine does not follow its runs", "What they deliver is in no number. Each machine has its own setting (PI_OUTCOMES)."]);
    for (const reason of c.reasons) if (!REASONS_BESIDE.includes(reason)) tiles.push(Object.hasOwn(REASONS, reason) ? REASONS[reason]() : ["fix", "Something is missing", `This release has no words for it: ${reason}.`]);
  }
  return wfCard({ title: "What the numbers miss", body: html`${stateTiles(tiles)}${o.state === "off" || (o.state !== "unavailable" && o.followedHere === false) ? followForm(view, "wo-outcomes") : null}` });
}

// ---- the split -----------------------------------------------------------------------------------------------------------------

/** The split in full, under the numbers it splits. */
function splitTable(view) {
  const o = of(view);
  if (o.state !== "ready" || o.totals.runs === 0) return null;
  const split = splitOf(view);
  const label = OUTCOME_SPLITS.find(([key]) => key === split)[1];
  const end = ui.seg(OUTCOME_SPLITS.map(([key, words]) => ({ label: words, href: here(view, { by: key }, "p-woc-table"), on: key === split })), { label: "Split by" });
  const draw = (body) => html`<div class="flt"><h3 class="wf-h3">${`By ${label.toLowerCase()}`}</h3>${end}</div>${body}`;
  if (o.by.rows === null) return draw(say(`${NO_REPOSITORY}, so this split is left out.`));
  const num = (words) => ({ words, num: true });
  const cell = (x) => (x.under === null ? x.value : small(x.value, x.under));
  const rows = o.by.rows.map((g) => {
    const by = Object.fromEntries(outcomeNumbers(g, o).map((x) => [x.title, x]));
    const blank = (title) => (g.pullRequests === 0 && !o.short ? "" : cell(by[title]));
    const cost = by["Paid, each merged"];
    const name = g.recorded ? nameOf(view, split, g.key, g.label ?? null) : NOT_RECORDED;
    // A name with a value of its own narrows the page; runs of no project are asked for by "~", as Zero touch does. A run whose
    // record is gone has no name to ask for it by.
    const to = g.key ?? (g.recorded && split === "project" ? "~" : null);
    return [to === null ? name : html`<a class="link" href="${here(view, { [split]: to })}">${name}</a>`, by["Pull requests"].value, by.Merged.value, blank("Merge share"), blank("First pass"),
      g.pullRequests === 0 && !o.short ? "" : by["Time to merge"].value, g.pullRequests === 0 && !o.short ? "" : cell({ value: cost.value, under: cost.under === "every run on it" ? null : cost.under }), by[NO_CHANGE_WORD].value];
  });
  return draw(html`${tableOf(`What the runs delivered, by ${label.toLowerCase()}`, [label, num("Pull requests"), num("Merged"), num("Merge share"), num("First pass"), num("Time to merge"), num("Paid, each merged"), num("No change")], rows, { cls: "wt--refs" })}${note("A name narrows the whole page to it. A pull request counts in each row a run on it belongs to, so rows may add up to more than the total.")}`);
}

// ---- the runs behind them ------------------------------------------------------------------------------------------------------

/** What the list shows, by the number that was opened. */
export const SHOW_WORDS = Object.freeze({
  pulls: "on a pull request", merged: "on a merged pull request", closed: "on a pull request closed unmerged", open: "on an open pull request", "first-pass": "on a pull request merged at the first pass",
  "no-touch": "on a pull request merged with no touch", "no-change": "that completed with no change", reverted: "on a merged pull request that was reverted", "checks-failed": "on a merged pull request whose checks failed after it",
  stable: "on a merged pull request that stayed", "no-cost": "on a merged pull request with no known cost",
});
/** A row's one mark: something went wrong with its work, it was merged and stands, or nothing to say. */
const markOf = (r) => (r.outcome === "failed" || r.checks?.state === "failed" && r.pull?.delivery !== "merged" || ["reverted", "checks-failed"].includes(r.pull?.after) ? "fix" : r.pull?.delivery === "merged" ? "ready" : null);
function pullCell(view, r) {
  if (r.pull === null) return r.delivery === "none" ? (r.change === "pushed" ? small("none", "it pushed a branch") : "none") : emptyText(r.pending);
  const target = r.pull.repo === null ? null : `${r.pull.repo.slice(r.pull.repo.indexOf(":") + 1)}#${r.pull.number}`;
  const url = target === null ? null : forgeLinkOf({ kind: r.forge, target }, view.env ?? {});
  return small(typeof url === "string" ? ui.outLink({ href: url, label: `#${r.pull.number}` }) : `#${r.pull.number}`, pullText(r.pull));
}
const endedWord = (r) => (leftNoChange(r, r.change) ? NO_CHANGE_WORD : r.outcome === null ? "its record is gone" : outcomeParts({ outcome: r.outcome, reason: r.reason }).word);
function rowOf(view, r) {
  const untouched = r.pull === null && r.change === "none";
  const checks = outcomeChecksText(r.checks, r.pending).text;
  const task = r.target === null ? (r.project === null ? (view.role === "agent" ? "not shown" : NOT_KNOWN) : projectTag(r.project, view)) : taskOf(view, { kind: r.kind, target: r.target, project: r.project });
  const paid = r.billedMicros === null ? NOT_KNOWN : usd(r.billedMicros);
  return [slotOf(view, markOf(r)), small(task, endedWord(r)), runLink(r.runId), pullCell(view, r),
    untouched ? "" : r.checksEditable === true ? small(checks, "it changed CI or review files") : checks, untouched ? "" : outcomeReviewText(r.review, r.pending),
    r.pull?.delivery === "merged" ? outcomeAfterText(r.pull.after, r.pending) : "", r.creditMicros > 0 ? small(paid, creditOf(r.creditMicros)) : r.notionalMicros > 0 ? small(paid, `${usd(r.notionalMicros)} on a plan`) : paid];
}
const WORDS = Object.freeze([
  ["Passed at the head", "The repository's own checks, at the commit the run left. Never \"verified\"."],
  ["First time right, or first pass", "Merged as the first run that pushed left it, with no later push."],
  ["Without you, or no touch", "No person answered, approved, steered or ran one of its runs again."],
  ["Review", "The second agent's, under a merge grant. Never a person's."],
  ["Held for 7 days, or stable", "7 days after the merge, with no revert and no failed check on the merge commit."],
  ["Not read yet", "A look is still to come."],
  ["Not known", "It was asked for and not told, or no look is left."],
]);

export function outcomesList(view) {
  const o = of(view);
  if (o.state !== "ready" || o.totals.runs === 0) return html``;
  const l = o.list;
  const all = l.show === null ? null : html` <a class="link" href="${here(view, { show: null }, "p-woc-list")}">Show every run</a>.`;
  const first = (l.part - 1) * OUTCOME_ROWS + 1;
  const what = l.show === null
    ? html`Every run of these days that is followed: ${String(l.runs)}, on ${plural(l.pulls, "pull request")}. A number above lists its own.`
    : html`${plural(l.runs, "run")} ${SHOW_WORDS[l.show]}${l.pulls > 0 ? `, ${plural(l.pulls, "pull request")} in all` : ""}.${all}`;
  const heads = [{ name: WHAT_IT_IS }, "Task", "Run", "Pull request", "Checks", "Review", "After the merge", { words: "Paid", num: true }];
  const page = (n) => here(view, { part: n > 1 ? n : null }, "p-woc-list");
  const pager = l.parts > 1 ? html`<div class="tbl-foot"><span>${String(first)} to ${String(first + l.rows.length - 1)} of ${String(l.runs)}</span>${ui.pager({ newer: l.part > 1 ? page(l.part - 1) : null, older: l.part < l.parts ? page(l.part + 1) : null })}</div>` : null;
  return wfCard({ title: "The runs behind them", body: html`${note(what)}${l.rows.length === 0 ? null : tableOf("The runs behind the numbers", heads, l.rows.map((r) => rowOf(view, r)), { cls: "wt--refs" })}${pager}` });
}

/** `p-woc-words`: what each word on the page means. */
export const outcomesWords = () => wfCard({ title: "The words", body: facts(WORDS) });

// ---- the page itself (issue #1713) ---------------------------------------------------------------------------------------------

/** Fewer pull requests than this are said as counts, never as a share: one more or less would move it by a tenth. */
export const SHARE_LEAST = 10;
/** The most things to change and lines of the split on the page, and the most projects its row of filters names. */
const FIRST = Object.freeze({ change: 3, split: 5, projects: 4 });
const more = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const share = (n, all) => (all < SHARE_LEAST ? `${n} of ${all}` : `${Math.round((100 * n) / all)}%`);

/** The window and the project the whole page is of, over its first panel, and any other name it is narrowed to. */
function picks(view) {
  const on = view.query?.project ?? null;
  const all = (view.data?.snapshot?.projects?.projects ?? []).map((p) => p?.id).filter((id) => typeof id === "string");
  const shown = [...all.slice(0, FIRST.projects), ...all.slice(FIRST.projects).filter((id) => id === on), ...(on !== null && !all.includes(on) ? [on] : [])];
  const seg = shown.length === 0 ? null : ui.seg([{ label: "All projects", href: here(view, { project: null }), on: on === null }, ...shown.map((id) => ({ label: id === "~" ? "no project" : id, href: here(view, { project: id }), on: id === on }))], { label: "Project" });
  const others = narrowedOf(view).filter(([key]) => key !== "project" || seg === null);
  const labels = of(view).names ?? [];
  const chips = others.length === 0 ? null : html`<div class="wf-chips" role="group" aria-label="Narrowed to">${others.map(([key, label]) => ui.fchip({ label, value: String(nameText(view, key, view.query[key], labels)), href: here(view, { [key]: null }) }))}</div>`;
  return html`<div class="flt oc-p">${windowSeg(view)}${seg}</div>${chips}`;
}

/**
 * Whole parts of a bar of `total` for `counts`, all of them `total` together and each count above zero at least its own `least` (one
 * number for every part, or a list of them). Where those leasts do not fit, each part is as wide as the next: none is ever left out.
 */
export function partsOf(counts, total, least = LEAST) {
  const all = counts.reduce((a, b) => a + b, 0);
  if (all === 0) return counts.map(() => 0);
  const asked = counts.map((n, i) => (n === 0 ? 0 : Array.isArray(least) ? least[i] : least));
  const some = counts.filter((n) => n > 0).length;
  const floor = asked.reduce((a, b) => a + b, 0) <= total ? asked : counts.map((n) => (n === 0 ? 0 : Math.max(1, Math.floor(total / some))));
  const out = counts.map((n, i) => (n === 0 ? 0 : Math.max(floor[i], Math.round((n / all) * total))));
  // What the rounding is off by is taken from, or given to, the part with the most to spare, a step at a time.
  const spare = () => out.reduce((best, w, i) => (counts[i] > 0 && (best === -1 || w - floor[i] > out[best] - floor[best]) ? i : best), -1);
  for (let off = total - out.reduce((a, b) => a + b, 0); off !== 0; off -= Math.sign(off)) {
    const i = spare();
    if (off < 0 && out[i] <= 1) break;
    out[i] += Math.sign(off);
  }
  return out;
}
/** The least width of a part a person can still press, of the 48 a row has. */
const LEAST = 3;
const ICE = 48;
/** From which width a part has room for its word beside its count: a short word, and one of three or four words. On a phone only the widest has. */
const wordFrom = (words) => (words.length > 9 ? 18 : 12);
const PHONE_WORD = 24;

/** What became of the pull requests: a row is a part of the row above it, and a width is a count. Each part opens its runs. */
function ices(view, o) {
  const t = o.totals;
  const unsaid = Math.max(0, t.pullRequests - t.merged - t.closedUnmerged - t.open);
  const part = ([cls, n, words, show, width]) => {
    if (n === 0 || width === 0) return null;
    const inner = html`<b>${n}</b><span>${words}</span>`;
    const c = `ice ice--${cls} ice--n${width}${width < wordFrom(words) ? " ice--s" : width < PHONE_WORD ? " ice--m" : ""}`;
    return show === null ? html`<div class="${c}" title="${`${words}: ${n}`}">${inner}</div>` : html`<a class="${c}" href="${here(view, { show }, "p-woc-list")}" title="${words}" aria-label="${`${countText(n, o.short)} ${words}`}">${inner}</a>`;
  };
  const wide = (rows, total, least) => { const w = partsOf(rows.map((r) => r[1]), total, least); return rows.map((r, i) => [...r, w[i]]); };
  const after = [["stable", t.stable, "held for 7 days", "stable"], ["watched", t.watching, "still watched", null], ["reverted", t.reverted, "reverted", "reverted"], ["late", t.checksFailed, "checks failed after", "checks-failed"], ["unknown", t.afterUnknown, "not known", null]];
  // The merged part has room for each thing that became of the merged ones, however few they are: those stand right under it.
  const second = wide([["merged", t.merged, "merged", "merged"], ["open", t.open, "open", "open"], ["closed", t.closedUnmerged, "closed", "closed"], ["unknown", unsaid, "not known", null]], ICE, [LEAST * Math.max(1, after.filter((r) => r[1] > 0).length), LEAST, LEAST, LEAST]);
  const under = second[0][4];
  const third = under === 0 ? [] : wide(after, under);
  const row = (name, cells) => html`<li><small>${name}</small><div>${cells}</div></li>`;
  const rest = ICE - under;
  // A part too narrow for its word has it here: on a computer those, on a phone every one but the widest.
  const key = [...second, ...third].filter((r) => r[1] > 0 && !(r[0] === "merged" && r[4] >= PHONE_WORD));
  // Both rows may have a part that is not known: the narrower of the two says whether its word has to stand here.
  const seen = key.filter((r) => key.find((x) => x[0] === r[0] && x[4] === Math.min(...key.filter((y) => y[0] === r[0]).map((y) => y[4]))) === r);
  return html`<ul class="ices">${row("Pull requests", part(["all", t.pullRequests, "worked on", "pulls", ICE]))}${row("What became of them", second.map(part))}${third.length === 0 ? null : row("After the merge", html`${third.map(part)}${rest === 0 ? null : html`<i class="ice--none ice--n${rest}"></i>`}`)}</ul>${seen.length === 0 ? null : html`<p class="ice-k">${seen.map((r) => html`<span${r[4] >= wordFrom(r[2]) ? html` class="ice-w"` : null}><i class="ice--${r[0]}"></i>${r[2]}</span>`)}</p>`}`;
}

const wholeHours = (time) => time.replace(/ 0m$/, "");

/** `p-woc-held`: what became of the pull requests, and six numbers of them. */
export function outcomesHeld(view) {
  const o = of(view);
  const draw = (body, end = null) => html`${picks(view)}${wfCard({ title: "What became of it", end, body })}`;
  if (o.state !== "ready") return draw(html`${stateTiles([OUTCOME_STATES[o.state]])}${o.state === "off" ? followForm(view, "wo-held") : null}`);
  const t = o.totals;
  if (t.runs === 0) return draw(html`${say(o.short ? `${NOTHING} Whether others did is not known.` : NOTHING)}${daysOf(view) === 90 ? null : html`<div class="tk__acts">${ui.btn({ kind: "sm", href: here(view, { days: daysOf(view) === 7 ? 30 : 90 }), label: daysOf(view) === 7 ? "30 days" : "90 days" })}</div>`}`);
  const every = more("#p-woc-table", "Every number");
  const fact = (value, words, show = null) => html`<span>${show === null ? html`<b>${value}</b> ${words}` : html`<a href="${here(view, { show }, "p-woc-list")}"><b>${value}</b> ${words}</a>`}</span>`;
  const by = Object.fromEntries(outcomeNumbers(t, o).map((x) => [x.title, x]));
  const passes = t.merged - t.firstPassUnknown;
  const touches = t.merged - t.touchUnknown;
  const known = (value) => value !== NOT_KNOWN;
  const facts_ = [
    ...(t.merged === 0 ? [] : [
      passes === 0 ? null : t.firstPass === 0 && o.short ? fact("?", "first time right") : fact(share(t.firstPass, passes), passes < SHARE_LEAST ? "first time right" : `of ${passes} first time right`, "first-pass"),
      touches === 0 ? null : t.mergedNoTouch === 0 && o.short ? fact("?", "without you") : fact(`${t.mergedNoTouch} of ${touches}`, "without you", "no-touch"),
      known(by["Time to merge"].value) ? fact(wholeHours(by["Time to merge"].value), "to merge") : null,
      known(by["Paid, each merged"].value) ? fact(by["Paid, each merged"].value, t.costUnknown > 0 || t.costInDoubt > 0 ? "paid each, in part" : "paid each") : fact("?", "paid each"),
      t.notionalPerMergedMicros > 0 ? fact(usd(t.notionalPerMergedMicros), "list price, on plans") : null,
    ]),
    t.completed === 0 ? null : t.noChange === 0 && o.short ? fact("?", "runs changed nothing") : fact(`${t.noChange} of ${t.completed}`, "runs changed nothing", "no-change"),
  ];
  return draw(html`${t.pullRequests === 0 ? say(o.short ? "No pull request is known in these days." : "No pull request in these days.") : ices(view, o)}<p class="wk__tot oc-f">${facts_}</p>${o.short ? note("Counts are at least this.") : null}`, every);
}

/** The runs in no number: how many. Why is behind the line, forge by forge. */
function uncounted(o) {
  if (o.state !== "ready") return null;
  const elsewhere = o.coverage.elsewhere.reduce((n, r) => n + r.runs, 0);
  const n = elsewhere + o.coverage.unfollowed;
  if (n === 0) return null;
  return { mark: "attention", href: "#p-woc-missed", title: `${plural(n, "run")} ${n === 1 ? "is" : "are"} in no number`, small: null, button: ui.btn({ kind: ["sm"], href: "#p-woc-missed", label: "See them" }) };
}
/** `p-woc-change`: what to change, and nothing at all where there is nothing. */
export function outcomesChange(view) {
  const all = changeLines(view);
  const missed = uncounted(of(view));
  const rows = [...all.slice(0, FIRST.change - (missed === null ? 0 : 1)), ...(missed === null ? [] : [missed])];
  const left = all.length + (missed === null ? 0 : 1) - rows.length;
  // What was learned comes first, so where one of those is left over its own part names them all; the week names the rest.
  return rows.length === 0 ? html`` : wfCard({ title: "What to change", body: html`${ui.lineList(rows, { say: true })}${moreLink(left, all[all.length - left]?.href === "#p-woc-learned" ? "#p-woc-learned" : "#p-woc-week")}` });
}

const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
const dayWords = (ms) => `${new Date(ms).getUTCDate()} ${MONTHS[new Date(ms).getUTCMonth()]}`;
/** `p-woc-better`: three numbers by week. A week with no merge breaks the line: it has no share, and is not a zero. */
export function outcomesBetter(view) {
  const o = of(view);
  if (o.state !== "ready" || o.totals.runs === 0) return html``;
  const weeks = o.weeks?.weeks ?? [];
  const title = "Does it get better?";
  const pct = (v) => `${Math.round(v)}%`;
  const share_ = (n, all) => (all === 0 ? null : (100 * n) / all);
  const rows = [
    { title: "First time right", show: "first-pass", values: weeks.map((w) => share_(w.firstPass, w.firstPassKnown)), week: (w) => share(w.firstPass, w.firstPassKnown) },
    { title: "Without you", show: "no-touch", values: weeks.map((w) => share_(w.noTouch, w.touchKnown)), week: (w) => share(w.noTouch, w.touchKnown) },
    { title: "Paid each", show: "merged", values: weeks.map((w) => (w.priced === 0 ? null : w.billedMicros / w.priced)), week: (w) => usd(w.billedMicros / w.priced) },
  ].filter((r) => sparkDrawn(r.values));
  if (rows.length === 0) return wfCard({ title, body: note(weeks.length >= 3 ? "A line needs a merge in 3 different weeks." : `A line needs 3 whole weeks${o.weeks === null ? "" : `. There will be one from ${dayWords(o.weeks.fromMs + 21 * 86_400_000)}`}.`) });
  const line = (r) => {
    const first = r.values.findIndex((v) => v !== null), last = r.values.findLastIndex((v) => v !== null);
    return { href: here(view, { show: r.show, days: 90 }, "p-woc-list"), title: r.title, values: r.values, says: (_, i) => r.week(weeks[i]), now: r.week(weeks[last]), before: `${r.week(weeks[first])}, ${dayWords(weeks[first].toMs)}` };
  };
  return wfCard({ title, sub: `${weeks.length} weeks`, body: sparkList(rows.map(line)) });
}

/** `p-woc-split`: where it goes well, by one name: each one's pull requests as a bar, how many were right at once, how long and what it cost. */
export function outcomesSplit(view) {
  const o = of(view);
  if (o.state !== "ready" || o.totals.pullRequests === 0) return html``;
  const split = splitOf(view);
  const chips = html`<div class="gl-pick" role="group" aria-label="Split by">${splitsOf(view).map(([key, words]) => html`<a class="chip${key === split ? " chip--on" : ""}" href="${here(view, { by: key }, "p-woc-split")}"${key === split ? html` aria-current="true"` : null}>${words}</a>`)}</div>`;
  const draw = (body, end = null) => wfCard({ title: "Where it goes well", end, body: html`${chips}${body}` });
  if (o.by.rows === null) return draw(note(`${NO_REPOSITORY}.`));
  const rows = o.by.rows.filter((g) => g.pullRequests > 0);
  const most = Math.max(1, ...rows.map((g) => g.merged + g.open + g.closedUnmerged));
  const bar = (g) => {
    let at = 0;
    const parts = [["merged", g.merged], ["open", g.open], ["closed", g.closedUnmerged]].filter(([, n]) => n > 0);
    return html`<svg class="oc-b" height="14" width="100%" role="img" aria-label="${parts.map(([k, n]) => `${n} ${k}`).join(", ") || "not known"}">${parts.map(([k, n]) => { const x = at; at += n; return html`<rect class="oc--${k}" x="${ui.svgNum((x / most) * 100, 0, 100)}%" width="${ui.svgNum((n / most) * 100 - 0.6, 0.4, 100)}%" height="14" rx="3"/>`; })}</svg>`;
  };
  const row = (g) => {
    const by = Object.fromEntries(outcomeNumbers(g, o).map((x) => [x.title, x.value]));
    const passes = g.merged - g.firstPassUnknown;
    const to = g.key ?? (g.recorded && split === "project" ? "~" : null);
    const name = g.recorded ? nameOf(view, split, g.key, g.label ?? null) : NOT_RECORDED;
    const none = (v) => (g.merged === 0 ? "" : v === NOT_KNOWN ? "?" : v);
    return html`<li><a href="${to === null ? "#p-woc-table" : here(view, { [split]: to })}"><span class="oc-n">${name}</span>${bar(g)}<b>${by.Merged === NOT_KNOWN ? "?" : by.Merged}</b><span>${g.merged === 0 || passes === 0 ? null : html`<b>${share(g.firstPass, passes)}</b>${passes < SHARE_LEAST ? null : html`<small>${g.firstPass} of ${passes}</small>`}`}</span><span>${none(wholeHours(by["Time to merge"]))}</span><span>${none(by["Paid, each merged"])}</span></a></li>`;
  };
  return draw(html`<ul class="oc${split === "project" || split === "forge" ? "" : " oc--w"}"><li class="oc-h" aria-hidden="true"><span></span><span></span><span>Merged</span><span>First time right</span><span>To merge</span><span>Paid each</span></li>${rows.slice(0, FIRST.split).map(row)}</ul>${rows.length > FIRST.split ? html`<a class="cl-more" href="#p-woc-table">${rows.length - FIRST.split} more</a>` : null}`, more("#p-woc-table", "In full"));
}

/** What became of one run's work, for its line: `[mark, how it was delivered, where that stands]`. */
function became(r) {
  const p = r.pull;
  if (p === null) return [r.outcome === "failed" ? "fix" : null, endedWord(r), r.delivery === "none" ? "" : emptyText(r.pending)];
  if (p.delivery === "merged") return [["reverted", "checks-failed"].includes(p.after) ? "fix" : "ready", pullText(p), outcomeAfterText(p.after, r.pending)];
  return [p.delivery === "closed" ? null : p.delivery === "open" ? "run" : "fix", p.delivery === "open" ? `checks ${outcomeChecksText(r.checks, r.pending).text}` : pullText(p), p.delivery === "open" ? "open" : p.delivery === "closed" ? "closed" : NOT_KNOWN];
}
/** `p-woc-runs`: the newest runs, each with what became of its work. */
export function outcomesRuns(view) {
  const o = of(view);
  if (o.state !== "ready" || o.totals.runs === 0) return html``;
  const rows = o.newest.map((r) => {
    const [mark, how, state] = became(r);
    const at = r.pull?.repo ? `${r.pull.repo.slice(r.pull.repo.lastIndexOf("/") + 1)}#${r.pull.number}` : r.pull ? `#${r.pull.number}` : r.project;
    const title = r.target === null && r.project === null ? html`<span class="code">${r.runId}</span>` : jobTitle(view, { kind: r.kind, target: r.target ?? r.project, project: r.project, jobId: r.runId });
    return { mark: slotOf(view, mark), href: `/run?${new URLSearchParams({ id: r.runId })}`, title, small: [at, how].filter((x) => typeof x === "string" && x !== "").join(", "), end: state === "" ? null : html`<small>${state}</small>` };
  });
  return wfCard({ title: "The runs behind it", end: more(here(view, { show: null, part: null }, "p-woc-list"), `All ${o.totals.runs}`), body: ui.lineList(rows, { say: true }) });
}

/** `p-woc-rest`: the ways on, each with its value now. */
export function outcomesRest(view) {
  const o = of(view), ready = o.state === "ready", w = view.data?.week, l = view.data?.learned;
  const gaps = ready ? o.coverage.elsewhere.length + (o.coverage.unfollowed > 0 ? 1 : 0) + (o.coverage.cut ? 1 : 0) + o.coverage.reasons.filter((r) => !REASONS_BESIDE.includes(r)).length : 0;
  // What was learned and can be made a rule is a line of What to change already.
  const learnt = view.role !== "operator" ? 0 : l?.state === "unread" || !Array.isArray(l?.list) ? null : l.list.filter((one) => one.answer !== "propose").length;
  const kinds = w?.state === "ready" ? (w.finished.none === 0 ? null : `${plural(w.finished.none, "task")} ${w.finished.none === 1 ? "fits" : "fit"} no rule`) : null;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "eye", title: "What the numbers miss", small: gaps === 0 && ready ? "2 forges" : ready ? plural(gaps, "thing") : null, href: "#p-woc-missed" },
    w?.project ? { icon: "tag", title: "Kinds of work", small: kinds, href: hrefOf("project-kinds", { id: w.project }) } : null,
    { icon: "info", title: "The words", href: "#p-woc-words" },
    learnt === 0 ? null : { icon: "flag", title: "What it learned", small: learnt === null ? "not known" : plural(learnt, "pattern"), href: "#p-woc-learned" },
    ready || o.state === "off" ? { icon: "globe", title: "Following runs", small: o.followedHere ? "on here" : "off here", href: "#p-woc-missed" } : null,
    ready && o.totals.merged > 0 ? { icon: "clock", title: "Merged with checks that failed after", small: o.totals.checksFailed === 0 ? (o.short || o.totals.afterUnknown > 0 ? "none known" : "none") : countText(o.totals.checksFailed, o.short), href: here(view, { show: "checks-failed" }, "p-woc-list") } : null,
    { icon: "runs", title: "Zero touch", href: hrefOf("zero-touch") },
  ]) });
}

export const OUTCOME_PANELS = Object.freeze([
  ["p-woc-held", outcomesHeld], ["p-woc-change", outcomesChange], ["p-woc-better", outcomesBetter], ["p-woc-for", weekFor], ["p-woc-split", outcomesSplit], ["p-woc-runs", outcomesRuns], ["p-woc-rest", outcomesRest],
  ["p-woc-table", outcomesTable], ["p-woc-list", outcomesList], ["p-woc-week", weekPanel], ["p-woc-missed", outcomesMissing], ["p-woc-learned", learnPanel], ["p-woc-words", outcomesWords],
]);
