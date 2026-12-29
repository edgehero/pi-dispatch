/**
 * Automations (issue #1710, the WorkAutomationsCalm card): `/automation`, what needs a look, what starts pi, and what does it draw from?
 *
 *   p-wac-look    what is wrong or waits for a person, each with its reason and the one button that helps; nothing where all is well;
 *   p-wac-list    a line an automation, last used on top: its switch, its sentence, its project, its pool or model, its last 7 runs;
 *   p-wac-pools   a line a shared pool that one of them draws from (#1683), with who draws now; nothing where none has a name;
 *   p-wac-week    the next 7 days, a mark a day for a schedule and a bar of 24 hours a day for quiet hours;
 *   p-wac-new     a sentence the Assistant drafts, and the templates;
 *   p-wac-rest    the map, the event check, the starters, the always-on ones, the workflows, a whole file.
 *
 * Its rows are `automationsOf`'s (`automation.mjs`), which also says each one's sentence. A read that did not answer is said where it
 * would have stood and is never drawn as none: no count, no dots, no bar. A viewer reads the same page and can press no switch.
 */
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { SCHEDULES_PART_TEXT, scheduleFilesDiffer } from "../../trigger-list.mjs";
import { fileUnreadWord } from "../../secrets-view.mjs";
import { docsHref } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { mixThin, poolTitleOf, shortOf } from "../pool-mix.mjs";
import { automationPickHref, namedParts } from "../pool-named.mjs";
import { clockHtml, timeHtml } from "../when.mjs";
import { AUTOMATION_FILTERS, AUTOMATIONS_WORDS, automationsOf, doesHtml, floorCauseOf, heldUntil, kindOf, neverSubjects, rowsChosen, schedulesUnreadText, startsHtml, switchHidden } from "./automation.mjs";
import { wfCard } from "./automation-page.mjs";
import { changesOffered, count, plural, shownPath, snapshotMissingText } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { cameTo } from "./history-calm.mjs";
import { quietHolds, quietMaybe, quietUntilHtml } from "./hours.mjs";
import { pageMarks, projectSlot } from "./overview.mjs";
import { partsOf, poolHref, poolLine, poolsOf } from "./pools.mjs";
import { residentAction } from "./residents.mjs";

/** The card's own words, for the docs, the ledger and the tests. */
export const AUTOMATIONS_PAGE_WORDS = Object.freeze({
  look: "Needs a look",
  list: "What starts pi",
  every: "Every project",
  pools: "What they draw from",
  poolHelp: "A few models under one name. Each run draws one by chance when it starts, by the shares a person set, among those that can run then.",
  week: "The next 7 days",
  quiet: "Quiet hours",
  weekNone: "No schedule and no quiet hours: nothing here starts by the clock.",
  say: "Say what you want",
  sayLabel: "What should start pi, and what should it do?",
  sayExample: "Every Monday, update the dependencies in billing",
  draft: "Draft it",
  sayNone: "This deployment has no Assistant to read a sentence. The form asks the same things.",
  template: "Start from a template",
});
const W = AUTOMATIONS_PAGE_WORDS;
const SHOWN = Object.freeze({ look: 4, rows: 7, pools: 4, week: 6, templates: 3 });
const DAY = 86_400_000, RUNS = 7;
const DAYS = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const you = (view) => view?.role === "operator";
const list = (v) => (Array.isArray(v) ? v : []);
const icon = (name) => ui.icon(name, { size: "sm" });
const sys = (text) => html`<p class="wf-sys__l">${text}</p>`;
const small = (label, href, glyph = null) => ui.btn({ label, href, kind: ["sm"], ...(glyph === null ? {} : { icon: glyph }) });
const clock = (ms) => `${String(new Date(ms).getUTCHours()).padStart(2, "0")}:${String(new Date(ms).getUTCMinutes()).padStart(2, "0")}`;
/** The first `shown` of a list, and the rest behind one control that says how many. */
const folded = (rows, shown, draw) => html`${draw(rows.slice(0, shown))}${rows.length <= shown ? null : html`<details class="cl-f" data-live-fold><summary class="cl-more">${count(rows.length - shown)} more</summary>${draw(rows.slice(shown))}</details>`}`;

// ---- what needs a look ------------------------------------------------------------------------------------------------------------

