/**
 * A new automation (issue #1724, point 9; the WorkAutomationCalm card's `p-wa1c-just` and `p-wa1c-first`): what it waits for and the most a first run may cost, and then what that run came to. Both stand
 * where Last 30 days stands, which takes the place from `NEW_RUNS` runs on, or once nobody knows any more when it was made (`automation-changed.mjs` keeps that 60 days).
 *
 * Only what is known is said: a run's cost is its record's, a pull request the board's, and an automation nobody added in this console has no such panel.
 */
import { shortRef } from "../../words.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { clockHtml } from "../when.mjs";
import { START_TITLES, startWords } from "./automation-history.mjs";
import { automationCardKeep, automationOf, automationTabHref, mayPress, wfCard } from "./automation-page.mjs";
import { historyKnown, runsOf, startOf } from "./automation-week.mjs";
import { ageText, changesOffered, costText, count, plural, runCost } from "./common.mjs";
import { boardOf } from "../task-board.mjs";
import { cameTo, cameToShort } from "./history-calm.mjs";
import { ageWords, pageMarks } from "./overview.mjs";

/** From how many runs on its numbers say more than its first run does. */
export const NEW_RUNS = 10;
export const AUTOMATION_NEW_WORDS = Object.freeze({ just: "Just made", first: "After its first run", saved: "Saved", run: "Its first run", came: "What it came to" });
const W = AUTOMATION_NEW_WORDS;
const you = (view) => view?.role === "operator";
const sys = (text) => html`<p class="wf-sys__l">${text}</p>`;
const MARKS = Object.freeze({ done: "done", you: "comment", now: "running", to: "clock", bad: "failed" });

/** The line of steps: done, at work, to come, or a person's. */
const steps = (rows) => html`<ol class="sp">${rows.map(([state, name, small]) => html`<li class="sp__s sp__s--${state === "bad" ? "to" : state}"><i>${ui.icon(MARKS[state], { size: "sm" })}</i><b>${name}</b><small>${small}</small></li>`)}</ol>`;
const savedStep = (view, made) => ["done", W.saved, html`${you(view) ? `by ${made.by}, ` : null}${clockHtml(made.at, view.now)}`];

/** What of its first run is paid at most, off the limit its next job would get: in dollars, or that it has none. Null where that was not read. */
const mostText = (most) => (most === undefined ? null : most === null ? "It has no limit in dollars." : `At most $${(most / 1e6).toFixed(2)} is paid for it.`);

function justMade(view, t, made, most) {
  const cron = t.type === "cron", may = you(view) && changesOffered(view) && t.off !== true;
  const start = !may || (!cron && START_TITLES[t.type] === undefined) ? null : ui.btn({ kind: ["sm", "primary"], icon: "play", label: cron ? "Fire it once" : START_TITLES[t.type], href: `${automationTabHref(view, "trigger-history")}#${cron ? "wahc-schedule" : "wahc-start"}` });
  const check = !you(view) || cron || t.type === "watch" ? null : ui.btn({ kind: ["sm"], icon: "search", label: "Check an event", href: hrefOf("trigger-check") });
  const undo = !may || !mayPress(view) || typeof view.data?.triggerGets?.pageDigest !== "string" ? null : ui.actForm({ action: "automation-delete", hidden: [["index", view.query.index, "int"], ["pageDigest", view.data.triggerGets.pageDigest]], label: "Undo", kind: ["sm", "ghost"] });
  const waits = t.off === true ? "It is switched off, so nothing starts it." : cron ? "It starts at its next time." : startWords(view, t);
  return wfCard({ title: W.just, body: html`${steps([savedStep(view, made), ["now", W.run, "not yet"], ["to", W.came, "when it ends"]])}<p class="ask1__t">${waits}${mostText(most) === null ? null : ` ${mostText(most)}`}</p>${start === null && check === null && undo === null ? null : html`<div class="tk__acts">${start}${check}${undo}</div>`}` });
}

