/**
 * Runs (`/runs`, issue #737, the WorkRunsCalm card since issue #1713), split out of `../panels.mjs`,
 * which re-exports what this module exports. The rules every panel keeps (one pure, deterministic renderer per region,
 * every value through `html`, the role and run-text rule, the action controls and the PATHS rule) are stated once, in
 * `../panels.mjs`'s header.
 *
 * The page is calm (issue #1713, the WorkRunsCalm card). In sight, for both roles:
 *   - `p-wrsn-day`, the last 24 hours as one bar, each part a link to those runs, and what was paid (the fleet reader's `runsWindow`, a fold of
 *     the wide window it already caches);
 *   - `p-wrsn-list`, a line a run: first what is at work and a fault that stopped several, then the newest runs that ended, with the filters
 *     most used over them and the applied ones as chips, each removable;
 *   - `p-wrsn-rest`, the ways on, each with its value now.
 * And what its lines open, each only while the address names it (`.rg-part`):
 *   - `p-wrsn-find`, a plain GET form to the page itself, so a filtered view is a link like any other and needs no script: the search, the
 *     projects with their counts, the outcome, and every other filter in a fold. The live stream holds the panel while a field stands changed and
 *     not applied (`form.filterbar`, script.mjs);
 *   - `p-wrsn-all`, the runs as a table, 50 a page through the whole history (`readRunsPage`), grouped by UTC day, stacked on a phone, with where
 *     they were read from and the pager under them. A project's Runs tab (`p-runs`, `runsTable`) draws the same table;
 *   - `p-wrsn-out`, what the runs of the last 7 days delivered, by the reader Outcomes draws (#1308), with its states in words;
 *   - `p-wrsn-asks`, an operator's: Zero touch's question groups that runs asked in the last 7 days. Read when the page is
 *     opened and kept on the stream's ticks, since it folds two weeks of history.
 *
 * THE LISTS OFFER WHAT THE WINDOW HOLDS. A select lists the values the last 24 hours' runs carry (`runsWindow.values`,
 * each held to its field's filter rule by the reader) and the one the query holds, so a person picks a value that finds
 * runs rather than typing one, and an old link's value is still shown as chosen. The outcome and forge lists are closed
 * in code (`OUTCOME_KEYS`, `RUN_KINDS`).
 *
 * EACH PANEL IS ITS MODEL, DRAWN. `runsFiltersModel`, `runsSummaryModel`, `runsTableModel` and `runsAsksModel` are pure;
 * `runsFind`, `runsDay`, `runsList`, `runsAll`, `runsTable` and `runsAsks` draw them and add only fixed text and the wrappers, so a test reads what a panel shows without parsing its markup, as `timeline.mjs` splits its
 * model from its drawing.
 */
import { otherAgentOf } from "../../run-agent.mjs";
import { countText, outcomeCardBody } from "./outcome-parts.mjs";
import { hrefOf } from "../addresses.mjs";
import { refusedBeforeStart } from "./run-parts.mjs";
import { DEFER_TIME_MAX_MS } from "@edgehero/pi-dispatch/defer-reasons";
import { RUN_KINDS } from "@edgehero/pi-dispatch/forges";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { forgeLinkOf } from "../../read-model.mjs";
import { RUN_FILTER_FIELDS, localEventFilterValue, runVenueOf, triggerFilterValueOf, triggerIdentityOf, triggerRowOnly } from "../../run-filter.mjs";
import { OUTCOME_KEYS, OUTCOME_KEY_WORDS, VENUE_LABEL, outcomeKey, rowNumber } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { RUN_ID_RE, progressText, capMicrosOf, costText, count, ageText, mirrorUnread as mirrorWordUnread, moneyHtml, msOf, outcomeParts, plural, runCost, runLoginText, ownTaskLink, timeHtml } from "./common.mjs";
import { runModelWhereText } from "../../pool-cost-words.mjs";
import { mirrorStateOf } from "../../mirror-words.mjs";
import { pageMarks, projectSlot, runMark, slotOf } from "./overview.mjs";
import { wfCard } from "./frame.mjs";
import { openFaultsOf } from "../../faults-view.mjs";
import { setProjectsOf } from "../../work-set-view.mjs";
import { atWork } from "./jobs.mjs";
import { answerWords, questionHref } from "./paused-jobs.mjs";
import { faultNeedItem } from "./fault.mjs";
import { itemOf, jobTitle, operatorOf } from "./fleet-parts.mjs";

const note = (text) => html`<p class="wf-sys__l">${text}</p>`;

// ---- the sentences ---------------------------------------------------------------------------------------------------

/** The runs table's foot when the history could not be read at all. */
export const RUNS_UNREADABLE = "The run history could not be read.";
/** This host's own run files could not be read: the rows are the mirror's alone. */
export const RUNS_HOST_UNREADABLE = "This host's run history could not be read.";
/** The fleet's run mirror is off (a single host, or a fleet below the mirror's floor). */
export const RUNS_MIRROR_OFF = "Showing this host's runs: the fleet's run mirror is off.";
/** The mirror could not be read this time. */
export const RUNS_MIRROR_DEGRADED = "Other hosts' runs could not be read; showing this host's.";
/**
 * The same with no run to show (issue #962): this host holds none that passes the filter, and what the others hold was
 * not read, so "No run matches." would state the unread half as fact.
 */
export const RUNS_MIRROR_DEGRADED_EMPTY = "Other hosts' runs could not be read, and this host holds no run that matches.";
/**
 * After `RUNS_HOST_UNREADABLE` where the mirror gave no row by being off, or by not being asked (a reader that holds no
 * client answers it "off" unasked), so the foot says nothing of the mirror, on or off.
 */
export const RUNS_NONE_WITHOUT_HOST = "No run is listed without it, another host's included.";
/**
 * After `RUNS_HOST_UNREADABLE` where the reader asked the mirror in its place (issue #1073), by what the mirror answered:
 * the rows are the mirror's alone, and this host's runs it does not hold are what is missing; or the mirror holds none
 * that matches, which is not "No run matches."; or the mirror did not answer either, so nothing is listed.
 */
export const RUNS_HOST_MISSING = "The rows are the fleet's run mirror's: this host's runs that the mirror does not hold are missing here.";
export const RUNS_HOST_MISSING_EMPTY = "The fleet's run mirror holds no run that matches; this host's runs that the mirror does not hold are not known.";
export const RUNS_HOST_MIRROR_UNREAD = "The fleet's run mirror could not be read either, so no run is listed.";
/** No run passes the filter, said only where every side that was asked answered. */
export const RUNS_EMPTY = "No run matches.";
/**
 * Over a mirror that answered and holds more than the read's bound (its word "truncated", `mirror-words.mjs`): other
 * hosts' runs were read, and not all of them. That is neither a read that failed nor a whole answer, so an empty page
 * is not "No run matches."
 */
export const RUNS_MIRROR_CUT = "The fleet's run mirror holds more runs than were read; older runs of other hosts may be missing.";
export const RUNS_MIRROR_CUT_EMPTY = "No run matches in what was read; the fleet's run mirror holds more runs than were read.";
/** What the counts over the list count: the last 24 hours, while the list pages through the whole history. */
export const RUNS_WINDOW_TEXT = "newest first, counts of the last 24 hours";
/** The summary when the last 24 hours could not be read. */
export const RUNS_WINDOW_UNREAD = "The last 24 hours could not be counted: the run history could not be read.";
/** The summary when a side of the window (this host's files or the mirror) was not read: each count is a floor. */
export const RUNS_WINDOW_PARTIAL = "Part of the run history could not be read, so each count is at least the number shown.";
/** The summary for a project the window counts no outcomes of by itself: more projects ran than it names. */
export const RUNS_WINDOW_EVERY_PROJECT = "These are every project's counts: more projects ran than the window counts one by one.";
/** A day group for runs whose record names no instant (`endedAt`, else `startedAt`) the page can draw. */
export const RUNS_DAY_UNKNOWN = "When they ended is not recorded";