/** What a note of `neverTakesEffect` is about and the button that helps: a cap on its automation's Edit, a window under Settings. */
function neverLine(view, m, note) {
  const row = note.reason === "no-open-hour" ? null : m.rows.find((r) => r.key === `rule:${(neverSubjects(note)[0] ?? 0) - 1}`) ?? null;
  const cap = note.reason === "job-cap-over-window";
  const href = note.reason === "no-open-hour" ? `${hrefOf("settings-defaults")}#p-wdfc-xwin` : row === null ? hrefOf("automation-map") : cap ? `${hrefOf("trigger-edit", { index: row.index })}#wae-paid` : row.href;
  const label = note.reason === "no-open-hour" ? "Change quiet hours" : cap ? "Lower its cap" : "Open it";
  return { mark: ui.mark("fix"), title: row === null ? note.title : cap ? `${row.name} is refused every time` : `${row.name} never starts`, small: note.sentence, href, button: changesOffered(view) ? small(label, href) : null };
}

const ASKS = Object.freeze({ question: "asks a question", approval: "asks for an approval", "resident-question": "asks a question" });
/** What waits for a person on one automation: the first of it, with how much more there is. */
function waitingLine(view, row) {
  const it = row.items[0], more = row.items.length - 1;
  const asks = Object.hasOwn(ASKS, it.kind);
  const href = it.pageHref ?? it.rowHref ?? it.refHref ?? row.href;
  const when = Number.isFinite(it.at) ? html`, ${timeHtml(it.at, view.now)}` : null;
  const words = asks ? it.lead ?? html`${it.ref === row.name ? "On its page" : it.ref}${when}` : it.say ?? it.lead ?? it.why;
  const title = asks ? `${row.name} ${it.word === "To do" ? "has something for you to do" : ASKS[it.kind]}` : it.kind === "resident" ? `${row.name} stopped` : `${row.name} needs ${you(view) ? "you" : "a person"}`;
  const button = !changesOffered(view) ? null : asks ? small(it.word === "To do" ? "Open it" : "Answer", href) : it.act ?? small("Open it", href);
  return { mark: ui.mark(row.mark ?? (asks ? "ask" : "fix"), { you: you(view) }), title, small: html`${words}${more > 0 ? html` And ${count(more)} more.` : null}`, href, button };
}

/** Every line of Needs a look: what holds the page back, what can never start, what is gone, what slipped, then what waits for a person. */
export function lookLines(view) {
  const m = automationsOf(view);
  if (m === null) return [];
  const lines = [], can = changesOffered(view);
  if (!m.fileRead) {
    const why = fileTrouble(m.file, "triggers file", view.data?.snapshot ?? null);
    // One word per case (`fileUnreadWord`, issue #988): a file nobody could read "could not be read", one read and refused "does not load".
    lines.push({ mark: ui.mark("fix"), title: m.file?.unset ? "No triggers file is configured" : `The triggers file ${fileUnreadWord("triggers", m.file) ?? "could not be read"}`, small: html`${AUTOMATIONS_WORDS.fileLead}${why === null ? null : ` ${why}`} ${AUTOMATIONS_WORDS.fileTail}`, href: hrefOf("trigger-check"), button: can ? small("Check the file", `${hrefOf("trigger-check")}#p-wecc-rest`) : null });
  }
  const differ = scheduleFilesDiffer(view.data?.snapshot?.hostBudgets);
  if (differ !== null) lines.push({ mark: ui.mark("fix"), title: AUTOMATIONS_WORDS.differTitle, small: `${differ.join(" and ")}: each machine's ${AUTOMATIONS_WORDS.differ}`, href: hrefOf("host", { name: differ[0] }), button: can ? small(`Open ${differ[0]}`, hrefOf("host", { name: differ[0] })) : null });
  for (const note of m.never) lines.push(neverLine(view, m, note));
  for (const row of m.rows.filter((r) => r.t?.modelPool?.missing === true)) lines.push({ mark: ui.mark("fix"), title: `${row.name} asks for a pool that is gone`, small: `${poolTitleOf(row.t.modelPool.name)} is not in the file, so it starts nothing until it has a pool or a model.`, href: automationPickHref(row.index, "shared"), button: can ? small("Choose a pool", automationPickHref(row.index, "shared")) : null });
  for (const row of m.rows.filter((r) => r.slipped !== null && r.slipped !== undefined)) lines.push({ mark: ui.mark("fix"), title: `${row.name} did not start on time`, small: row.slipped, href: hrefOf("trigger-history", { index: row.index }), button: can ? small("See why", hrefOf("trigger-history", { index: row.index })) : null });
  for (const row of m.rows.filter((r) => r.needs > 0)) lines.push(waitingLine(view, row));
  return lines;
}

/** `p-wac-look`: gone when all is well. */
export function automationsLook(view) {
  const lines = lookLines(view);
  if (lines.length === 0) return null;
  return wfCard({ title: W.look, body: folded(lines, SHOWN.look, (rows) => ui.lineList(rows, { say: true, cls: "cl--act" })) });
}

