/**
 * The week and What it learned on Outcomes, and last week's sentence on a project's Overview (issue #1572, epic #1327; the WorkOutcomesCalm card).
 * PURE, over `weekShown` and `learned` (week-view.mjs): nothing is counted here.
 *
 * TWO COSTS, NEVER ONE SUM. What was paid and what plans carried at list price stand side by side, and no number on the panel is both.
 * A NUMBER THAT MAY BE TOO LOW SAYS "at least", and the panel says why. Nothing is divided by zero: a week with no product task draws its
 * two totals instead of what each one cost.
 */
import { WEEK_KINDS } from "@edgehero/pi-dispatch/week-record";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { COST_SHORT, KIND_SHORT } from "../../week-view.mjs";
import { projectTag } from "./runs.mjs";
import { changesOffered, plural } from "./common.mjs";
import { note, say, stats, usd, NOT_KNOWN } from "./spend-parts.mjs";
import { wfCard } from "./automation-page.mjs";

export const KIND_WORDS = Object.freeze({ product: "Product", upkeep: "Upkeep", self: "The pipeline itself", none: "Not sorted" });
export const WEEK_WORDS = Object.freeze({
  title: "The week",
  none: "Nothing is known of this week: the runs of it are gone, or the project had none.",
  newer: "A newer pi-dispatch closed this week, so this console does not read it. Upgrade this machine.",
  unread: "The week could not be read. Reload to try again.",
  noProject: "No project yet. A week is one project's: its product tasks, what each one cost, and what to change.",
  unsorted: "Nothing is sorted yet: no rule says what these tasks were for.",
  now: "This week is not over, so it is compared with nothing.",
  open: "No worker closed this week yet, so these are its numbers as they count now.",
  help: Object.freeze({ what: "The week", body: "The tasks that finished from Monday to Sunday, by what they were for. The two costs are every job of the project that week, the pipeline's own too, divided by the product tasks. Paid dollars and plan use are never one sum.", docs: "docs/outcomes.md#what-a-week-came-to" }),
});
/** Why a number may be too low, as the end of "At least, since". */
export const WEEK_WHY = Object.freeze({
  "days-gone": "some of its runs are no longer kept", "earlier-runs-gone": "runs from before it are gone, and a task of theirs may have finished in it", "runs-unread": "some runs could not be read",
  "costs-unknown": "a run could not say what it cost", "tasks-unread": "what became of a task could not be read", "labels-unread": "the labels of a task were not read", "automations-unread": "the triggers file could not be read",
  "plans-unread": "the plans file could not be read", "goal-unread": "how far the goal came could not be read",
});