/** The readRunsPage stop, said in the foot: how many runs it examined, and that Older goes on from there. */
export function runsTruncatedText(n) {
  return `Stopped after examining ${count(n)} runs; the next page continues from there.`;
}

/**
 * Where the page's runs came from when the fleet's run mirror was read: the distinct hosts that wrote the page's rows
 * ("read from 3 hosts through the fleet's run mirror"), or null when the mirror was not read or no row names a host.
 */
export function runsSourceText(page) {
  // A mirror that answered, in an operator's word or an agent's (`mirrorStateOf`): "ok" alone lost an agent this line.
  if (mirrorStateOf(page?.mirror) !== "read") return null;
  const hosts = new Set((Array.isArray(page.runs) ? page.runs : []).map((r) => r?.host).filter((h) => typeof h === "string" && h !== ""));
  if (hosts.size === 0) return null;
  return `read from ${count(hosts.size)} ${hosts.size === 1 ? "host" : "hosts"} through the fleet's run mirror`;
}

// ---- links -----------------------------------------------------------------------------------------------------------

/** What each filter field is called on the form and on its chip. */
const FILTER_LABELS = Object.freeze({ repo: "Repository", kind: "Forge", flow: "Flow", trigger: "Trigger", project: "Project", host: "Host", backend: VENUE_LABEL, outcome: "Outcome", reason: "Reason", model: "Model", q: "Search", problems: "Show" });

/**
 * The runs page with `filter` (each set field, in `RUN_FILTER_FIELDS`' order) and `extra` (the pager's `before`). A
 * changed filter starts at the newest runs, so only the pager carries a cursor.
 */
function runsHref(filter, extra = {}) {
  const p = new URLSearchParams();
  for (const k of [...RUN_FILTER_FIELDS, "touched", "days", "scope"]) if (typeof filter?.[k] === "string" && filter[k] !== "") p.set(k, filter[k]);
  for (const [k, v] of Object.entries(extra)) p.set(k, String(v));
  const qs = p.toString();
  return qs === "" ? "/runs" : `/runs?${qs}`;
}

/** The table's part of the page, which a link inside the table stays on. */
const ALL = "#p-wrsn-all";
/** The project whose own Runs tab this is (issue #1259), or null on System > Runs: its list and its table stay on that tab. */
const ownOf = (view) => (view.page === "project-runs" && typeof view.query?.id === "string" ? view.query.id : null);
/** Where every run stands as a table: the last part of each of the two pages. */
const tableOf = (view) => (ownOf(view) === null ? ALL : "#p-runs");
/** A list of runs that `filter` narrows, on the page this one is. */
const listHref = (view, filter, extra = {}) => { const id = ownOf(view); return id === null ? runsHref(filter, extra) : hrefOf("project-runs", { id, ...(filter?.outcome === undefined ? {} : { outcome: filter.outcome }), ...extra }); };

/** `filter` without the fields named. */
function without(filter, ...fields) {
  const out = { ...(filter ?? {}) };
  for (const k of fields) delete out[k];
  return out;
}

/**
 * A trigger value as a person reads it: a triggers-file position by its row number ("row 2"), with its identity where
 * the value names it ("row 2, github label", issue #1073), a scheduler id as itself. Where today's file gives that very
 * trigger a name (issue #1359), the name first: never by a row alone, which another trigger may have held.
 */
function triggerLabel(v, view) {
  const identity = triggerIdentityOf(v);
  const name = triggerName(v, view);
  const words = identity !== null ? `row ${rowNumber(identity.index)}, ${identity.kind} ${identity.type.replace(/_/g, " ")}` : /^\d{1,4}$/.test(v) ? `row ${rowNumber(Number(v))}` : v;
  return name !== null ? `${name} (${words})` : words;
}

/** The name today's triggers file gives the trigger `v` names, where it is that very one, else null. */
function triggerName(v, view) {
  if (typeof v !== "string") return null;
  const identity = triggerIdentityOf(v);
  const listed = view?.data?.runTriggers?.triggers;
  const t = (Array.isArray(listed) ? listed : []).find((r) => (identity !== null ? r.index === identity.index && r.forge === identity.kind && r.type === identity.type : r.id === v || localEventFilterValue({ forge: r.forge, id: r.id }) === v));
  return typeof t?.name === "string" ? t.name : null;
}