// ---- the filters ------------------------------------------------------------------------------------------------------------------

/** The address of this page with its filters changed. */
const here = (view, over) => {
  const q = { kind: view?.query?.kind ?? null, project: view?.query?.project ?? null, ...over };
  return hrefOf("automation", { ...(q.kind && q.kind !== "all" ? { kind: q.kind } : {}), ...(q.project ? { project: q.project } : {}) });
};

/** The kinds with how many are of each, and the projects. A kind that was not read has no count, and neither has All then. */
function filtersHtml(view, m) {
  const project = view.query?.project ?? null, kind = view.query?.kind ?? "all";
  const pool = m.rows.filter((r) => project === null || r.project === project);
  const n = (key) => (key === "all" ? (m.unread.size > 0 ? null : pool.length) : key === "needs" ? (m.waiting.known || pool.some((r) => r.needs > 0) ? pool.filter((r) => r.needs > 0).length : null) : m.unread.has(key) ? null : pool.filter((r) => kindOf(r) === key).length);
  const chips = AUTOMATION_FILTERS.map(([key, label]) => ({ key, label: key === "needs" && !you(view) ? "Needs a person" : label, n: n(key) })).filter(({ key, n: how }) => key === "all" || key === kind || how !== 0);
  const nav = html`<nav class="gl-pick" aria-label="Show">${chips.map(({ key, label, n: how }) => html`<a class="chip${key === kind ? " chip--on" : ""}" href="${here(view, { kind: key })}#p-wac-list"${key === kind ? html` aria-current="page"` : null}>${label}${how === null ? null : ` ${count(how)}`}</a>`)}</nav>`;
  const declared = list(view.data?.snapshot?.projects?.projects).map((p) => p?.id);
  const names = [...new Set([...declared, ...m.rows.map((r) => r.project), project])].filter((p) => typeof p === "string").sort();
  const pick = names.length === 0 ? null : html`<select class="wf-box wf-box--sm" data-goes aria-label="Project"><option value="${here(view, { project: null })}">${W.every}</option>${names.map((id) => html`<option value="${here(view, { project: id })}"${id === project ? html` selected` : null}>${id}</option>`)}</select>`;
  return html`<div class="flt flt--in">${nav}${pick}</div>`;
}

// ---- one line ---------------------------------------------------------------------------------------------------------------------

/** Whether it is on, as a word: what looks like a switch is one a person may press. */
const stateWord = (on) => html`<span class="au-k"><small>${on ? "On" : "Off"}</small></span>`;
const stateMark = (glyph, word, tone = "idle") => html`<span class="au-k tone-${tone}" role="img" aria-label="${word}" title="${word}">${icon(glyph)}</span>`;
/** What stands first on a line: its switch where a person may press it, how it stands where not, and a mark for one that has none. */
function switchOf(view, row) {
  if (row.spent) return stateMark("done", "It ran once");
  if (row.kind === "rule" || row.kind === "watch") {
    const hidden = changesOffered(view) ? switchHidden(view, row.index) : null;
    return hidden === null ? stateWord(row.state.on) : ui.switchHtml({ action: row.state.on ? "trigger-off" : "trigger-on", hidden, on: row.state.on, label: row.name });
  }
  // One that is always on is paused and resumed; where its page offers neither (no worker has it, the kill switch), it says its state.
  if (row.kind === "resident" && ["running", "starting", "restarting", "paused"].includes(row.r.state)) {
    const on = !row.r.paused && row.r.state !== "paused";
    const may = changesOffered(view) && residentAction(row.r, view) !== null && !(row.r.state === "paused" && !row.r.paused);
    return may ? ui.switchHtml({ action: on ? "resident-pause" : "resident-resume", hidden: [["name", row.name]], on, label: row.name }) : stateWord(on);
  }
  return stateMark(row.state.icon, row.state.word, row.state.tone);
}

/** What a run costs at most, as its automation says it. */
const mayCost = (t) => (isNoLimit(t.maxCostUsd) ? "no limit of its own" : t.maxCostUsd === undefined || t.maxCostUsd === null ? "the deployment's limit, if it has one" : `$${Number(t.maxCostUsd).toFixed(2)} a run, or the deployment's limit where that is lower`);