const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
const dayText = (date) => `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
const plusDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const span = (week) => `Mon ${dayText(week)} to Sun ${dayText(plusDays(week, 6))}`;
const has = (w, words) => w.why.some((word) => words.includes(word));
const atLeast = (on, text) => (on ? `at least ${text}` : text);

/** A project's goal in a sentence, by its own name. */
const goalNamed = (w) => w.goal?.name ?? "The goal";
/** The one sentence of a week that is known: what the goal moved, else how many product tasks finished. */
export function weekSentence(w) {
  const so = w.isNow ? " so far" : "";
  if (w.goal !== null) return w.goal.moved === 0 ? `${goalNamed(w)} did not move${so}.` : `${goalNamed(w)} moved ${plural(w.goal.moved, "task")}${so}.`;
  const n = w.finished.product;
  return n === 0 && !has(w, KIND_SHORT) ? `No product task finished${so}.` : `${has(w, KIND_SHORT) ? "At least " : ""}${plural(n, "product task")} finished${so}.`;
}

const paidOf = (micros, w, floor) => (micros === null ? NOT_KNOWN : `${w.paid.estimated ? "about " : ""}${atLeast(floor || w.paid.floor || has(w, COST_SHORT), usd(micros))}`);
const planOf = (micros, w) => (micros === null ? NOT_KNOWN : atLeast(w.plan.unknown || has(w, COST_SHORT), usd(micros)));
const beforeText = (value) => (value === null ? null : `${value} the week before`);
/**
 * What each product task of a week cost, in words, or null where that is not known. A sum over a count: with the count short it is neither at
 * least nor at most, so "about"; with the count whole and the sum short, at least.
 */
function eachText(r, key, { least = "at least ", about = "about " } = {}) {
  const micros = r?.each?.[key] ?? null;
  if (micros === null) return null;
  if (r.tasksShort || (key === "paidMicros" && r.paid.estimated)) return `${about}${usd(micros)}`;
  return `${r.costShort || (key === "paidMicros" ? r.paid.floor : r.plan.unknown) ? least : ""}${usd(micros)}`;
}

function numbers(w) {
  const b = w.before;
  const kindShort = has(w, KIND_SHORT);
  const each = w.each;
  // What each one cost is a sum over a count: with either one short, it is neither at least nor at most.
  const open = each !== null && kindShort;
  const eachOf = (micros, text) => (open && micros !== null ? `about ${usd(micros)}` : text);
  return stats([
    ["Product tasks finished", atLeast(kindShort, String(w.finished.product)), beforeText(b === null ? null : atLeast(b.tasksShort, String(b.finished.product)))],
    ...(each === null
      ? [["Paid in all", paidOf(w.paid.micros, w), "no product task to divide it by"], ["Plan use in all", planOf(w.plan.micros, w), "at list price"]]
      : [["Paid for each one", eachOf(each.paidMicros, paidOf(each.paidMicros, w)), beforeText(eachText(b, "paidMicros"))],
        ["Plan use for each one", eachOf(each.planMicros, planOf(each.planMicros, w)), `at list price${eachText(b, "planMicros") === null ? "" : `; ${eachText(b, "planMicros")} the week before`}`]]),
    ["The pipeline's own tasks", atLeast(kindShort, String(w.finished.self)), w.selfFrom?.[0] === undefined ? null : `${w.selfFrom[0].n} came from ${w.selfFrom[0].automation}`],
    ...(w.goal === null ? [] : [[`Toward ${w.goal.name ?? "the goal"}`, `${w.goal.done} of ${w.goal.of}`, w.isNow ? null : `${w.goal.done - w.goal.moved} the week before`]]),
  ]);
}

// ---- the bars ----------------------------------------------------------------------------------------------------------------------

function bar(record, most) {
  const parts = WEEK_KINDS.map((kind) => [kind, record.finished[kind]]).filter(([, n]) => n > 0);
  const said = parts.length === 0 ? "no finished task" : parts.map(([kind, n]) => `${n} ${KIND_WORDS[kind].toLowerCase()}`).join(", ");
  let x = 0;
  const drawn = parts.map(([kind, n]) => {
    const width = (100 * n) / most;
    const at = x;
    x += width;
    return html`<rect class="wkr-${kind}" x="${at.toFixed(2)}%" y="1" width="${width.toFixed(2)}%" height="26" rx="6"/><text class="wkr-t-${kind}" x="${(at + width / 2).toFixed(2)}%" y="19" text-anchor="middle">${n}</text>`;
  });
  return html`<svg class="wkr-bar" width="100%" height="28" role="img" aria-label="${said}">${drawn}</svg>`;
}
const money = (r, key) => (r.each === null ? "none" : eachText(r, key, { least: "≥", about: "≈" }) ?? NOT_KNOWN);

/** The weeks as bars, the newest first, each with what a product task of it cost in the two currencies. */
function bars(w) {
  const most = Math.max(1, ...w.weeks.map((x) => x.record?.total ?? 0));
  const legend = html`<p class="wkr-key">${Object.entries(KIND_WORDS).map(([kind, words]) => html`<span><svg width="12" height="12" aria-hidden="true"><rect class="wkr-${kind}" x="1" y="1" width="10" height="10" rx="3"/></svg>${words}</span>`)}</p>`;
  const rows = [...w.weeks].reverse().map(({ week, record }) => html`<li><b>${dayText(week)}</b>${record === null
    ? html`<em>not known</em>`
    : html`${bar(record, most)}<span>${money(record, "paidMicros")}<small>paid</small></span><span>${money(record, "planMicros")}<small>on plans</small></span>`}</li>`);
  return html`<h3 class="wf-h3">Finished tasks, by what they were for</h3>${legend}<ol class="wkr-rows">${rows}</ol>`;
}

// ---- what to change ------------------------------------------------------------------------------------------------------------------

/** A suggestion as its line: what to do, the count behind it, and the page where it is done. */
function suggestion(view, w, s) {
  if (s.rule === "self-from") {
    const row = (view.data?.snapshot?.triggers?.triggers ?? []).find((t) => t.name === s.automation || t.id === s.automation) ?? null;
    return html`<li><b>Look at ${s.automation}</b><small>${s.n} of the pipeline's ${s.of} own tasks came from it.</small>${ui.btn({ href: row === null ? hrefOf("triggers") : hrefOf("trigger", { index: row.index }), kind: ["sm"], icon: "chev-r", label: row === null ? "Open Automations" : `Open ${s.automation}` })}</li>`;
  }
  const asked = (view.data?.weekDecisions ?? []).find((d) => d.id === s.id);
  return html`<li><b>${asked?.question ?? "Decide what these tasks wait for"}</b><small>${s.id} holds ${plural(s.holds, "task")}.</small>${ui.btn({ href: hrefOf("project-roadmap", { id: w.project }), kind: ["sm", "answer"], icon: "flag", label: "Decide" })}</li>`;
}
function change(view, w) {
  if (w.change === undefined) return null;
  const rows = w.change.map((s) => suggestion(view, w, s));
  return html`<h3 class="wf-h3">What to change</h3>${rows.length === 0 ? note(w.isNow || w.week === w.last ? "Nothing in these counts asks for a change." : "Only of this week and the last one.") : html`<ul class="wkr-do">${rows}</ul>`}`;
}