/** A project's tag in its colour (`projectSlot`, its place in the projects file). */
export function projectTag(project, view) {
  const slot = projectSlot(project, view?.data?.projects ? view.data : view?.data?.snapshot);
  return html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${project}</span>`;
}

/**
 * Under a list filtered by a row alone (issue #1073), a link written before the filter took a trigger's identity: what
 * it matches, which is every run of whatever trigger held that row, and where a trigger's own runs are listed.
 */
export const RUNS_TRIGGER_ROW_ONLY = "This link names a trigger by its row alone, so a run of another trigger that held that row is listed too. Choose the trigger in the filter to list its runs alone.";

/** A filter value as its chip shows it: an outcome key by its word, a trigger by `triggerLabel`, the rest as given. */
function chipValue(field, v, view) {
  if (field === "outcome") return Object.hasOwn(OUTCOME_KEY_WORDS, v) ? OUTCOME_KEY_WORDS[v].word : v;
  if (field === "trigger") return triggerLabel(v, view);
  if (field === "problems") return "only problems";
  if (field === "project" && v === "~") return "No project recorded";
  return v;
}

// ---- p-wrsn-find -----------------------------------------------------------------------------------------------------

/** A window value list as the reader gives it: strings only (the reader holds each to its field's rule). */
const listOf = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x !== "") : []);

/**
 * The filters, as the arguments the panel hands the kit: the search pill's (`search`, `q`: a target, a repository or a
 * job id); how many applied filters stand in the More filters fold (`folded`: not the search, the project, the outcome or
 * Only problems, which stand outside it); the project chips' (`projects`: All, then each project the window counts, the
 * most runs first, then the query's own project when the window does not name it, each keeping the rest of the filter,
 * each count marked a floor where the summary's are, `windowFloor`);
 * a closed list each for outcome, forge, reason, flow, trigger, host, venue and model (`selects`: "Any", then the values
 * offered, then the query's own value when they do not hold it); the repository as text (`repo`); the fields the form
 * carries hidden (`hidden`: the project and Only problems are links, not controls, so Apply keeps them); and the applied
 * filters' chips (`applied`), each with the link that drops it. Pure, so a test reads exactly what is drawn.
 */
export function runsFiltersModel(view) {
  const f = view.query?.filter ?? {};
  const w = view.data?.runsWindow ?? null;
  const values = w?.values ?? {};
  const set = RUN_FILTER_FIELDS.filter((k) => typeof f[k] === "string" && f[k] !== "");
  const pick = (field, offered, labelOf = (v) => v) => {
    const opts = [...offered];
    if (typeof f[field] === "string" && !opts.includes(f[field])) opts.push(f[field]);
    const id = `rf-${field}`;
    return { label: FILTER_LABELS[field], id, select: { id, name: field, value: f[field] ?? "", options: [{ value: "", label: "Any" }, ...opts.map((v) => ({ value: v, label: labelOf(v) }))] } };
  };
  const outcomeLabel = (v) => (Object.hasOwn(OUTCOME_KEY_WORDS, v) ? OUTCOME_KEY_WORDS[v].word : v === "policy" ? "policy (the record's value)" : v);
  const listed = Array.isArray(w?.byProject) ? w.byProject.filter((p) => typeof p?.project === "string" && PROJECT_ID_RE.test(p.project)) : [];
  const floor = windowFloor(w);
  return {
    search: { id: "q", name: "q", value: f.q ?? null },
    folded: set.filter((k) => !["q", "project", "outcome", "problems"].includes(k)).length,
    projects: [
      { label: "All", count: w ? windowTotal(w) : null, floor, href: runsHref(without(f, "project")), on: f.project === undefined },
      ...listed.map((p) => ({ label: projectTag(p.project, view), count: Number.isSafeInteger(p.count) ? p.count : null, floor, href: runsHref({ ...f, project: p.project }), on: f.project === p.project })),
      ...(typeof f.project === "string" && !listed.some((p) => p.project === f.project) ? [{ label: f.project === "~" ? "No project recorded" : projectTag(f.project, view), count: null, href: runsHref(f), on: true }] : []),
    ],
    selects: [
      pick("outcome", OUTCOME_KEYS, outcomeLabel),
      pick("kind", RUN_KINDS),
      pick("reason", listOf(values.reason)),
      pick("flow", listOf(values.flow)),
      pick("trigger", listOf(values.trigger), (v) => triggerLabel(v, view)),
      pick("host", listOf(values.host)),
      pick("backend", listOf(values.backend)),
      pick("model", listOf(values.model)),
    ],
    repo: { label: FILTER_LABELS.repo, id: "rf-repo", input: { id: "rf-repo", name: "repo", value: f.repo ?? null, placeholder: "owner/name", autocomplete: "off", spellcheck: false } },
    hidden: ["project", "problems", "touched", "days", "scope"].filter((k) => typeof f[k] === "string").map((k) => [k, f[k]]),
    applied: set.map((k) => ({ field: k, label: FILTER_LABELS[k], value: chipValue(k, f[k], view), href: runsHref(without(f, k)) })),
  };
}

/**
 * `p-wrsn-find` (`runsFiltersModel`, drawn): one plain GET form, and under it the applied filters' chips and Clear filters.
 * The fold is a `details`, so it opens with no script, and its fields are sent whether it is open or not.
 */
export function runsFind(view) {
  const m = runsFiltersModel(view);
  const projects = html`<div class="projseg" role="group" aria-label="Project"><span class="projseg__l">Project</span>${m.projects.map((p) => html`<a href="${p.href}"${p.on ? html` aria-current="page"` : null}>${p.label}${p.count === null ? null : html` <b>${p.floor ? "at least " : null}${count(p.count)}</b>`}</a>`)}</div>`;
  const [outcome, ...folded] = m.selects;
  const [any, ...rest] = outcome.select.options;
  const first = html`<label class="sr" for="${outcome.id}">${outcome.label}</label>${ui.select({ ...outcome.select, options: [{ ...any, label: "Any outcome" }, ...rest] })}`;
  const fields = html`${folded.map((s) => ui.field({ label: s.label, id: s.id, control: ui.select(s.select) }))}${ui.field({ label: m.repo.label, id: m.repo.id, control: ui.input(m.repo.input) })}`;
  const apply = (kind) => ui.btn({ type: "submit", label: "Apply", ...(kind === null ? {} : { kind }) });
  const more = html`<details class="wf-fold wr-more" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>More filters</b>${m.folded === 0 ? null : html`<span>${count(m.folded)} on</span>`}</summary><div class="wf-fold__b"><div class="wr-fields">${fields}</div><div class="tk__acts">${apply("sm")}</div></div></details>`;
  const hidden = m.hidden.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`);
  const form = html`<form class="filterbar wr-find" method="get" action="/runs" role="search" aria-label="Filter runs">${ui.searchPill(m.search)}${projects}${first}${hidden}${apply(null)}${more}</form>`;
  if (m.applied.length === 0) return form;
  return html`${form}<div class="wf-chips wr-on" role="group" aria-label="Applied filters">${m.applied.map((c) => ui.fchip(c))}${ui.btn({ kind: ["sm", "ghost"], label: "Clear filters", href: "/runs" })}</div>`;
}

// ---- the last 24 hours -------------------------------------------------------------------------------------------------------

/**
 * Whether the window's numbers are floors: it ended inside the day (`floor`), or a side of it, this host's files or the
 * mirror, was not read (`partial`). One rule for the strip, the project chips and the settled spend (issue #962): a
 * count said "at least" beside the same count said whole would be two answers to one question.
 */
export const windowFloor = (w) => w?.floor === true || w?.partial === true;

/** Every run the window counts: the five outcome keys and the outcomes this release does not know. */
function windowTotal(w) {
  const by = w?.byOutcome ?? {};
  return [...OUTCOME_KEYS, "other"].reduce((s, k) => s + (Number.isSafeInteger(by[k]) && by[k] > 0 ? by[k] : 0), 0);
}

/**
 * The counts and the spend the summary draws for the query's project, `{ by, spentMicros, unpriced, every }`: the
 * window's whole with no project chosen, the project's own where the window counts it (`byProject`), none at all where
 * the window names every project that ran and not this one, and the whole again, said so (`every`), where more projects
 * ran than it counts one by one.
 */
function countsFor(w, project) {
  const whole = { by: w.byOutcome ?? {}, spentMicros: w.spentMicros, unpriced: w.unpriced, every: false };
  if (project === undefined) return whole;
  const own = Array.isArray(w.byProject) ? w.byProject.find((p) => p?.project === project) : undefined;
  if (own) return { by: own.byOutcome ?? {}, spentMicros: own.spentMicros, unpriced: own.unpriced, every: false };
  if (Number.isSafeInteger(w.projectsMore) && w.projectsMore > 0) return { ...whole, every: true };
  return { by: {}, spentMicros: 0, unpriced: 0, every: false };
}

/**
 * The last 24 hours by outcome, as the bar says it, or null when
 * the window could not be read: the five counts (`strip`), each a link to those runs (the chosen project kept), "at
 * least" where the window is a floor (it ended inside the day, or a side of it was not read), the runs of an outcome
 * this release does not know when there are any; then the settled spend, a floor where the counts are (`spentFloor`),
 * and how many runs settled no amount (the chosen project's, as the counts are), and what the counts are not (`notes`). Pure.
 */
export function runsSummaryModel(view) {
  const w = view.data?.runsWindow ?? null;
  const f = view.query?.filter ?? {};
  if (!w) return null;
  const floor = windowFloor(w);
  const { by, spentMicros, unpriced, every } = countsFor(w, f.project);
  const n = (k) => (Number.isSafeInteger(by[k]) && by[k] > 0 ? by[k] : 0);
  const items = OUTCOME_KEYS.map((key) => ({ key, n: n(key), label: OUTCOME_KEY_WORDS[key].word, status: OUTCOME_KEY_WORDS[key].status, href: runsHref({ project: f.project, outcome: key }), floor }));
  // An outcome no key names has no filter to link to: counted, not linked, as every surface draws one, as a failure.
  if (n("other") > 0) items.push({ key: null, n: n("other"), label: "outcome not known", status: "failed", href: null, floor });
  return {
    strip: { items, label: "Runs that ended in the last 24 hours, by outcome" },
    spentMicros: Number.isSafeInteger(spentMicros) ? spentMicros : null,
    spentFloor: floor,
    unpriced: Number.isSafeInteger(unpriced) && unpriced > 0 ? unpriced : 0,
    notes: [...(w.partial === true ? [RUNS_WINDOW_PARTIAL] : []), ...(every ? [RUNS_WINDOW_EVERY_PROJECT] : [])],
  };
}