/** The pool or the model a line draws from: `{ title, sub, bar, href, words }`; null for one that runs no model. */
export function drawsOf(view, row) {
  const none = "no pool";
  if (row.kind === "resident") {
    const refs = list(row.r.models).map((x) => x.ref);
    return refs.length === 0 ? null : { title: refs.slice(0, 2).map(shortOf(refs)).join(", ") + (refs.length > 2 ? `, ${refs.length - 2} more` : ""), sub: none, href: row.href };
  }
  const t = row.t;
  if ((row.kind !== "rule" && row.kind !== "watch") || !t || (t.type === "watch" && t.mode === "issue") || t.main?.proof === "checks") return null;
  const m = view.data?.models ?? null;
  const known = m !== null && m.state !== "unreadable";
  const trouble = (parts, pool = null) => {
    if (parts.length === 0 || !parts.every((p) => p.now === 0)) return null;
    const back = list(pool?.candidates).map((c) => c.stoppedUntil).filter(Number.isSafeInteger);
    return back.length === 0 ? "none can run now" : html`none can run until ${clockHtml(Math.min(...back), view.now)}`;
  };
  if (typeof t.modelPool?.name === "string") {
    const scope = typeof t.modelPool.scope === "string" ? t.modelPool.scope : "default";
    const title = `${poolTitleOf(t.modelPool.name)}${scope === "default" ? "" : `, in ${scope}`}`;
    if (t.modelPool.missing === true) return { title: `${title} is gone`, sub: "it starts nothing", href: automationPickHref(row.index, "shared") };
    const pool = known ? list(m.sharedPools).find((p) => p.name === t.modelPool.name && p.scope === scope) ?? null : null;
    const parts = pool === null ? namedParts(view, t.modelSelection) : partsOf(m, pool);
    return { title, bar: parts.length === 0 ? null : mixThin(parts, title), sub: trouble(parts, pool), href: poolHref({ name: t.modelPool.name, scope }) };
  }
  const href = `${hrefOf(row.kind === "watch" ? "watch" : "trigger-edit", row.kind === "watch" ? null : { index: row.index })}${row.kind === "watch" ? "" : "#p-wae-pool"}`;
  if (t.modelSelection?.kind === "random" || t.modelSelection?.strategy === "random") {
    const pool = known ? list(m.randomPools).find((p) => p.index === row.index && !p.shared && p.part !== "review") ?? null : null;
    const parts = pool === null ? namedParts(view, t.modelSelection) : partsOf(m, pool);
    return { title: "Its own pool", bar: parts.length === 0 ? null : mixThin(parts, `${row.name}, its own pool`), sub: trouble(parts, pool), href };
  }
  const model = typeof t.model === "string" ? t.model : null;
  return { title: model === null ? "The usual model" : model.startsWith("role:") ? `The role ${model.slice(5)}` : shortOf([model])(model), sub: none, href };
}

const WENT = Object.freeze({ ok: "went well", bad: "failed or refused", no: "ended with nothing" });
/** The last 7 runs as dots, the newest at the end; words where they were not read, and nothing for one that has no runs of its own. */
function dotsHtml(view, row) {
  if (row.kind !== "rule") return html`<small class="dt">${row.state.switch === true ? null : row.state.word}</small>`;
  if (row.recent === null) return html`<small class="dt">not known</small>`;
  const marks = pageMarks(view), asks = `waits for ${you(view) ? "you" : "a person"}`;
  const runs = [...row.recent].reverse().map((r) => cameTo(r, marks));
  // A history that was cut may hold more runs than were read: an empty place is then not known, and never "no run".
  const empty = row.cut ? "not known" : "no run";
  const all = [...runs, ...Array.from({ length: RUNS - runs.length }, () => null)];
  return html`<span class="dt" role="img" aria-label="Last 7 runs: ${all.map((k) => (k === null ? empty : k === "you" ? asks : WENT[k])).join(", ")}">${all.map((k) => k === "ok" ? html`<i></i>` : html`<i class="dt--${k ?? "no"}"></i>`)}</span>`;
}

/** Its last run in plain words, the way to it; not known where the history was not read. */
function lastHtml(view, row) {
  const r = row.recent?.[0];
  if (r === undefined) return row.recent === null || row.cut ? "not known: the run history was not read" : "none in 30 days";
  const k = cameTo(r, pageMarks(view)), at = Date.parse(r.endedAt ?? r.startedAt ?? ""), href = typeof r.jobId === "string" ? hrefOf("run", { id: r.jobId }) : null;
  const words = html`${Number.isFinite(at) ? html`${timeHtml(at, view.now)}, ` : null}${k === "you" ? `waits for ${you(view) ? "you" : "a person"}` : k === "bad" ? r.outcome === "failed" ? "failed" : "refused" : WENT[k]}`;
  return href === null ? words : html`<a class="link" href="${href}">${words}</a>`;
}