// ---- the panel ---------------------------------------------------------------------------------------------------------------------

/** Outcomes' own address, with the week and the project of this panel. */
const weekHref = (view, over) => {
  const q = view.query ?? {};
  const all = { ...Object.fromEntries(Object.entries(q).filter(([, v]) => v !== null && v !== undefined)), ...over };
  return `${hrefOf("outcomes", Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null).map(([k, v]) => [k, String(v)])))}#p-woc-week`;
};
function weekEnd(view, w) {
  const at = (week) => weekHref(view, { week: week === w.last ? null : week === w.now ? "now" : week });
  const before = plusDays(w.week, -7);
  return ui.seg([
    { label: "Earlier", href: before < w.first ? null : at(before), on: false },
    { label: "Last week", href: at(w.last), on: w.week === w.last },
    { label: "This week", href: at(w.now), on: w.isNow },
  ].filter((s) => s.href !== null), { label: "Week" });
}
/** The projects a week can be of, where the page is narrowed to none: a chip each, this one marked. */
function projectsOf(view, w) {
  const all = (view.data?.snapshot?.projects?.projects ?? []).map((p) => p?.id).filter((id) => typeof id === "string");
  if (typeof view.query?.project === "string" || all.length < 2) return null;
  return html`<p class="wkr-of">${all.slice(0, 12).map((id) => (id === w.project ? html`<b aria-current="true">${projectTag(id, view)}</b>` : html`<a href="${weekHref(view, { of: id })}">${projectTag(id, view)}</a>`))}</p>`;
}

export function weekPanel(view) {
  const w = view.data?.week ?? { state: "unread" };
  const card = (body, sub = null, end = null) => wfCard({ title: WEEK_WORDS.title, help: WEEK_WORDS.help, sub, end, body });
  if (w.state === "no-project") return card(note(WEEK_WORDS.noProject));
  if (w.state === "unread") return card(say(WEEK_WORDS.unread));
  const sub = `${w.project}, ${span(w.week)}`;
  if (w.state !== "ready") return card(html`${projectsOf(view, w)}${say(w.state === "newer" ? WEEK_WORDS.newer : WEEK_WORDS.none)}`, sub, weekEnd(view, w));
  const settings = html`<a class="link" href="${hrefOf("project-kinds", { id: w.project })}">${w.project}'s settings</a>`;
  const none = w.finished.none;
  const why = [...w.why.map((word, i) => note(`${i === 0 ? "At least, since" : "And since"} ${WEEK_WHY[word]}.`)), w.days.length === 0 ? null : note(`Missing, whole or in part: ${w.days.map(dayText).join(", ")}.`)];
  const sorted = none === 0 ? null : html`${w.unsorted ? WEEK_WORDS.unsorted : `${plural(none, "task")} ${none === 1 ? "fits" : "fit"} no rule, so ${none === 1 ? "it is" : "they are"} not sorted and never product.`} Say what a label means in ${settings}.`;
  const right = change(view, w);
  return card(html`${projectsOf(view, w)}<p class="wq-q">${weekSentence(w)}</p>${numbers(w)}${why}
<div class="wkr${right === null ? " wkr--one" : ""}"><div>${bars(w)}</div>${right === null ? null : html`<div>${right}</div>`}</div>
${sorted === null ? null : note(sorted)}${w.closed ? null : note(w.isNow ? WEEK_WORDS.now : WEEK_WORDS.open)}`, sub, weekEnd(view, w));
}