/**
 * What the table shows of the filter it has, as its head's four links: every run, those awaiting input, the failed ones,
 * and every one that did not complete. Each keeps the rest of the filter and starts at the newest runs.
 */
export function runsShowModel(view) {
  const f = view.query?.filter ?? {};
  const rest = without(f, "outcome", "problems");
  return [
    { label: "All", href: runsHref(rest), on: f.outcome === undefined && f.problems === undefined },
    ...["awaiting-input", "failed"].map((key) => ({ label: `${OUTCOME_KEY_WORDS[key].word[0].toUpperCase()}${OUTCOME_KEY_WORDS[key].word.slice(1)}`, href: runsHref({ ...rest, outcome: key }), on: f.outcome === key && f.problems === undefined })),
    { label: "Only problems", href: runsHref({ ...rest, problems: "1" }), on: f.problems !== undefined },
  ];
}

/** What a part of the day's bar is, by the outcomes it counts: its class (its colour), and its word. */
const DAY_PARTS = Object.freeze([
  Object.freeze({ cls: "ok", keys: Object.freeze(["completed"]) }),
  Object.freeze({ cls: "you", keys: Object.freeze(["awaiting-input"]) }),
  Object.freeze({ cls: "you", keys: Object.freeze(["awaiting-approval"]) }),
  Object.freeze({ cls: "bad", keys: Object.freeze(["failed"]) }),
  Object.freeze({ cls: "no", keys: Object.freeze(["refused"]) }),
  Object.freeze({ cls: "no", keys: Object.freeze(["cancelled"]) }),
  Object.freeze({ cls: "bad", keys: Object.freeze([null]) }),
]);
/** How wide a part is, in the bar's 24 steps: its share, and never less than its words need. */
const partWidth = (n, all) => Math.max(3, Math.min(24, Math.round((24 * n) / all)));

/** `p-wrsn-day`: the last 24 hours as one bar (`runsSummaryModel`, drawn), `RUNS_WINDOW_UNREAD` alone, or what Zero touch's link here lists. */
export function runsDay(view) {
  if (view.query?.filter?.touched === "1") return wfCard({ title: `Runs that needed a person, last ${view.query.filter.days} days`, end: html`<a class="link" href="${hrefOf("zero-touch")}">Zero touch</a>`, body: html`<p class="pg-say">${view.data?.runsPage?.touchTotal ?? "Not known how many"}</p>${view.data?.runsPage?.touchCoverage?.partial ? note("Not every run of these days was read, and one that was not is not counted as untouched.") : null}` });
  const title = "The last 24 hours";
  const m = runsSummaryModel(view);
  if (m === null) return wfCard({ title, body: note(RUNS_WINDOW_UNREAD) });
  const all = m.strip.items.reduce((sum, it) => sum + it.n, 0);
  const least = m.spentFloor ? "at least " : "";
  const you = operatorOf(view);
  const words = { "awaiting-input": you ? "ask you" : "ask a person", "awaiting-approval": you ? "wait for your approval" : "wait for an approval" };
  const parts = DAY_PARTS.map(({ cls, keys }) => ({ cls, it: m.strip.items.find((x) => keys.includes(x.key)) })).filter(({ it }) => it !== undefined && it.n > 0);
  const inner = ({ cls, it }) => html`<svg height="16" width="100%" aria-hidden="true"><rect width="100%" height="16" rx="5"/></svg><b>${count(it.n)}</b><span>${words[it.key] ?? it.label}</span>`;
  const part = (x) => { const at = `bc--${x.cls} bc--w${partWidth(x.it.n, all)}`; return x.it.href === null ? html`<div class="${at}">${inner(x)}</div>` : html`<a href="${x.it.href}" class="${at}">${inner(x)}</a>`; };
  return wfCard({
    title, end: m.spentMicros === null ? null : html`<span class="rn-p">${least}<b>${moneyHtml(m.spentMicros)}</b> paid</span>`,
    body: html`${all === 0 ? note(m.spentFloor ? "No run that was read ended in them. Whether others did is not known." : "No run ended in them.") : html`<div class="bc" role="group" aria-label="What became of ${least}${plural(all, "run")}">${parts.map(part)}</div>`}${m.unpriced > 0 ? note(`What ${plural(m.unpriced, "run")} cost was not settled, so ${m.unpriced === 1 ? "it is" : "they are"} in none of what was paid.`) : null}${m.notes.map((x) => note(x))}`,
  });
}

// ---- the runs ----------------------------------------------------------------------------------------------------------

/** A run's id: a link to its page, or the id as text when `/run?id=` would refuse it. */
function runCell(jobId) {
  if (typeof jobId !== "string" || jobId === "") return "-";
  if (!RUN_ID_RE.test(jobId)) return html`<span class="code">${jobId}</span>`;
  return html`<a class="link code" href="${`/run?${new URLSearchParams({ id: jobId })}`}">${jobId}</a>`;
}

/**
 * A run's target, linked out to its forge when `forgeLinkOf` builds a link from the deployment's own env, after its
 * project's tag, and under them how it ended and why (`outcomeParts`: words, since a row has one status mark). The kit
 * draws only a link in its own canonical form (`outLink`), which every link `forgeLinkOf` builds is; should one not be,
 * the target is drawn as text rather than the whole page refused for one record.
 */
function taskCell(r, view) {
  const target = typeof r?.target === "string" && r.target !== "" ? r.target : null;
  let shown = ownTaskLink(target) ?? target ?? "-";
  const url = target === null ? null : forgeLinkOf(r, view.env ?? {});
  if (typeof url === "string") {
    try {
      shown = ui.outLink({ href: url, label: target });
    } catch {
      shown = target;
    }
  }
  const project = typeof r?.project === "string" && PROJECT_ID_RE.test(r.project) ? html`${projectTag(r.project, view)} ` : null;
  const { word, why } = outcomeParts(r);
  return html`<span class="wt__t">${project}<b>${shown}</b><small>${word}${why === null ? null : html`: ${why}`}</small></span>`;
}

/** A value over a smaller line under it, each left out where there is none; "-" where there is no value. */
const over = (value, under) => html`<span class="wt__r">${given(value) ? value : "-"}${given(under) ? html`<small>${under}</small>` : null}</span>`;
const given = (v) => v !== null && v !== undefined && v !== "";

/**
 * What started a run: the automation, by the name today's triggers file gives that very trigger, else the flow the run
 * ran; under it the flow where the name stands over it, and the model that worked.
 */
function byCell(r, view, subscriptions) {
  const name = triggerName(triggerFilterValueOf(r ?? {}), view);
  const flow = given(r?.flow) ? r.flow : null;
  const model = runModelWhereText(r, subscriptions, runLoginText(r, view)) ?? (given(r?.model) ? r.model : null);
  const other = otherAgentOf(r);
  return over(name ?? flow, [name !== null && flow !== name ? flow : null, other === null ? model : given(model) ? `${model} with ${other}` : `with ${other}`].filter(given).join(" · "));
}