/** What a line opens under its name: what starts it, what it does, draws from and may cost, how it went, and its buttons. */
function openedHtml(view, row) {
  const t = row.t, facts = [], add = (k, v) => { if (v !== null && v !== undefined && v !== "") facts.push([k, v]); };
  if (row.kind === "rule") {
    add("Starts", html`${startsHtml(t, row.zone)}`);
    add("Does", html`${doesHtml(t)}`);
    add("Draws from", drawsOf(view, row)?.title);
    add("May cost", mayCost(t));
    add("Who may start it", row.who);
    add("Where", row.where);
    add("This week", row.spent ? null : row.week);
    add("Last run", lastHtml(view, row));
    add("30 days", row.month);
    add("Next", t.type === "cron" ? row.nextHtml : null);
    add("Also", list(row.adds).filter((a) => a.text !== "no dollar limit of its own" && a.text !== "reviewed constraints").map((a) => a.text).join(", "));
    add("Rule", row.rule);
  } else for (const [k, v] of row.props) add(k, v);
  return html`<div class="au-b"><dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>${list(row.note).map(sys)}<div class="tk__acts">${row.acts(view)}</div></div>`;
}

function lineHtml(view, row) {
  const slot = row.project === null ? null : projectSlot(row.project, view.data?.snapshot);
  const draws = drawsOf(view, row);
  const until = row.kind === "rule" && !row.off && !row.spent ? heldUntil(view, row) : null;
  const says = html`${until === null ? null : html`<b>${quietUntilHtml(until, view.now)}.</b> `}${row.sentence}`;
  return html`<li${row.off || row.spent ? html` class="au--off"` : null}>${switchOf(view, row)}<details class="au-o" data-live-fold><summary><b>${row.name}</b><small>${says}</small></summary>${openedHtml(view, row)}</details>${row.project === null ? html`<span></span>` : html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${row.project}</span>`}${draws === null ? html`<span class="au-p"></span>` : html`<a class="au-p" href="${draws.href}"><b>${draws.title}</b>${draws.bar ?? null}${draws.sub === null || draws.sub === undefined ? null : html`<small>${draws.sub}</small>`}</a>`}${dotsHtml(view, row)}</li>`;
}

/** Those used last on top; one whose last use is not known, or that never ran, after them in the file's order. */
const byLast = (rows) => rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => (typeof b.last === "number" ? b.last : -1) - (typeof a.last === "number" ? a.last : -1) || i - j).map(([r]) => r);

/** What this page could not read, in a sentence each, under the list it leaves short. */
function unreadNotes(view, m) {
  const shows = (key) => ["all", "needs", key].includes(view.query?.kind ?? "all");
  const cause = m.rows.some((r) => r.kind === "rule") ? floorCauseOf(m.list) : null;
  return [
    ...(m.unread.has("always") && shows("always") ? [html`<b>${AUTOMATIONS_WORDS.residentsUnreadTitle}.</b> ${AUTOMATIONS_WORDS.residentsUnread}`] : []),
    ...(m.unread.has("learning") && shows("learning") ? [html`<b>${AUTOMATIONS_WORDS.dispatchersUnreadTitle}.</b> ${AUTOMATIONS_WORDS.dispatchersUnread}`] : []),
    ...(cause === null && m.list?.stats?.unread === true && m.rows.some((r) => r.kind === "rule") ? ["The run history could not be read, so no last run and no count is known."] : []),
    ...(cause === null ? [] : [`A run may be missing from the dots and the counts: ${cause}.`]),
    ...[...new Set(list(view.data?.never?.untold).map((u) => u.reason))].map((reason) => html`<b>What can never start is not judged.</b> ${AUTOMATIONS_WORDS.neverUntold[reason] ?? "What it stands on could not be read."}`),
    ...m.problems,
    ...(view.role === "viewer" ? [AUTOMATIONS_WORDS.viewerReads] : []),
  ];
}

/** `p-wac-list`: What starts pi, one list, the kinds a filter over it. */
export function automationsList(view) {
  const m = automationsOf(view);
  if (m === null) return wfCard({ title: W.list, body: html`<p class="wf-say"><span>${snapshotMissingText(view)}</span></p>` });
  const notes = unreadNotes(view, m).map((words) => html`<p class="wf-sys__l">${icon("info")} ${words}</p>`);
  if (m.rows.length === 0 && m.unread.size === 0) return wfCard({ title: W.list, body: html`<p class="wf-say"><span>${AUTOMATIONS_WORDS.emptyTitle}. ${AUTOMATIONS_WORDS.empty}</span></p>${notes}` });
  const rows = byLast(rowsChosen(m, view));
  const none = view.query?.kind === "needs" ? (m.waiting.known ? "None of them needs a person now." : "What waits for a person could not be read whole.") : "None of them is of this kind here.";
  const bare = m.rows.length === 0 && rows.length === 0; // None was read, which its notes say: that is not none.
  const body = bare ? null : rows.length === 0 ? html`<p class="wf-say"><span>${none} <a class="link" href="${hrefOf("automation")}">All of them</a></span></p>` : folded(rows, SHOWN.rows, (some) => html`<ul class="au">${some.map((r) => lineHtml(view, r))}</ul>`);
  return wfCard({ title: W.list, body: html`${filtersHtml(view, m)}${body}${notes}` });
}

// ---- what they draw from -----------------------------------------------------------------------------------------------------------

/** `p-wac-pools`: the shared pools in use, the most used first. */
export function automationsPools(view) {
  const m = automationsOf(view), models = view.data?.models ?? null;
  if (m === null) return null;
  const named = m.rows.filter((r) => typeof r.t?.modelPool?.name === "string" && r.t.modelPool.missing !== true);
  if (named.length === 0) return null;
  const end = html`<a class="link" href="${hrefOf("models")}">Models</a>`;
  const help = { what: "Pool", body: W.poolHelp, docs: "docs/model-pools.md#a-pool-in-the-file" };
  if (models === null || models.state === "unreadable") return wfCard({ title: W.pools, help, end, body: html`<p class="wf-say"><span>The models could not be read, so who draws now is not known.</span></p>` });
  const pools = poolsOf(view).filter((p) => p.shared && p.uses.length > 0);
  const rest = m.rows.filter((r) => ["rule", "watch", "resident"].includes(r.kind) && !named.includes(r) && drawsOf(view, r) !== null);
  const one = rest.every((r) => r.kind === "resident" ? list(r.r.models).length < 2 : r.t.modelSelection === undefined);
  const sub = rest.length === 0 ? null : `the other ${rest.length === 1 ? "one" : count(rest.length)} ${one ? rest.length === 1 ? "has one model" : "have one model each" : `${rest.length === 1 ? "draws" : "draw"} from no shared pool`}`;
  return wfCard({ title: W.pools, help, sub, end, body: folded(pools, SHOWN.pools, (some) => html`<ul class="pl">${some.map((p) => poolLine(view, models, p))}</ul>`) });
}

// ---- the week ----------------------------------------------------------------------------------------------------------------------

const DID = Object.freeze({ r: "ran", w: "will start", x: "will be refused", n: "nothing", u: "not known" });
/** What a schedule does on each of the seven days: one letter a day, with the times it names. */
function daysOf(view, w, lane, refused) {
  const days = Array.from({ length: 7 }, () => ({ ran: [], next: [] }));
  const at = (ms) => days[Math.floor((ms - w.start) / DAY)];
  for (const o of list(lane.occurrences)) {
    if (o.kind === "ran") { at(o.at)?.ran.push(o.at); continue; }
    if (o.at < view.now) continue;
    // Quiet hours move it to where they end, and hours that begin there on to where those end; past the week it is not drawn.
    const to = o.to ?? o.at;
    if (to < w.end) at(to)?.next.push(to);
  }
  const unknown = typeof lane.problem === "string";
  return days.map((d) => ({ k: d.ran.length > 0 ? "r" : d.next.length > 0 ? (refused ? "x" : lane.hidden ? "u" : "w") : unknown ? "u" : "n", at: [...d.ran, ...d.next] }));
}

const KILO = 26;
/** One day of quiet hours, as a small bar of 24 hours: blue where work may start, grey where it waits. */
function hoursHtml(day, start, spans) {
  const cut = spans.map((s) => [Math.max(s.start, start), Math.min(s.end, start + DAY)]).filter(([a, b]) => b > a);
  const x = (ms) => ((ms / DAY) * KILO).toFixed(1);
  const says = cut.length === 0 ? "open" : `quiet ${cut.map(([a, b]) => `${clock(a)} to ${b === start + DAY ? "24:00" : clock(b)}`).join(", ")}`;
  return html`<svg class="hr-l" width="${KILO}" height="12" role="img" aria-label="${day}: ${says}"><rect class="hr-o" width="${KILO}" height="12" rx="3"/>${cut.map(([a, b]) => html`<rect class="hr-q" x="${x(a - start)}" width="${x(b - a)}" height="12" rx="2"/>`)}</svg>`;
}

/** `p-wac-week`: a line a schedule and a line a scope of quiet hours. */
export function automationsWeek(view) {
  const m = automationsOf(view), w = m?.list?.week ?? null;
  if (w === null) return null;
  const refused = new Set(m.never.filter((n) => n.reason === "job-cap-over-window").flatMap((n) => neverSubjects(n).map((row) => row - 1)));
  const names = Array.from({ length: 7 }, (_, i) => DAYS[new Date(w.start + i * DAY).getUTCDay()]);
  // An agent's read leaves out what a quiet time is over, so whether one moves a start is not known, and none is drawn as if it would.
  const maybe = (row) => w.quiet.some((q) => quietMaybe(q, row?.t ?? null));
  // One that is off starts nothing, which its line says: it has no line here.
  const lanes = w.lanes.map((lane) => ({ lane, row: m.rows.find((r) => r.key === `rule:${lane.index}`) ?? null })).filter(({ row }) => row === null || !row.off).map((one) => ({ ...one, hidden: maybe(one.row) }));
  const hidden = maybe(null) || lanes.some((one) => one.hidden);
  const schedules = lanes.map(({ lane, row, hidden }) => html`<li><span>${row?.name ?? lane.name ?? lane.id}</span>${daysOf(view, w, { ...lane, hidden, occurrences: heldStarts(view, w, lane, row) }, refused.has(lane.index)).map((d, i) => html`<i class="pw--${d.k === "u" ? "n" : d.k}" role="img" aria-label="${names[i]}: ${DID[d.k]}${d.at.length === 0 ? "" : d.at.length > 3 ? `, ${d.at.length} times` : ` ${d.at.map(clock).join(", ")}`}">${d.k === "x" ? icon("failed") : null}</i>`)}</li>`);
  const scopes = new Map();
  for (const q of w.quiet) scopes.set(q.scope, [...(scopes.get(q.scope) ?? []), ...list(q.intervals)]);
  const quietName = (scope) => (typeof scope !== "string" ? "Something" : scope === "*" ? "Everything" : /^[a-z]+:/.test(scope) && !/^[A-Za-z]:[\\/]/.test(scope) ? scope.replace(/^[a-z]+:/, "") : shownPath(scope));
  const quiet = [...scopes].map(([scope, spans]) => html`<li class="pw__q"><span>${quietName(scope)} is quiet</span>${names.map((day, i) => hoursHtml(day, w.start + i * DAY, spans))}</li>`);
  const rows = [...schedules, ...quiet], head = html`<li><span></span>${names.map((d) => html`<small>${d}</small>`)}</li>`;
  // One problem of many schedules is said once, with how many it is of.
  const byProblem = new Map();
  for (const { lane, row } of lanes) if (typeof lane.problem === "string") byProblem.set(lane.problem, [...(byProblem.get(lane.problem) ?? []), row?.name ?? lane.id]);
  const problems = [...byProblem];
  const notes = [
    ...(m.list.schedulersUnread ? [schedulesUnreadText(view)] : []),
    // Issue #986: a list read in part, so an earlier start, and a schedule the list lacks, may be registered.
    ...(m.list.schedulesReadInPart ? [SCHEDULES_PART_TEXT] : []),
    ...(hidden ? ["What the quiet hours are over is not in this read, so whether a start waits is not known."] : []),
    ...(w.quietUnknown ? ["The quiet hours could not be read, so none is drawn here and some may hold."] : []),
    ...problems.map(([problem, who]) => `${who.length > 2 ? `${who.length} schedules` : who.join(" and ")}: ${problem}`),
    ...(w.lanesCut > 0 ? [`${plural(w.lanesCut, "more schedule")} not drawn.`] : []),
    ...(w.quietCut > 0 ? [`${plural(w.quietCut, "more quiet window")} not drawn.`] : []),
  ];
  const body = rows.length === 0 ? (notes.length > 0 ? null : html`<p class="wf-say"><span>${W.weekNone}</span></p>`) : schedules.length + quiet.length <= SHOWN.week + 2 ? html`<ul class="pw">${head}${rows}</ul>` : html`<ul class="pw">${head}${schedules.slice(0, SHOWN.week)}${quiet.slice(0, 2)}</ul><details class="cl-f" data-live-fold><summary class="cl-more">${count(Math.max(0, schedules.length - SHOWN.week) + Math.max(0, quiet.length - 2))} more</summary><ul class="pw">${schedules.slice(SHOWN.week)}${quiet.slice(2)}</ul></details>`;
  return wfCard({ title: W.week, sub: "UTC", end: small(W.quiet, `${hrefOf("settings-defaults")}#p-wdfc-xwin`, "clock"), body: html`${body}${notes.map(sys)}` });
}

