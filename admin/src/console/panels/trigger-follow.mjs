/**
 * An automation's follow-ups on its page (issue #1309 part 3): the WorkAutomationCalm card's line Follow-ups (`wa1c-follow`) on its
 * Overview, what its settings come to and what they did, and on its Edit tab, for a person who may change them, the
 * WorkAutomationEdit card's form (`p-trigger-follow-edit`, issue #1359).
 *
 * TURNING THEM ON, OR RAISING A LIMIT, SHOWS WHAT IT MAY COST FIRST: every such change is a preview and a Confirm. Put in
 * shadow and Turn off only stop paid runs, so they apply at once with an Undo (`atOnce`); the server says which a change is,
 * never this page. The settings, their defaults and the stop reasons' words are the worker's (`follow-up.mjs`).
 *
 * Every role reads the same facts. A viewer gets no button and no form, and "you" is a person. An agent reads the settings off its
 * copy of the trigger (`agentReadProjection`, `dispatch_triggers`), whole; its page draws no card of them.
 */
import { FOLLOW_UP_ACTS, FOLLOW_UP_TRIES_MAX } from "@edgehero/pi-dispatch/follow-up";
import { FOLLOW_UP_NONE_WORDS, followUpCameText, followUpCausesText, followUpEachText, followUpItemText, followUpLastText, followUpMostText, followUpNoneFitsText, followUpStopsList, followUpTriesText } from "../../follow-up-words.mjs";
import { followUpSettingsOf } from "../../follow-up-view.mjs";
import { FORGE_LABELS } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { canAct, changesOffered } from "./common.mjs";

/** The cards' own words, exported for the ledgers and the tests. */
export const FOLLOW_WORDS = Object.freeze({
  title: "Follow-ups",
  titleEdit: "Change follow-ups",
  what: "When a pull request it opened goes red or stops merging, pi goes back to it in the same session.",
  whatEdit: "When a pull request it opened goes red or stops merging, pi goes back to it in the same session, then asks you once how the task ends.",
  whatFresh: "When a pull request it opened goes red or stops merging, a new run goes back to it on the same branch, told what failed. It keeps no session, so the new run has no memory of the earlier one.",
  whatEditFresh: "When a pull request it opened goes red or stops merging, a new run goes back to it on the same branch, told what failed, then it asks you once how the task ends.",
  unset: " until a person turns them on: nothing of it goes back to a pull request that goes red.",
  on: ", as in every project that has not opted out.",
  shadow: ": what it would send is recorded, and nothing is sent.",
  off: ": a pull request that goes red waits for a person.",
  forges: "On GitHub, Forgejo and GitLab. On Azure DevOps follow-ups stay in shadow until its checks are measured: they record what they would send and start nothing.",
  forgesEditFresh: "Off until a person turns it on here, and in a project that opts out. On Azure DevOps it stays in shadow for now.",
  forgesEdit: "On unless the project opts out. On Azure DevOps it stays in shadow for now.",
  stops: "When it stops and comes to you",
  stopsViewer: "When it stops and goes to a person",
  session: "kept, which follow-ups need",
  sessionFresh: "not kept: each is a new run, without the earlier conversation",
  rounds: "Rounds a task",
  roundsDo: `1 to ${FOLLOW_UP_TRIES_MAX}. Checks, conflicts and a review's findings share them; then you say how the task ends.`,
  change: "Change",
  toShadow: "Put in shadow",
  turnOff: "Turn off",
  turnOn: "Turn on",
  noLimit: "Nothing limits what one may cost. Set what each may cost, or a limit on the automation.",
  cost: "Change shows what it may cost first.",
  costOn: "Change and Turn on show what they may cost first.",
});
/** Which of the card's presses apply at once, in its own words: the ones that only stop new runs. Null where none is drawn. */
const atOnceText = (labels) => (labels.length === 0 ? null : `${labels.join(" and ")} ${labels.length === 1 ? "applies" : "apply"} at once, with an Undo: ${labels.length === 1 ? "it only stops" : "they only stop"} new runs.`);
const MODE_WORD = Object.freeze({ on: "On", shadow: "In shadow", off: "Off" });