/** What a run paid, or the plan it ran on, over its tokens and its job cap. A run that never started has no tokens to miss. */
function paidCell(r, subscriptions) {
  const tokens = Number.isFinite(r?.tokens?.total) ? `${count(r.tokens.total)} tokens` : outcomeKey(r?.outcome, r?.reason) === "refused" ? null : "tokens not recorded";
  const cap = capMicrosOf(r);
  return over(costText(runCost(r, subscriptions)), html`${tokens}${tokens === null ? null : ", "}${cap === null ? "no cap recorded" : html`cap ${moneyHtml(cap)}`}`);
}

/** How long a run took, "-" where the record does not hold both ends. */
function tookText(r) {
  const [from, to] = [msOf(r?.startedAt), msOf(r?.endedAt)];
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? ageText(to - from) : "-";
}

/** A run's instant in millis, as the history orders it: `endedAt`, else `startedAt`. */
const atOf = (r) => msOf(r?.endedAt ?? r?.startedAt);

/** The UTC day a run ended, as its group row says it ("2026-10-08 UTC"), or the undated group's words. */
function dayLabel(ms) {
  if (!Number.isFinite(ms) || ms < 0 || ms > DEFER_TIME_MAX_MS) return RUNS_DAY_UNKNOWN;
  return `${new Date(ms).toISOString().slice(0, 10)} UTC`;
}

/**
 * When a run ended, as its Ended cell says it (the WorkRunsCalm card's "14m ago"): the console's one rule for a time (`when.mjs`),
 * an age for the last 7 days and the date and time before them, so a row reads the same under its day's row and without it.
 */
export const endedHtml = (ms, now) => timeHtml(ms, now);

/**
 * The runs table's columns, each `[label, class, sr]`: the class places its cells on a phone, where a run is a stacked
 * row (bundle.css `.wt--runs`), and `sr` a head that is read and not drawn.
 */
export const RUNS_TABLE_HEADS = Object.freeze([
  Object.freeze(["Status", "", true]),
  Object.freeze(["Run", "wr-id"]),
  Object.freeze(["Task", "wr-task"]),
  Object.freeze(["Started by", "wr-by"]),
  Object.freeze(["Host", "wr-host"]),
  Object.freeze(["Took", "wr-took"]),
  Object.freeze(["Paid, or the plan", "num wr-paid"]),
  Object.freeze(["When", "wr-when"]),
]);

/** One run as a row of cells, in `RUNS_TABLE_HEADS`' order. */
function runCells(r, view, subscriptions, marks) {
  return [
    slotOf(view, runMark(r, marks)),
    runCell(r?.jobId),
    taskCell(r, view),
    byCell(r, view, subscriptions),
    over(r?.host, runVenueOf(r)),
    tookText(r),
    paidCell(r, subscriptions),
    endedHtml(atOf(r), view.now),
  ];
}

/**
 * The runs: newest first, 50 a page, a group row per UTC day (`rows`: `{ group }` or `{ cells }`, null with no run to
 * show), the foot's sentences (`foot`: what the page shows and where it was read from, or why only part of it, or why
 * nothing; "No run matches." only where this host's files answered and the mirror answered or is off, issue #962), and
 * Newest and Older (`pager`). Pure.
 */
export function runsTableModel(view) {
  const page = view.data?.runsPage ?? null;
  const filter = view.query?.filter ?? {};
  const before = view.query?.before;
  const pageHref = (extra = {}) => `${listHref(view, filter, extra)}${tableOf(view)}`;
  const newer = before !== null && before !== undefined ? pageHref() : null;
  if (!page || typeof page.refusal === "string") return { rows: null, foot: [page ? page.refusal : RUNS_UNREADABLE], said: [page ? page.refusal : RUNS_UNREADABLE], pager: { newer, older: null, newerLabel: "Newest" } };
  const subs = Array.isArray(view.data?.subscriptions) ? view.data.subscriptions : [];
  const runs = Array.isArray(page.runs) ? page.runs : [];
  const foot = [];
  // An empty page is "No run matches." only where every side answered: with the mirror or this host's files unread,
  // the sentence for the unread side says what is known instead.
  const mirrorUnread = mirrorWordUnread(page.mirror);
  const mirrorCut = mirrorStateOf(page.mirror) === "cut";
  if (runs.length === 0) {
    if (!mirrorUnread && !mirrorCut && !page.unreachable) foot.push(RUNS_EMPTY);
  } else {
    const source = runsSourceText(page);
    foot.push(`${count(runs.length)} ${runs.length === 1 ? "run" : "runs"}${source === null ? "" : `, ${source}`}.`);
  }
  if (page.unreachable) {
    // This host's files unread (issue #1073): the reader asked the mirror in their place, and the foot says what that
    // gave and what is missing. A reader that could not ask it answers it "off" with no row: nothing is said of it.
    foot.push(RUNS_HOST_UNREADABLE);
    if (mirrorStateOf(page.mirror) === "off") foot.push(RUNS_NONE_WITHOUT_HOST);
    else if (mirrorUnread) foot.push(RUNS_HOST_MIRROR_UNREAD);
    else {
      foot.push(runs.length === 0 ? RUNS_HOST_MISSING_EMPTY : RUNS_HOST_MISSING);
      if (mirrorCut) foot.push(runs.length === 0 ? RUNS_MIRROR_CUT_EMPTY : RUNS_MIRROR_CUT);
    }
  } else if (mirrorStateOf(page.mirror) === "off") foot.push(RUNS_MIRROR_OFF);
  else if (mirrorUnread) foot.push(runs.length === 0 ? RUNS_MIRROR_DEGRADED_EMPTY : RUNS_MIRROR_DEGRADED);
  else if (mirrorCut) foot.push(runs.length === 0 ? RUNS_MIRROR_CUT_EMPTY : RUNS_MIRROR_CUT);
  if (page.truncated) foot.push(runsTruncatedText(page.examined));
  if (triggerRowOnly(filter.trigger)) foot.push(RUNS_TRIGGER_ROW_ONLY);
  // A group row before each UTC day's first run: the history is newest first, so a day's runs stand together.
  const rows = [];
  const marks = pageMarks(view);
  let day = null;
  for (const r of runs) {
    const label = dayLabel(atOf(r));
    if (label !== day) rows.push({ group: label });
    day = label;
    rows.push({ cells: runCells(r, view, subs, marks) });
  }
  // The list of lines says what is missing of it, and leaves how many the table holds to the table.
  const said = runs.length === 0 ? foot : foot.slice(1);
  const next = Number.isSafeInteger(page.next) && page.next >= 0 ? page.next : null;
  return {
    rows: runs.length === 0 ? null : rows,
    foot,
    said,
    pager: { newer, older: next === null ? null : pageHref({ before: next }), newerLabel: "Newest" },
  };
}