/** A schedule's starts, each with where quiet hours over its folder or everything move it (`to`). */
function heldStarts(view, w, lane, row) {
  const spans = w.quiet.filter((q) => quietHolds(q, row?.t ?? null)).flatMap((q) => list(q.intervals));
  return list(lane.occurrences).map((o) => {
    if (o.kind === "ran") return o;
    let to = o.at;
    for (let hop = 0; hop < 64; hop += 1) {
      const over = spans.find((s) => s.start <= to && to < s.end);
      if (over === undefined) break;
      to = over.end;
    }
    return { ...o, to };
  });
}

// ---- a new one ---------------------------------------------------------------------------------------------------------------------

/** `p-wac-new`: a sentence for the Assistant and the templates; a reader who starts none has the templates to read. */
export function automationsNew(view) {
  const can = changesOffered(view), m = automationsOf(view), builtins = list(view.data?.starters?.builtins);
  const applied = new Set(list(view.data?.starters?.applied).map((r) => r.name));
  const three = [...builtins.filter((b) => !applied.has(b.name)), ...builtins.filter((b) => applied.has(b.name))].slice(0, SHOWN.templates);
  const chips = builtins.length === 0 ? null : html`<nav class="gl-pick" aria-label="${W.template}">${three.map((b) => html`<a class="chip" href="${hrefOf("starter", { name: b.name })}">${b.label}</a>`)}<a class="chip" href="${hrefOf("starters")}">All ${count(builtins.length)}</a></nav>`;
  if (!can) return chips === null ? null : wfCard({ title: "Templates", body: chips });
  if (m?.fleetChat === null || m === null) return wfCard({ title: W.say, body: html`<p class="wf-say"><span>${W.sayNone}</span></p><div class="tk__acts">${small(AUTOMATIONS_WORDS.fillForm, hrefOf("trigger-add"), "edit")}${ui.outLink({ href: docsHref("docs/fleet-chat.md"), label: AUTOMATIONS_WORDS.setUpAssistant })}</div>${chips}` });
  return wfCard({ title: W.say, body: html`<div class="sayit"><input type="text" id="wac-say" maxlength="2000" placeholder="${W.sayExample}" aria-label="${W.sayLabel}"><button class="btn btn--sm btn--primary" type="button" data-chat-say="${AUTOMATIONS_WORDS.askLead}" data-chat-say-field="wac-say">${W.draft}</button></div>${chips}` });
}