const rowOf = (v) => v.data?.triggerDetail?.trigger ?? v.data?.triggerGets?.trigger ?? null;
/**
 * The labels of the presses that apply at once for settings `s`, the more it stops the later. On a forge that records and sends
 * nothing (Azure DevOps) they are in shadow whatever the automation says, so Put in shadow would change nothing there.
 */
const atOnceLabels = (s) => [s.said.mode === "on" && s.why !== "forge-not-measured" ? FOLLOW_WORDS.toShadow : null, s.said.mode === "off" ? null : FOLLOW_WORDS.turnOff].filter((label) => label !== null);
/** The settings of the page's trigger, or null for one that can have no follow-ups, and for an agent's page. */
const settingsOf = (v) => {
  const t = rowOf(v);
  return t === null || t === undefined || v.role === "agent" ? null : followUpSettingsOf(t, { deployment: v.data?.followUps?.deployment });
};
const mayChange = (v) => canAct(v) && changesOffered(v) && Number.isSafeInteger(v.query?.index) && typeof v.data?.triggerGets?.pageDigest === "string";
const hiddenOf = (v, more = []) => [["index", v.query.index, "int"], ["pageDigest", v.data.triggerGets.pageDigest], ...more];
const props = (rows) => html`<dl class="wf-props">${rows.map(([k, value]) => html`<div><dt>${k}</dt><dd>${value}</dd></div>`)}</dl>`;

/** The four reasons, each with the word its record keeps where the card shows it. */
function stopsHtml(s, viewer, coded) {
  const stops = followUpStopsList(s.maxTries);
  return foldHtml(viewer ? FOLLOW_WORDS.stopsViewer : FOLLOW_WORDS.stops, html`<ul class="ny__list">${stops.map(({ why, lead, rest }) => html`<li><b>${lead}</b>${rest}${coded ? html` <span class="code">${why}</span>` : null}</li>`)}</ul>`, { sub: `${stops.length} reasons` });
}

/** The projects that opted out, which win over whatever this automation says, each linked to its Settings. */
function optedOutHtml(v) {
  const projects = v.data?.snapshot?.projects?.projects;
  const out = (Array.isArray(projects) ? projects : []).filter((p) => p?.followUps === false && typeof p.id === "string").map((p) => p.id);
  if (out.length === 0) return null;
  return html`<p class="wf-sys__l">Off for ${out.slice(0, 6).map((id, i) => html`${i > 0 ? ", " : null}<a class="link" href="${hrefOf("project", { id })}">${id}</a>`)}${out.length > 6 ? ` and ${out.length - 6} more` : null}, which opted out in ${out.length === 1 ? "its" : "their"} Settings.</p>`;
}

/** The first line: whether they go, in a word, and what that means. A forge that only records says so, whatever its trigger says. */
function sayHtml(s, t) {
  const word = MODE_WORD[s.mode];
  const rest = s.why === "forge-not-measured" ? ` on ${FORGE_LABELS[t.forge] ?? t.forge}, whatever this automation says: what it would send is recorded, and nothing is sent.` : FOLLOW_WORDS[s.unset === true ? "unset" : s.mode];
  // What on means for a person who never opened the form: paid runs nobody starts, how many and for how much at most.
  const most = followUpMostText(s);
  return html`<p class="wf-say"><span>${s.fresh === true ? FOLLOW_WORDS.whatFresh : FOLLOW_WORDS.what} <b>${word}</b>${rest}${most === null ? null : ` ${most}`}</span></p>`;
}

/**
 * What Follow-ups means, behind the ? of its head. The card's ? also says which presses apply at once; here that is said under the
 * presses, where they are drawn, so a viewer's ? names none.
 */
export const FOLLOW_HELP = Object.freeze({ what: "Follow-ups", body: "Each is a run that starts by itself, in the same session where its automation keeps one, and on the model its task drew, within the rounds and the limits below. A start lost to a crash may be paid for again.", docs: "docs/follow-ups.md#what-it-does" });