/** The runs and their foot (`runsTableModel`, drawn). */
function runsBody(view) {
  const m = runsTableModel(view);
  const row = (r) => (r.group !== undefined ? html`<tr class="wt__g"><th scope="rowgroup" colspan="${String(RUNS_TABLE_HEADS.length)}">${r.group}</th></tr>` : html`<tr>${r.cells.map((c, i) => (RUNS_TABLE_HEADS[i][1] === "" ? html`<td>${c}</td>` : html`<td class="${RUNS_TABLE_HEADS[i][1]}">${c}</td>`))}</tr>`);
  const head = ([label, cls, sr]) => html`<th scope="col"${cls.startsWith("num") ? html` class="num"` : null}>${sr ? html`<span class="sr">${label}</span>` : label}</th>`;
  const table = m.rows === null ? null : html`<div class="wt-wrap"><table class="wt wt--slot wt--groups wt--runs" aria-label="Runs"><thead><tr>${RUNS_TABLE_HEADS.map(head)}</tr></thead><tbody>${m.rows.map(row)}</tbody></table></div>`;
  return html`${table}<div class="wr-foot"><p class="wf-sys__l">${m.foot.join(" ")}</p>${ui.pager(m.pager)}</div>`;
}

/** `p-wrsn-all`: every run the filter finds, as a table. */
export function runsAll(view) {
  return wfCard({ title: "Every run, as a table", sub: "newest first", end: ui.seg(runsShowModel(view).map((x) => ({ ...x, href: `${x.href}${ALL}` })), { label: "Show" }), body: runsBody(view) });
}

/** The most lines of `p-wrsn-list`: the rest are in the table. */
export const RUNS_FIRST = 10;
/** The most runs at work the list names before it says how many more there are, and the most faults over them. */
export const RUNS_NOW_FIRST = 6;
const FAULTS_FIRST = 3;
/** The most projects its row of filters names; the others are in the filter's own part. */
const PROJECTS_FIRST = 4;

/** What became of a run as its line's mark: what it asks of a person, as Needs you counts it, else how it ended. */
function lineMark(view, r, marks) {
  const asks = runMark(r, marks);
  if (asks !== null && asks !== "ready") return slotOf(view, asks);
  const { word, note: short } = outcomeParts(r, { link: false });
  const key = outcomeKey(r?.outcome, r?.reason);
  const [icon, tone, cls] = key === "completed" && !short ? ["done", "ok", " gl-m--reached"] : key === "cancelled" ? ["cancel", "idle", " gl-m--no"] : key === "awaiting-input" || key === "awaiting-approval" ? ["comment", "parked", " gl-m--you"] : key === "completed" ? ["attention", "attention", ""] : ["cancel", key === "refused" ? "refused" : "failed", " gl-m--late"];
  return html`<i class="gl-m${cls} tone-${tone}" role="img" aria-label="${word}" title="${word}">${ui.icon(icon, { size: "sm" })}</i>`;
}

/** A run that ended, as its line says it: how it ended and why, or for one that went well what started it and where. A viewer reads no reason. */
function lineWhy(view, r) {
  const { word, quiet, note: short, why } = outcomeParts(r, { link: false });
  const first = word.charAt(0).toLowerCase() + word.slice(1);
  if (!quiet || short) return why === null || !operatorOf(view) ? first : html`${first}: ${why}`;
  const name = triggerName(triggerFilterValueOf(r ?? {}), view) ?? (given(r?.flow) ? r.flow : null);
  const by = [name, given(r?.host) ? `on ${r.host}` : null].filter(given).join(", ");
  return r?.noChange === true ? `completed, no change was needed${by === "" ? "" : `. ${by}`}` : by === "" ? first : by;
}
/** What it took and what it cost, or the plan it ran on. A run that was refused before it started spent nothing. */
function lineCost(r, subscriptions) {
  if (refusedBeforeStart(r ?? null) && !given(r?.tokens) && !(r?.dollars?.settledMicros > 0)) return "nothing spent";
  const took = tookText(r);
  return html`${took === "-" ? null : `${took}, `}${costText(runCost(r, subscriptions))}`;
}
const lineTag = (project, view) => (typeof project === "string" && PROJECT_ID_RE.test(project) ? projectTag(project, view) : null);
const lineOf = ({ href, mark, project = null, title, small, cost, when }, view) => { const inner = html`${mark}<span class="rn-t">${lineTag(project, view)}<b>${title}</b>${given(small) ? html`<small>${small}</small>` : null}</span><span class="rn-c">${cost}</span><span class="rn-a">${when}</span>`; return href === null ? html`<li><div>${inner}</div></li>` : html`<li><a href="${href}">${inner}</a></li>`; };
const runHrefOf = (id) => (RUN_ID_RE.test(String(id)) ? hrefOf("run", { id }) : null);

/** The tasks whose titles the list draws, for the one read of them (`pages.mjs`): what is at work, and the first of what ended. */
export const runsItems = (data) => [...new Set([...(Array.isArray(data?.snapshot?.active) ? data.snapshot.active : []), ...(Array.isArray(data?.runsPage?.runs) ? data.runsPage.runs.slice(0, RUNS_FIRST + RUNS_FIRST) : [])].map(itemOf).filter((item) => typeof item === "string"))];

/**
 * What stands over the runs that ended, on the newest page of a list no filter but the project narrows: the runs at work, each with its step
 * and how long, one that waits for an answer said so, and a line for each fault that stopped several runs, which stands for all of them (`gone`,
 * their ids). None where the snapshot was not read, which `unread` says.
 */
function runsNow(view) {
  const f = view.query?.filter ?? {};
  const before = view.query?.before;
  if (Object.keys(f).some((k) => k !== "project" && f[k] !== undefined) || (before !== null && before !== undefined)) return { lines: [], gone: new Set(), unread: false };
  const s = view.data?.snapshot ?? null;
  if (s === null) return { lines: [], gone: new Set(), unread: true };
  const mine = (row) => f.project === undefined || row?.project === f.project;
  const { running, paused } = atWork(s, view);
  const since = (at) => (Number.isFinite(at) && at > 0 && view.now >= at ? ageText(view.now - at) : "");
  const on = (host) => (given(host) ? `on ${host}` : null);
  const working = slotOf(view, "run");
  const waits = [
    ...paused.filter(({ job }) => mine(job)).map(({ job, waits }) => ({ href: questionHref(view, waits) ?? runHrefOf(job.jobId), mark: slotOf(view, "ask"), project: job.project, title: jobTitle(view, job), small: [`waits for ${answerWords(view)}`, on(job.host ?? waits.pause?.host)].filter(given).join(", "), cost: "", when: since(waits.pause?.since) })),
  ];
  const works = [
    ...running.filter(mine).map((job) => ({ href: runHrefOf(job.jobId), mark: working, project: job.project, title: jobTitle(view, job), small: [job.progress && !job.progress.ended && !job.progress.absent ? progressText(job.progress, view.now) : null, on(job.host)].filter((x) => given(x) && x !== "-").join(", "), cost: "at work", when: since(job.startedAt) })),
  ];
  // Those that wait stand first, and leave room for a few at work, so neither hides the other.
  const waiting = Math.min(waits.length, RUNS_NOW_FIRST - Math.min(works.length, RUNS_NOW_FIRST / 2));
  const lines = [...waits.slice(0, waiting), ...works.slice(0, RUNS_NOW_FIRST - waiting)];
  const over = { works: Math.max(0, works.length - (RUNS_NOW_FIRST - waiting)), waits: waits.length - waiting };
  const gone = new Set();
  // A fault past the first few has no line here, so the runs it stopped keep theirs.
  const faults = f.project === undefined ? openFaultsOf(s) : [];
  for (const fault of faults.slice(0, FAULTS_FIRST)) {
    for (const one of fault.runs) if (typeof one?.run === "string") gone.add(one.run);
    const item = faultNeedItem(view, fault);
    lines.push({ href: item.rowHref, mark: slotOf(view, "fix"), title: item.title, small: item.lead, cost: plural(fault.runs.length, "run"), when: since(fault.since) });
  }
  return { lines, gone, over, faultsOver: Math.max(0, faults.length - FAULTS_FIRST), unread: false };
}