/** `p-wac-rest`: the ways on, each with what it holds now. */
export function automationsRest(view) {
  const m = automationsOf(view), s = view.data?.starters ?? null;
  const newer = list(s?.applied).filter((r) => list(r.copy?.states).includes("newer")).length, applied = list(s?.applied).length;
  const of = (kind) => (m === null ? [] : m.rows.filter((r) => r.kind === kind)).length;
  const unread = (key) => m === null || m.unread.has(key);
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "flows", title: "Map", small: "what starts what", href: hrefOf("automation-map") },
    { icon: "eye", title: "Check an event", small: "which one would it start?", href: hrefOf("trigger-check") },
    { icon: "box", title: "Starters", small: s === null ? "not read" : newer > 0 ? `${count(newer)} ${newer === 1 ? "has" : "have"} an upgrade` : applied > 0 ? `${count(applied)} applied` : "none applied yet", href: hrefOf("starters") },
    { icon: "fleet", title: "Always on", small: unread("always") ? "not read" : of("resident") === 0 ? "none yet" : count(of("resident")), href: hrefOf("residents") },
    { icon: "chain", title: "Watch and dispatchers", small: unread("learning") ? "not read" : plural(of("dispatcher"), "dispatcher"), href: hrefOf("watch") },
    { icon: "folder", title: "The files", small: "check a whole one", href: `${hrefOf("trigger-check")}#p-wecc-rest` },
  ]) });
}

export const AUTOMATIONS_PANELS = Object.freeze([["p-wac-look", automationsLook], ["p-wac-list", automationsList], ["p-wac-pools", automationsPools], ["p-wac-week", automationsWeek], ["p-wac-new", automationsNew], ["p-wac-rest", automationsRest]]);
const two = (...ids) => ({ cls: "wf-cols wf-cols--even", items: ids.map((id) => ({ cls: "wf-stack", items: [id] })) });
export const AUTOMATIONS_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wac-look", "p-wac-list", "p-wac-pools", two("p-wac-week", "p-wac-new"), "p-wac-rest"] }]);
/** With none yet, saying what you want leads. */
export const AUTOMATIONS_FIRST_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wac-look", "p-wac-new", "p-wac-list", "p-wac-pools", "p-wac-week", "p-wac-rest"] }]);
export const automationsLayout = (view) => { const m = automationsOf(view); return m !== null && m.rows.length === 0 && m.unread.size === 0 ? AUTOMATIONS_FIRST_LAYOUT : AUTOMATIONS_LAYOUT; };