/** `p-woc-for` (issue #1713, the WorkOutcomesCalm card): what the last weeks were for, a line each with what a product task cost. */
export function weekFor(view) {
  const w = view.data?.week ?? { state: "unread" };
  const title = "What it was for";
  const end = html`<a class="link" href="#p-woc-week">The week</a>`;
  if (w.state === "no-project") return html``;
  if (w.state !== "ready") return wfCard({ title, end, body: note(w.state === "unread" ? "The week could not be read." : w.state === "newer" ? WEEK_WORDS.newer : "Nothing is known of this week.") });
  const names = { product: "product", upkeep: "upkeep", self: "the pipeline itself", none: "not sorted" };
  const cls = { product: "p", upkeep: "u", self: "o", none: "n" };
  const most = Math.max(1, ...w.weeks.map((x) => x.record?.total ?? 0));
  const row = ({ week, record }) => {
    if (record === null) return html`<li><small>${dayText(week)}</small><span class="muted">not known</span><b></b></li>`;
    const parts = WEEK_KINDS.map((kind) => [kind, record.finished[kind]]).filter(([, n]) => n > 0);
    let x = 0;
    const drawn = parts.map(([kind, n]) => {
      const at = (100 * x) / most, width = (100 * n) / most;
      x += n;
      return html`<rect class="fr--${cls[kind]}" x="${ui.svgNum(at + 0.3, 0, 100)}%" y="1" width="${ui.svgNum(width - 0.8, 0, 100)}%" height="18" rx="4"/><text x="${ui.svgNum(at + width / 2, 0, 100)}%" y="14.5" text-anchor="middle" class="fr-t--${cls[kind]}">${n}</text>`;
    });
    const paid = record.each === null ? "" : eachText(record, "paidMicros", { least: "≥", about: "≈" }) ?? "?";
    return html`<li><small>${dayText(week)}</small><svg height="20" width="100%" role="img" aria-label="Week of ${dayText(week)}: ${parts.length === 0 ? "no finished task" : parts.map(([kind, n]) => `${n} ${names[kind]}`).join(", ")}">${drawn}</svg><b>${paid}</b></li>`;
  };
  return wfCard({ title, sub: `${w.project}, paid for each product task`, end, body: html`<p class="pg-say">${weekSentence(w)}</p><ul class="fr">${[...w.weeks].reverse().map(row)}</ul><p class="ice-k">${Object.entries(names).map(([kind, words]) => html`<span><i class="fr--${cls[kind]}"></i>${words}</span>`)}</p>${w.why.length === 0 ? null : note("Some of it is not counted.")}` });
}

/** What the week and the runs ask a person to change, as lines of `p-woc-change`: what to do, the count behind it, and its button. */
export function changeLines(view) {
  const w = view.data?.week, l = view.data?.learned;
  const learnt = (view.role === "operator" && Array.isArray(l?.list) ? l.list : []).filter((one) => one.answer === "propose").map((one) => ({
    mark: "flag", href: "#p-woc-learned", title: html`Let a person review changes to <span class="code">${one.folder}</span>`, small: `${one.called ?? "A deleted automation"}: ${wrongText(one.pulls)} in 30 days.`,
    button: changesOffered(view) ? ui.actForm({ action: "merge-grant-person", hidden: [["index", one.index, "int"], ["pageDigest", one.pageDigest], ["folder", one.folder]], label: "Preview the change", kind: ["sm"] }) : null,
  }));
  const asked = (w?.state === "ready" && w.change !== undefined ? w.change : []).map((s) => {
    if (s.rule === "self-from") {
      const row = (view.data?.snapshot?.triggers?.triggers ?? []).find((t) => t.name === s.automation || t.id === s.automation) ?? null;
      const href = row === null ? hrefOf("triggers") : hrefOf("trigger", { index: row.index });
      return { mark: "bolt", href, title: `Look at ${s.automation}`, small: `${s.n} of the pipeline's ${s.of} own tasks`, button: ui.btn({ href, kind: ["sm"], label: "Open it" }) };
    }
    const href = hrefOf("project-roadmap", { id: w.project });
    return { mark: "flag", href, title: (view.data?.weekDecisions ?? []).find((d) => d.id === s.id)?.question ?? "Decide what these tasks wait for", small: `It holds ${plural(s.holds, "task")}.`, button: ui.btn({ href, kind: ["sm", "answer"], label: "Decide" }) };
  });
  return [...learnt, ...asked];
}