/** The runs that go on and have no line, each kind by its own count, with the way to them on Jobs, which knows no project; nothing where each has one. */
function moreNow(over, f) {
  if (!over || over.works + over.waits === 0) return null;
  const words = [over.works > 0 ? `${count(over.works)} more at work` : null, over.waits > 0 ? `${count(over.waits)} more ${over.waits === 1 ? "waits" : "wait"} for an answer` : null].filter(Boolean).join(", ");
  return html`<a class="cl-more" href="${hrefOf("jobs")}#p-wjc-active">${words}${f.project === undefined ? null : ", beside those of every project"}</a>`;
}

/** `p-wrsn-list`, and `p-wprn-list` on a project's Runs tab: a line a run, with the filters most used over them. */
export function runsList(view) {
  const m = runsTableModel(view);
  const f = view.query?.filter ?? {};
  const now = runsNow(view), own = ownOf(view);
  const marks = pageMarks(view);
  const subs = Array.isArray(view.data?.subscriptions) ? view.data.subscriptions : [];
  const runs = (Array.isArray(view.data?.runsPage?.runs) ? view.data.runsPage.runs : []).filter((r) => !now.gone.has(r?.jobId));
  const first = runs.slice(0, RUNS_FIRST);
  const lines = [...now.lines, ...first.map((r) => ({ href: runHrefOf(r?.jobId), mark: lineMark(view, r, marks), project: r?.project, title: jobTitle(view, r), small: lineWhy(view, r), cost: lineCost(r, subs), when: endedHtml(atOf(r), view.now) }))];
  const more = runs.length - first.length;
  const older = m.pager.older !== null;
  return wfCard({
    title: "Every run", sub: own === null && view.data?.runsWindow ? RUNS_WINDOW_TEXT : "newest first", end: own === null ? html`<a class="link" href="#p-wrsn-find">More filters</a>` : html`<a class="link" href="${`${runsHref(f)}#p-wrsn-find`}">Filter them in Runs</a>`,
    body: html`${runsPicks(view, f)}${lines.length === 0 ? null : html`<ul class="rn">${lines.map((x) => lineOf(own === null ? x : { ...x, project: null }, view))}</ul>`}${moreNow(now.over, f)}${now.faultsOver > 0 ? html`<a class="cl-more" href="${hrefOf("parked")}">${plural(now.faultsOver, "more fault")}</a>` : null}${more > 0 || older ? html`<a class="cl-more" href="${tableOf(view)}">${more > 0 ? `${count(more)} more${older ? ", and older ones" : ""}` : "Older ones"}</a>` : null}${now.unread ? note("What runs now could not be read.") : null}${m.said.map((x) => note(x))}`,
  });
}

/** The filters most used, over the list: how a run ended and its project. What else narrows it stands under them, each removable. */
function runsPicks(view, f) {
  const w = view.data?.runsWindow ?? null;
  const floor = windowFloor(w);
  const at = w === null ? {} : countsFor(w, f.project).by;
  const rest = without(f, "outcome", "problems");
  const n = (key) => (w === null ? "" : ` ${floor ? "≥" : ""}${count(key === null ? windowTotal({ byOutcome: at }) : Number.isSafeInteger(at[key]) ? at[key] : 0)}`);
  const chip = (words, href, on) => html`<a class="chip${on ? " chip--on" : ""}" href="${href}"${on ? html` aria-current="page"` : null}>${words}</a>`;
  const kinds = [["awaiting-input", operatorOf(view) ? "Ask you" : "Ask a person"], ["failed", "Failed"], ["refused", "Refused"]];
  const model = runsFiltersModel(view);
  const [every, ...projects] = model.projects;
  const named = [...projects.slice(0, PROJECTS_FIRST), ...projects.slice(PROJECTS_FIRST).filter((p) => p.on)];
  const seg = projects.length === 0 || ownOf(view) !== null ? null : html`<div class="seg" role="group" aria-label="Project">${[{ ...every, label: "All projects" }, ...named].map((p) => html`<a href="${p.href}"${p.on ? html` aria-current="page"` : null}>${p.name ?? p.label}</a>`)}</div>`;
  const applied = model.applied.filter((c) => !(c.field === "project" || (c.field === "outcome" && kinds.some(([key]) => key === f.outcome)))).map((c) => (ownOf(view) === null ? c : { ...c, href: listHref(view, without(f, c.field)) }));
  return html`<div class="flt rn-f"><div class="gl-pick" role="group" aria-label="How they ended">${chip(`All${n(null)}`, listHref(view, rest), f.outcome === undefined && f.problems === undefined)}${kinds.map(([key, words]) => chip(`${words}${n(key)}`, listHref(view, { ...rest, outcome: key }), f.outcome === key))}</div>${seg}</div>${applied.length === 0 ? null : html`<div class="wf-chips wr-on" role="group" aria-label="Applied filters">${applied.map((c) => ui.fchip(c))}${ui.btn({ kind: ["sm", "ghost"], label: "Clear filters", href: listHref(view, {}) })}</div>`}`;
}

/** `p-wrsn-rest`: the ways on, each with its value now where this page's own reads have it. */
export function runsRest(view) {
  const { merged, asks } = runsWaysSaid(view);
  return wfCard({
    title: ui.REST_TITLE, body: ui.ways([
      { icon: "pr", title: "Outcomes", small: merged, href: "#p-wrsn-out" },
      { icon: "comment", title: "What runs keep asking", small: asks, href: "#p-wrsn-asks" },
      { icon: "clock", title: "Timeline", small: "who ran when", href: hrefOf("timeline") },
      { icon: "layers", title: "Kept pages", small: "what runs left to read", href: hrefOf("kept-pages") },
      ...(operatorOf(view) ? [{ icon: "terminal", title: "Kept sandboxes", small: "a run's box, to look into", href: hrefOf("sandboxes") }] : []),
      ...((setProjectsOf(view.data?.snapshot) ?? []).length === 0 ? [] : [{ icon: "chain", title: "Goals over several repositories", small: "one card each, on Tasks", href: hrefOf("tasks") }]),
    ]),
  });
}

/** `p-runs`: the same table on a project's Runs tab (issue #1259), behind its list. */
export function runsTable(view) {
  return wfCard({ title: "Every run, as a table", sub: "newest first", body: runsBody(view) });
}

/** What the runs of the last 7 days delivered and what they kept asking, each as one line says it, "not known" where it was not read. */
export function runsWaysSaid(view) {
  const o = view.data?.delivered;
  const merged = o?.state === "ready" ? `${countText(o.totals.merged, o.short)} merged in 7 days` : o?.state === "unavailable" ? "not known" : o === undefined || o === null ? null : "not followed yet";
  const m = operatorOf(view) ? runsAsksModel(view) : null;
  const least = m?.part ? "at least " : "";
  const asks = m === null ? "for operators" : m.state === "groups" ? `${least}${plural(m.groups.length + m.more, "question")}, asked ${plural(m.times, "time")}` : { none: "nothing in 7 days", part: "not every run was read", unread: "not known" }[m.state] ?? "not grouped yet";
  return { merged, asks };
}

// ---- beside the list ------------------------------------------------------------------------------------------------