/** What the first run cost in one sentence: paid, or on a plan with its list price. */
function costLine(view, r) {
  const cost = runCost(r, Array.isArray(view.data?.subscriptions) ? view.data.subscriptions : []);
  if (cost === null) return "What it cost was not metered.";
  const onPlan = ["plan", "subscription", "plan-credit"].includes(cost.class);
  return html`<b>${costText(cost)}.</b>${onPlan && !(cost.usd > 0) ? " Nothing was paid." : null}`;
}

/** What its first run came to: how its task stands on the board where it opened a pull request that waits, and otherwise how the run ended. */
function cameWords(view, t, first, look, marks) {
  const lanes = look !== "ok" || !view.data.snapshot ? null : boardOf(view.data.snapshot, { keep: automationCardKeep(view, t), now: view.now, all: "done" })?.lanes ?? null;
  const at = lanes === null ? null : ["merge", "review"].find((lane) => lanes[lane].cards.some((card) => card.item === workItemOfRun(first))) ?? null;
  return at === "merge" ? ["you", you(view) ? "yours to merge" : "ready to merge"] : at === "review" ? ["now", "in review"] : [{ ok: "done", you: "you", bad: "bad", no: "to" }[look], cameToShort(view, first, marks)];
}

function afterFirst(view, t, made, runs, full) {
  const first = runs[0], marks = pageMarks(view), look = cameTo(first, marks), took = Date.parse(first.endedAt) - Date.parse(first.startedAt);
  const [came, said] = cameWords(view, t, first, look, marks);
  const item = workItemOfRun(first), edit = you(view) && mayPress(view) ? ui.btn({ kind: ["sm", "ghost"], icon: "edit", label: "Edit", href: automationTabHref(view, "trigger-edit") }) : null;
  const more = runs.length > 1 ? sys(html`${plural(runs.length - 1, "run")} since then: <a class="link" href="${automationTabHref(view, "trigger-history")}">History</a>. From ${count(NEW_RUNS)} runs on Last 30 days stands here.`) : sys(`From ${count(NEW_RUNS)} runs on Last 30 days stands here.`);
  return wfCard({ title: W.first, body: html`${steps([savedStep(view, made), ["done", W.run, Number.isFinite(took) && took >= 0 ? ageWords(took) : "it ended"], [came, W.came, said]])}<p class="ask1__t">${item !== null && typeof first.target === "string" ? html`It worked on <a class="link" href="${hrefOf("task", { item })}">${shortRef(first.target)}</a>. ` : null}${costLine(view, first)}</p><div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "eye", label: "See the run", href: hrefOf("run", { id: first.jobId }) })}${edit}</div>${more}${full}` });
}

/** Its panel while it is new, or null: `most` the micros a run of it may cost, null for no limit, undefined where that was not read; `full` the fold with every number of its 30 days. */
export function automationNew(view, most, full = null) {
  const t = automationOf(view), made = view.data?.automationMade ?? null;
  if (t === null || made === null || !historyKnown(view) || view.data.triggerDetail.historyIncomplete === true) return null;
  const runs = runsOf(view).filter((r) => startOf(r) >= made.at).sort((a, b) => startOf(a) - startOf(b));
  if (runs.length >= NEW_RUNS) return null;
  if (runs.length > 0) return afterFirst(view, t, made, runs, full);
  const work = (Array.isArray(view.data?.snapshot?.active) ? view.data.snapshot.active : []).filter((row) => row.triggerIndex === t.index).sort((a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity))[0];
  if (work === undefined) return justMade(view, t, made, most);
  const since = Number.isFinite(work.startedAt) ? `for ${ageText(view.now - work.startedAt)}` : "now";
  return wfCard({ title: W.just, body: html`${steps([savedStep(view, made), ["now", W.run, `at work ${since}`], ["to", W.came, "when it ends"]])}<p class="ask1__t">${mostText(most) ?? "What it comes to stands here once it ends."}</p><div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "eye", label: "See the run", href: hrefOf("run", { id: work.jobId }) })}</div>` });
}