/** The card's frame: its head with the ? and its body. */
const wfCard = (title, body) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${ui.tip(FOLLOW_HELP)}</div>${body}</div>`;

/**
 * How many came to a person, its count a link to the automation's Tasks tab kept to those tasks (`?show=came`, #1462): "1, after the same checks failed again", the
 * 1 a link. The words alone where none came or none was read.
 */
function cameHtml(v, totals) {
  const text = followUpCameText(totals);
  const m = /^(at least )?(\d+)(.*)$/.exec(text);
  if (m === null || Number(m[2]) === 0 || !Number.isSafeInteger(v.query?.index)) return text;
  return html`<span>${m[1] ?? ""}<a class="link" href="${hrefOf("trigger-tasks", { index: v.query.index, show: "came", ...(typeof v.query.becauseRun === "string" ? { becauseRun: v.query.becauseRun } : {}) })}">${m[2]}</a>${m[3]}</span>`;
}

/** What stands behind Follow-ups on an automation's page (issue #1359, the WorkAutomationCalm card's "Follow-ups, opened"). Null where it can have none. */
export function triggerFollowUpsBody(v) {
  const s = settingsOf(v);
  if (s === null) return null;
  const t = rowOf(v);
  const viewer = v.role !== "operator";
  if (s.none) return html`<p class="wf-sys__l">${FOLLOW_UP_NONE_WORDS[s.none]}</p>`;
  const totals = v.data?.followUps?.totals;
  const button = (mode, label, kind, atOnce) => ui.actForm({ action: "trigger-follow-up", hidden: hiddenOf(v, [["mode", mode]]), label, kind, atOnce });
  const said = s.said.mode;
  // On a forge that only records, turning them on starts nothing until its checks are measured.
  const starts = s.why !== "forge-not-measured" && FOLLOW_UP_ACTS[t.forge] === true;
  // Change opens the form on the automation's Edit tab (issue #1359), where the page's other forms are.
  const change = `${hrefOf("trigger-edit", { index: v.query.index, ...(typeof v.query.becauseRun === "string" ? { becauseRun: v.query.becauseRun } : {}) })}#wae-repairs`;
  const acts = mayChange(v)
    ? html`<div class="tk__acts">${ui.btn({ href: change, kind: ["sm"], icon: "edit", label: FOLLOW_WORDS.change })}${said !== "on" ? button("on", FOLLOW_WORDS.turnOn, starts ? ["sm", "paid"] : ["sm"], false) : atOnceLabels(s).includes(FOLLOW_WORDS.toShadow) ? button("shadow", FOLLOW_WORDS.toShadow, ["sm", "ghost"], true) : null}${said === "off" ? null : button("off", FOLLOW_WORDS.turnOff, ["sm", "ghost"], true)}</div>`
    : null;
  const quick = acts === null ? null : atOnceText(atOnceLabels(s));
  const unbound = s.mode === "on" && s.fits && s.each.unread !== true && s.each.micros === null;
  const warning = (s.mode === "on" ? followUpNoneFitsText(s) : null) ?? (unbound ? FOLLOW_WORDS.noLimit : null);
  return html`<div class="wf-set">${sayHtml(s, t)}${optedOutHtml(v)}${props([
      ["For", followUpCausesText(s.on)],
      ["At most", followUpTriesText(s.maxTries)],
      ["Each may cost", followUpEachText(s.each)],
      ["One task in all", followUpItemText(s.itemMicros)],
      // Never on, so there is nothing to count, and nothing was read.
      ...(s.unset === true ? [] : [["Last 30 days", followUpLastText(totals)], [viewer ? "Came to a person" : "Came to you", cameHtml(v, totals)]]),
    ])}${warning === null ? null : html`<p class="tk__say tone-attention">${ui.icon("attention", { size: "sm" })}<span>${warning}</span></p>`}${stopsHtml(s, viewer, true)}${acts}${quick === null ? null : html`<p class="wf-sys__l">${quick} ${said === "on" ? FOLLOW_WORDS.cost : FOLLOW_WORDS.costOn}</p>`}<div class="wf-card__h"><p class="wf-sys__l">${FOLLOW_WORDS.forges}</p>${ui.tip(FOLLOW_HELP)}</div></div>`;
}

