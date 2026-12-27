/**
 * System, Runs, Outcomes (issue #1308, the WorkOutcomes card): what the runs of 7, 30 or 90 days delivered, split six ways, the runs
 * behind each number, and what the numbers miss. The week (#1572) and What it learned (#1327) are a tile each.
 *
 * Every number is `outcomesView`'s, which is the worker's one report: nothing is counted here. A NUMBER NOBODY CAN VOUCH FOR IS NO
 * NUMBER: where a run may be missing (`short`), a count is at least what it says and a zero is "not known".
 */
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
import { WHAT_IT_IS, runLink, tableOf, taskOf } from "./fleet-parts.mjs";
import { slotOf } from "./overview.mjs";
import { projectTag } from "./runs.mjs";
import { NOT_KNOWN, creditOf, facts, fold, note, say, stateTiles, stats, usd, wholeTime } from "./spend-parts.mjs";

export const OUTCOMES_DESCRIPTION = "Every attempt, what it delivered, and how often it needed a person";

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
  const all = { days: daysOf(view), by: q.by, show: q.show, ...Object.fromEntries(splitsOf(view).map(([key]) => [key, q[key]])), ...over };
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

export function outcomesNumbers(view) {
  const o = of(view);
  const draw = (body) => wfCard({ title: "What the runs delivered", end: windowSeg(view), body: html`${applied(view)}${body}` });
  if (o.state !== "ready") return draw(stateTiles([OUTCOME_STATES[o.state]]));
  const from = html`Runs that ended from ${wholeTime(o.coverage.fromMs)} to ${wholeTime(o.coverage.toMs)}, and what became of their pull requests since.`;
  if (o.totals.runs === 0) return draw(html`${say(o.short ? `${NOTHING} Whether others did is not known.` : NOTHING)}${note(from)}`);
  const linked = (x) => (x.key !== null && x.n > 0 ? html`<a class="link" href="${here(view, { show: x.key }, "p-wo-list")}">${x.value}</a>` : x.value);
  const under = (x) => (x.noCost ? html`<a class="link" href="${here(view, { show: "no-cost" }, "p-wo-list")}">${x.under}</a>` : x.under);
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
    if (c.cut) tiles.push([null, `Less than ${o.days} days are on record`, html`These numbers begin at ${wholeTime(c.fromMs)}. What ran before is in none of them.`]);
    if (c.unfollowed > 0) tiles.push(["fix", `${plural(c.unfollowed, "run")} ${c.unfollowed === 1 ? "was" : "were"} not followed`, html`${c.unfollowedFromMs === null ? null : html`Since ${wholeTime(c.unfollowedFromMs)}. `}What ${c.unfollowed === 1 ? "it" : "they"} did is not known, so each count is at least (≥) what it says, and none is said to be zero.`]);
    if (!o.followedHere) tiles.push([null, "This console's own machine does not follow its runs", "What they deliver is in no number. Each machine has its own setting (PI_OUTCOMES)."]);
    for (const reason of c.reasons) if (!REASONS_BESIDE.includes(reason)) tiles.push(Object.hasOwn(REASONS, reason) ? REASONS[reason]() : ["fix", "Something is missing", `This release has no words for it: ${reason}.`]);
  }
  return wfCard({ title: "What these numbers miss", body: html`${stateTiles(tiles)}${o.state === "off" || (o.state !== "unavailable" && o.followedHere === false) ? followForm(view, "wo-outcomes") : null}` });
}

// ---- the split -----------------------------------------------------------------------------------------------------------------

export function outcomesSplit(view) {
  const o = of(view);
  if (o.state !== "ready" || o.totals.runs === 0) return html``;
  const split = splitOf(view);
  const label = OUTCOME_SPLITS.find(([key]) => key === split)[1];
  const end = ui.seg(OUTCOME_SPLITS.map(([key, words]) => ({ label: words, href: here(view, { by: key }, "p-wo-by"), on: key === split })), { label: "Split by" });
  const draw = (body) => wfCard({ title: "Split", end, body });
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
  ["First pass", "Merged as the first run that pushed left it, with no later push."],
  ["No touch", "No person answered, approved, steered or ran one of its runs again."],
  ["Review", "The second agent's, under a merge grant. Never a person's."],
  ["Stable", "7 days after the merge, with no revert and no failed check on the merge commit."],
  ["Not read yet", "A look is still to come."],
  ["Not known", "It was asked for and not told, or no look is left."],
]);

export function outcomesList(view) {
  const o = of(view);
  if (o.state !== "ready" || o.totals.runs === 0) return html``;
  const l = o.list;
  const all = l.show === null ? null : html` <a class="link" href="${here(view, { show: null }, "p-wo-list")}">Show every run</a>.`;
  const first = (l.part - 1) * OUTCOME_ROWS + 1;
  const what = l.show === null
    ? html`Every run of these days that is followed: ${String(l.runs)}, on ${plural(l.pulls, "pull request")}. A number above lists its own.`
    : html`${plural(l.runs, "run")} ${SHOW_WORDS[l.show]}${l.pulls > 0 ? `, ${plural(l.pulls, "pull request")} in all` : ""}.${all}`;
  const heads = [{ name: WHAT_IT_IS }, "Task", "Run", "Pull request", "Checks", "Review", "After the merge", { words: "Paid", num: true }];
  const page = (n) => here(view, { part: n > 1 ? n : null }, "p-wo-list");
  const pager = l.parts > 1 ? html`<div class="tbl-foot"><span>${String(first)} to ${String(first + l.rows.length - 1)} of ${String(l.runs)}</span>${ui.pager({ newer: l.part > 1 ? page(l.part - 1) : null, older: l.part < l.parts ? page(l.part + 1) : null })}</div>` : null;
  return wfCard({ title: "The runs behind them", body: html`${note(what)}${l.rows.length === 0 ? null : tableOf("The runs behind the numbers", heads, l.rows.map((r) => rowOf(view, r)), { cls: "wt--refs" })}${pager}${fold("What the words mean", facts(WORDS))}` });
}

// ---- what waits ----------------------------------------------------------------------------------------------------------------

export const OUTCOMES_WAIT = Object.freeze({
  week: ["The week", "Waits for #1572", "One project's week: the product tasks finished, what each one cost, and what to change."],
  learn: ["What it learned", "Waits for #1327", "A pattern in what was reverted or sent back, and the change pi proposes for it, previewed first."],
});
const waits = ([title, tile, text]) => wfCard({ title, body: html`<article class="stt">${ui.mark(null)}<div><b>${tile}</b><p>${text}</p></div></article>` });

export const OUTCOME_PANELS = Object.freeze([
  ["p-wo-numbers", outcomesNumbers], ["p-wo-states", outcomesMissing], ["p-wo-by", outcomesSplit], ["p-wo-list", outcomesList],
  ["p-wo-week", () => waits(OUTCOMES_WAIT.week)], ["p-wo-learn", () => waits(OUTCOMES_WAIT.learn)],
]);
