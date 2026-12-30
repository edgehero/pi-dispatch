/**
 * After a change of an automation (issue #1724, the WorkAutomationCalm card, `p-wa1c-changed`): its runs before beside its runs since, what a person changed, and Put it back. It stands in the place of Last 30 days
 * until 10 runs are in, and is a mark there after that. It draws no conclusion: each side has its number of runs beside it.
 */
import { CHANGE_FIELDS, SINCE_ENOUGH, valueChange } from "../../automation-changed.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { usd2 } from "../../panel.mjs";
import { changesOffered, count, dayText, plural } from "./common.mjs";
import { wfCard } from "./frame.mjs";

const GROUPS = Object.freeze([["models", "its models"], ["limits", "its limits"], ["instructions", "its instructions"]]);
const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** What was changed in one phrase: a single number or word with both its values, and otherwise what kind of thing it was. A person's own instructions are never repeated here. */
export function changedWords(change) {
  const keys = Object.keys(change.now);
  const [key] = keys;
  const one = keys.length === 1 ? valueChange(key, change.was[key], change.now[key]) : null;
  if (one !== null) return `its ${one}`;
  return listed(GROUPS.filter(([group]) => keys.some((k) => CHANGE_FIELDS[group].includes(k))).map(([, words]) => words));
}

/** Once enough runs are in the change is a line in Last 30 days, while it lies within them: when it was, and what. */
export function changedMark(view, changed) {
  if (changed?.compared?.enough !== true || view.now - changed.change.at > 30 * 86_400_000 || view.role === "agent") return null;
  return html`<p class="wf-sys__l">${ui.icon("edit", { size: "sm" })} On ${dayText(changed.change.at, view.now)} ${view.role === "operator" ? changed.change.by : "a person"} changed ${changedWords(changed.change)}.</p>`;
}

/** Whether there are runs to set side by side: something ran before the change, and fewer than enough since. */
export const comparesRuns = (changed) => { const c = changed?.compared ?? null; return c !== null && c.enough !== true && (c.before.runs > 0 || (c.short && c.since.runs > 0)); };

/** `changed` is `changedAutomation`'s: what was kept, and `comparedBy` over its runs, null where they could not be read. `end` and `full` are Last 30 days' own, while this stands in its place. */
export function automationChangedPanel(view, changed, { end = null, full = null } = {}) {
  if (changed === null || changed === undefined || changed.compared?.enough === true) return null;
  const { change, compared, index, pageDigest } = changed;
  const operator = view.role === "operator", agent = view.role === "agent";
  const who = operator ? change.by : "a person";
  const says = `On ${dayText(change.at, view.now)} ${who} changed ${agent ? listed(GROUPS.filter(([g]) => Object.keys(change.now).some((k) => CHANGE_FIELDS[g].includes(k))).map(([, w]) => w)) : changedWords(change)}.`;
  const back = operator && changesOffered(view) ? html`<div class="tk__acts">${ui.actForm({ action: "trigger-put-back", hidden: [["index", index, "int"], ["pageDigest", pageDigest], ["values", JSON.stringify(change.was), "json"]], label: "Put it back", kind: ["sm"], icon: "rerun" })}</div>` : null;
  if (compared === null) return wfCard({ title: "After a change", body: html`<p class="wf-sys__l">${says} What its runs came to could not be read.</p>${back}` });
  const { before, since } = compared;
  // Nothing ran before it was changed, so there is nothing to set beside what comes.
  if (before.runs === 0 && !compared.short) return null;
  const least = compared.short ? "\u2265" : "";
  const known = !agent && before.paidMicros !== null && since.paidMicros !== null;
  const head = known ? `${usd2(since.paidMicros)} a run, was ${usd2(before.paidMicros)}` : since.runs === 0 ? "No run since" : `${plural(since.runs, "run")} since`;
  const cell = (n, side) => (side.runs === 0 ? "none" : side.unfollowed === side.runs ? "not known" : `${side.unfollowed > 0 ? "\u2265" : least}${count(n)} of ${count(side.runs)}`);
  const row = (name, a, b) => html`<tr><td>${name}</td><td class="num">${a}</td><td class="num"><b>${b}</b></td></tr>`;
  const paid = (side) => (side.paidMicros === null ? (side.runs === 0 ? "none" : "not known") : usd2(side.paidMicros));
  const table = before.runs + since.runs === 0 ? null : html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col"><span class="sr">What it came to</span></th><th scope="col" class="num">${plural(before.runs, "run")} before</th><th scope="col" class="num">${plural(since.runs, "run")} since</th></tr></thead><tbody>${agent ? null : row("Paid a run", paid(before), paid(since))}${compared.pulls === false ? null : html`${row("Merged", cell(before.merged, before), cell(since.merged, since))}${row("First time right", cell(before.firstPass, before), cell(since.firstPass, since))}`}</tbody></table></div>`;
  const unfollowed = compared.pulls === false ? 0 : before.unfollowed + since.unfollowed, unpriced = agent ? 0 : before.unpriced + since.unpriced, unsure = before.firstPassUnknown + since.firstPassUnknown;
  const holes = [
    since.open > 0 ? `${plural(since.open, "pull request")} since ${since.open === 1 ? "is" : "are"} still open.` : null,
    unfollowed > 0 ? `No machine followed what ${plural(unfollowed, "run")} delivered.` : null,
    unpriced > 0 ? `The cost of ${plural(unpriced, "run")} is not known.` : null,
    unsure > 0 ? `Whether ${count(unsure)} of the merged ${unsure === 1 ? "was" : "were"} right the first time is not known.` : null,
  ].filter((line) => line !== null);
  const help = { what: "After a change", body: `It stays here until ${count(SINCE_ENOUGH)} runs are in, and is a mark in Last 30 days after that. With fewer it draws no conclusion. A run whose cost is not known is in no price.`, docs: "docs/console.md#an-automations-page" };
  return wfCard({ title: "After a change", help, end, body: html`<p class="pg-say">${head}</p>${table}${back}<p class="wf-sys__l">${says}</p>${holes.map((line) => html`<p class="wf-sys__l">${line}</p>`)}${full}` });
}