export const RUNS_ASIDE_WORDS = Object.freeze({
  delivered: "Delivered, last 7 days",
  // Read once, when the page is drawn, and never by the stream: so "on this load", and no word of the pill's.
  deliveredUnread: "What the runs delivered could not be read on this load. No number is drawn, nor a zero. Reload to try again.",
  asks: "Questions runs keep asking",
  viewer: "The questions runs keep asking are for operators. Rates, causes, streaks and fixes are under",
  // Where a group's drafted fix stands (issue #1314), in the words Zero touch says it at length in.
  draft: Object.freeze({ pending: "pi's draft waits for a machine", running: "pi is drafting a fix", drafted: "pi drafted a fix: read it on Zero touch", unusable: "pi's draft is not usable any more" }),
  note: "Groups show a name, counts and run links, never the question text: read that on a run's page. Each question of a set counts on its own.",
  none: "No group of questions was asked by a run of the last 7 days.",
  noneYet: "No question is in a group yet. Zero touch groups them, and you name each group.",
  off: "Questions are not grouped on this deployment. Zero touch says what turns that on.",
  unread: "The question groups could not be read on this load, so which questions repeat is not known.",
  waiting: "Zero touch is waiting for actions that ran to be settled, so its counts are not shown yet.",
  notStarted: "Touch tracking has not started, so no question is counted yet. A worker turns it on when it starts.",
  part: "Not every run and question of the last 7 days is counted, so each count is at least the number shown.",
  partNone: "Not every run and question of the last 7 days is counted. No group was asked by the runs that are.",
});

/**
 * `p-wrsn-out`: what the runs of the last 7 days delivered (issue #1308), off the reader Outcomes draws, for the project the list
 * is filtered by; no other filter changes it, which it says where one stands.
 */
export function runsDelivered(view) {
  const f = view.query?.filter ?? {};
  const project = typeof f.project === "string" ? f.project : null;
  const wide = Object.keys(f).some((k) => k !== "project" && f[k] !== undefined);
  const about = (n, one) => `Of the ${n} pull request${one === 1 ? "" : "s"} that runs of these days worked on${wide ? ", whatever else the list is filtered by" : ""}.`;
  const end = html`<a class="link" href="${hrefOf("outcomes", project === null ? {} : { project })}">Outcomes</a>`;
  return wfCard({ title: RUNS_ASIDE_WORDS.delivered, sub: project === null ? null : projectTag(project, view), end, body: outcomeCardBody(view.data?.delivered, ["merged", "pass", "paid", "reverted"], { about, unread: ["fix", "Could not be read", RUNS_ASIDE_WORDS.deliveredUnread] }) });
}

/** How many groups the panel shows; Zero touch lists them all. */
export const RUNS_ASKS_MAX = 3;

/**
 * The groups runs of the last 7 days asked a question of (`zeroTouchView`'s, an operator's), the most questions first:
 * `{ state, groups, more, part }`. Pure.
 */
export function runsAsksModel(view) {
  const z = view.data?.zeroTouch ?? null;
  if (z === null || z.state === "unavailable" || ["unavailable", "configuration-unavailable"].includes(z.grouping?.state)) return { state: "unread", groups: [], more: 0, part: false };
  // A read that worked, whose counts Zero touch holds back until actions that ran are settled (issue #1076).
  if (z.state === "waiting") return { state: "waiting", groups: [], more: 0, part: false };
  if (z.state !== "ready") return { state: "not-started", groups: [], more: 0, part: false };
  const asked = z.groups.filter((g) => g.asked !== null && g.asked.runs > 0).sort((a, b) => b.asked.questions - a.asked.questions || b.asked.runs - a.asked.runs || a.id.localeCompare(b.id));
  const part = z.coverage.partial || z.grouping.partial;
  return { state: asked.length > 0 ? "groups" : part ? "part" : z.groups.length > 0 ? "none" : z.grouping?.enabled === true ? "none-yet" : "off", times: asked.reduce((n, g) => n + g.asked.questions, 0), groups: asked.slice(0, RUNS_ASKS_MAX), more: Math.max(0, asked.length - RUNS_ASKS_MAX), part };
}

/** The one line a group's draft has beside the list and on Home, or null: one that is over says so on Zero touch alone. */
const draftLine = (d) => (d === null || d === undefined ? null : d.state === "drafted" && d.unusable !== null ? RUNS_ASIDE_WORDS.draft.unusable : RUNS_ASIDE_WORDS.draft[d.state] ?? null);

/**
 * The one group Home suggests answering (issue #1314), `{ group, ready }`: asked by two runs or more in the last 7 days, with no fix in
 * yet, first one whose draft can be read, then the most asked one pi can draft for now. Null where there is none, or where the groups
 * were not read, which is no word that nothing repeats. Pure.
 */
export function asksSuggestion(view) {
  const z = view.data?.zeroTouch ?? null;
  if (view.role !== "operator" || z?.state !== "ready") return null;
  const asked = z.groups.filter((g) => g.id !== null && g.status !== "fixed" && g.asked !== null && g.asked.runs > 1).sort((a, b) => b.asked.runs - a.asked.runs || b.asked.questions - a.asked.questions || a.id.localeCompare(b.id));
  const ready = asked.find((g) => g.draft?.state === "drafted" && g.draft.unusable === null);
  const group = ready ?? asked.find((g) => g.draft === null && g.draftNot === null);
  return group === undefined ? null : { group, ready: ready !== undefined };
}

/** `p-wrsn-asks` (`runsAsksModel`, drawn); for anyone but an operator, whose it is and nothing of it. */
export function runsAsks(view) {
  const W = RUNS_ASIDE_WORDS;
  const line = (text) => html`<p class="wf-sys__l">${text}</p>`;
  if (view.role !== "operator") return wfCard({ title: W.asks, sub: "for operators", body: html`<p class="wf-sys__l">${W.viewer} <a class="link" href="${hrefOf("zero-touch")}">Zero touch</a>.</p>` });
  const m = runsAsksModel(view);
  const link = html`<a class="link" href="${`${hrefOf("zero-touch", { days: "7" })}#p-wzc-asks`}">Zero touch</a>`;
  const rows = m.groups.map((g) => html`<li><div class="wzt-q__h"><span><b>${g.name ?? "Similar questions, not named yet"}</b><small>${g.repo ?? g.project ?? "Repository not known"} · ${plural(g.asked.runs, "run")}, ${plural(g.asked.questions, "question")}${g.status === "fixed" ? " · a fix is in" : ""}</small></span></div><p>${g.asked.runIds.map((id, i) => html`${i > 0 ? " " : null}<a class="link code" href="${`/run?id=${encodeURIComponent(id)}`}">${id}</a>`)}${g.asked.runs > g.asked.runIds.length ? ` and ${count(g.asked.runs - g.asked.runIds.length)} more` : null}</p>${draftLine(g.draft) === null ? null : line(`${draftLine(g.draft)}.`)}</li>`);
  const said = { unread: W.unread, waiting: W.waiting, "not-started": W.notStarted, none: W.none, off: W.off, "none-yet": W.noneYet, part: W.partNone }[m.state] ?? null;
  const body = html`${rows.length > 0 ? html`<ol class="wzt-qs">${rows}</ol>` : line(said)}${m.more > 0 ? line(`${plural(m.more, "more group")} on Zero touch.`) : null}${rows.length > 0 && m.part ? line(W.part) : null}${line(W.note)}`;
  return wfCard({ title: W.asks, sub: "operators only, last 7 days", end: link, body });
}