/** `p-trigger-follow-edit`: the WorkAutomationEdit card's Follow-ups, every setting in one form with one preview. */
export function triggerFollowUpEdit(v) {
  const body = triggerFollowUpForm(v);
  return body === null ? null : ui.card({ title: FOLLOW_WORDS.titleEdit, body });
}

/**
 * The form alone, which an automation's Edit tab draws in its Follow-ups part (issue #1359): its own preview, beside the change of
 * the rest, since the card's "Follow-ups: the preview, when only they change" says what they may cost.
 */
export function triggerFollowUpForm(v) {
  const s = settingsOf(v);
  if (s === null || s.none || !mayChange(v)) return null;
  const choice = (mode, label) => html`<label><input type="radio" name="mode" data-key="mode" value="${mode}"${s.said.mode === mode ? html` checked` : null}>${label}</label>`;
  const cause = (name, label) => html`<label class="wf-check"><input type="checkbox" name="${name}"${s.on.includes(name) ? html` checked` : null}> ${label}</label>`;
  const amount = (name, label, value, held) => html`<input class="wf-box wf-box--sm" type="text" name="${name}" inputmode="decimal" maxlength="16" autocomplete="off" aria-label="${label}, in dollars" placeholder="${held}" value="${value === null ? "" : `$${value}`}">`;
  // What holds while a box is empty: the automation's own limit, or this deployment's, or that there is none.
  const eachHeld = followUpEachText(followUpSettingsOf({ ...rowOf(v), followUp: { ...rowOf(v).followUp, mode: "on", on: s.on, maxTries: s.maxTries, maxCostUsd: undefined, maxItemUsd: undefined } }, { deployment: v.data?.followUps?.deployment }).each);
  return html`<div class="wf-set"><p class="wf-say"><span>${s.fresh === true ? FOLLOW_WORDS.whatEditFresh : FOLLOW_WORDS.whatEdit}</span></p>${ui.actForm({
      action: "trigger-follow-up", hidden: hiddenOf(v, [["form", true, "json"]]), label: "Preview the change", kind: ["sm"],
      fields: html`<div class="wf-set"><div class="tk__acts"><div class="seg" role="group" aria-label="Follow-ups">${choice("on", "On")}${choice("shadow", "Shadow")}${choice("off", "Off")}</div>${cause("checks", "Failed checks")}${cause("conflict", "Merge conflicts")}</div>${props([
        [FOLLOW_WORDS.rounds, html`<input class="wf-box wf-box--sm" type="number" name="maxTries" data-type="int" min="1" max="${FOLLOW_UP_TRIES_MAX}" aria-label="${FOLLOW_WORDS.rounds}" value="${s.maxTries}"><small class="ae-why">${FOLLOW_WORDS.roundsDo}</small>`],
        ["Each may cost", amount("maxCostUsd", "What each may cost", s.said.maxCostUsd, eachHeld)],
        ["One task in all", amount("maxItemUsd", "What one task may cost in all", s.said.maxItemUsd, followUpItemText(null))],
        ["Its session", s.fresh === true ? FOLLOW_WORDS.sessionFresh : FOLLOW_WORDS.session],
      ])}${stopsHtml(s, false, false)}</div>`,
    })}<p class="wf-sys__l">${s.fresh === true ? FOLLOW_WORDS.forgesEditFresh : FOLLOW_WORDS.forgesEdit}</p></div>`;
}

/** Its follow-ups in a line, for the Edit tab's Follow-ups part (issue #1359): on, in shadow or off, for what, and what they may cost. */
export function followUpLine(v) {
  const s = settingsOf(v);
  if (s === null) return null;
  if (s.none) return FOLLOW_UP_NONE_WORDS[s.none];
  const word = { on: "on", shadow: "in shadow", off: "off" }[s.mode] ?? s.mode;
  return s.mode === "off" ? "off" : `${word}, for ${followUpCausesText(s.on)}: ${followUpTriesText(s.maxTries)}`;
}