// ---- what it learned -----------------------------------------------------------------------------------------------------------------

export const LEARN_WORDS = Object.freeze({
  title: "What it learned",
  help: Object.freeze({ what: "What it learned", body: "Pull requests of one automation, in one folder, that were reverted or left main red in the last 30 days. It is counted from what became of them, and no model is asked. Nothing changes until you confirm it.", docs: "docs/outcomes.md#what-it-learned" }),
  none: "No pattern in the last 30 days. One shows here when two pull requests of one automation in the same folder were reverted, or left main red.",
  viewer: "What the runs taught names folders of the repositories, so an operator reads it.",
  unread: "What the runs taught could not be read. Reload to try again.",
  off: "Nothing follows what the runs deliver on this machine, so there is no pattern to see.",
  waits: "The first outcomes are still to come.",
  "no-grant": "It has no merge grant, so a person merges its work already. There is nothing to change here.",
  person: "A person reviews changes there already, by its merge grant or this deployment's own floor.",
  gone: "That automation is not there any more.",
  full: "Its merge grant leaves as many paths to a person as it may, so this one is a change of the file by hand.",
});

/** What went wrong with the pull requests of a pattern, in words: "were reverted twice", "were reverted once and left main red once". */
function wrongText(pulls) {
  const times = (n) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
  const n = (after) => pulls.filter((p) => p.after === after).length;
  return [n("reverted") > 0 ? `were reverted ${times(n("reverted"))}` : null, n("checks-failed") > 0 ? `left main red ${times(n("checks-failed"))}` : null].filter((t) => t !== null).join(" and ");
}
function pattern(view, l) {
  const called = l.called ?? "an automation that is gone";
  const line = html`<p class="wf-say"><span>Pull requests from ${called} that touched <code class="wf-mono">${l.folder}</code> ${wrongText(l.pulls)} in 30 days.</span></p>`;
  const which = note(html`${l.repo.slice(l.repo.indexOf(":") + 1)}: ${l.pulls.map((p, i) => html`${i > 0 ? ", " : null}#${p.number} ${p.after === "reverted" ? "reverted" : "left main red"}`)}. It merged ${plural(l.of, "pull request")} there.`);
  const offers = changesOffered(view);
  const later = offers ? ui.actForm({ action: "learned-later", hidden: [["id", l.id], ["on", true, "json"]], label: "Not now", kind: ["sm", "ghost"], atOnce: true }) : null;
  if (l.answer !== "propose") return html`<li>${line}${which}${note(LEARN_WORDS[l.answer])}${later === null ? null : html`<div class="tk__acts">${later}</div>`}</li>`;
  const propose = note(html`pi proposes: changes under <code class="wf-mono">${l.folder}</code> need a person's review before the merge gate. It applies to ${called} only.`);
  const preview = offers ? ui.actForm({ action: "merge-grant-person", hidden: [["index", l.index, "int"], ["pageDigest", l.pageDigest], ["folder", l.folder]], label: "Preview the change", kind: ["sm", "primary"] }) : null;
  return html`<li>${line}${propose}${which}${offers ? html`<div class="tk__acts">${preview}${later}</div>` : null}</li>`;
}

export function learnPanel(view) {
  const card = (body) => wfCard({ title: LEARN_WORDS.title, help: LEARN_WORDS.help, body });
  const l = view.data?.learned ?? null;
  if (view.role !== "operator") return card(note(LEARN_WORDS.viewer));
  if (l === null || l.state === "unread") return card(say(LEARN_WORDS.unread));
  if (l.state === "off") return card(note(LEARN_WORDS.off));
  if (l.state === "not-started") return card(note(LEARN_WORDS.waits));
  if (l.list.length === 0) return card(note(LEARN_WORDS.none));
  return card(html`<ul class="wkr-learn">${l.list.map((one) => pattern(view, one))}</ul>`);
}

// ---- last week, on a project's Overview -----------------------------------------------------------------------------------------------

/** Last week in a few words, for a line that leads to the week itself. `w` is `lastWeekOf`'s. */
export function lastWeekText(w) {
  if (w === null || w === undefined || w.unread === true) return "last week could not be read";
  if (w.record === null) return "not counted yet: a worker counts a week within a day of its end";
  const { total, totalShort } = w.record;
  if (!(total > 0)) return totalShort ? "no finished task in what was read of last week" : "no task finished last week";
  return `${totalShort ? "at least " : ""}${plural(total, "task")} finished last week`;
}
