/**
 * How a project's own view is drawn (issue #1328, `INT-PROJECT-VIEW`, the WorkViewsCalm card): five layouts of one model
 * (`projectViewModel`), as pure functions a page calls. A project's tab, the Overview's Views panel, a proposal's preview and the fleet
 * chat's card are all these functions, so what a person adopts is what they were shown.
 *
 * NOTHING OF A SPEC REACHES THE PAGE BUT BY NAME. A spec picks a layout and fields; the words, the marks, the links and the order are
 * the console's. Its author's own words, its title and its columns' labels, are drawn as escaped text for an operator alone, and
 * anyone else reads the source's names. A name a view filters by is repeated to anyone else only where the project has it (`nameShown`), since
 * a filter is the one other place a spec's author writes words. No button stands in a view, and no link
 * but to a row's own page, the forge and the source's own list.
 *
 * WHAT IS LEFT OUT IS SAID: the rows past the limit with where they are listed, the rows a filter cannot judge, a source read in part or
 * not at all, a chart's rows outside its weeks. Never a zero for what nobody read.
 *
 * A DRAWING CHANGES ONLY WITH WHAT IT DRAWS: a time is a `<time>` the browser words itself (`when.mjs`, which the panel digest leaves
 * out) and the timeline stands on the day, so a live tick that read the same rows sends nothing.
 */
import { PROJECT_VIEW_DEFAULT, PROJECT_VIEW_DEFAULT_ID, PROJECT_VIEW_SOURCES, isProjectViewId } from "@edgehero/pi-dispatch/project-view";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { NOTHING, SOURCE_SAID, groupsOf, nameShown, projectViewModel, spendSum, spentText } from "./project-view-sources.mjs";
import { canAct, count, exactTimeHtml, timeHtml } from "./panels/common.mjs";
import { hrefTo } from "./panels/overview.mjs";
import { fleetGanttSvg, ganttLegend } from "./panels/roadmap-gantt.mjs";
import { residentBlocksHtml, residentFirstBlocks } from "./panels/resident-page.mjs";
import { customPageText, customProposalSaid, customViewHtml, customViewsOff, isCustomView } from "./project-view-custom-draw.mjs";

const DAY_MS = 86_400_000;
const operatorOf = (view) => view?.role === "operator";
const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const note = (text) => html`<p class="wf-sys__l">${text}</p>`;
const capital = (text) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
/** The most columns of a matrix and the most lanes of a board that are not the lanes: past them the rest is said. */
export const VIEW_COLS_MAX = 31;
export const VIEW_LANES_MAX = 12;
/** How many cards one lane of a board draws; the view's own limit holds over all of them. */
export const VIEW_LANE_CARDS = 40;
/** The rows a proposal's preview and an Overview's small view draw. */
export const VIEW_PREVIEW_LIMIT = 5;

export const LAYOUT_WORDS = Object.freeze({ board: "Board", table: "Table", timeline: "Timeline", matrix: "Matrix", counts: "Counts", custom: "A page of its own" });
/** A view's shape in a sentence, in lower case: "table of tasks", "a page of its own with the numbers of tasks". */
export const shapeText = (spec) => { const source = PROJECT_VIEW_SOURCES[spec.source].label.toLowerCase(); return spec.source === "resident" ? source : isCustomView(spec) ? `a page of its own with the numbers of ${source}` : `${LAYOUT_WORDS[spec.layout].toLowerCase()} of ${source}`; };
const NOUNS = Object.freeze({ work: ["task", "tasks"], runs: ["run", "runs"], roadmap: ["item", "items"], spend: ["group", "groups"], outcomes: ["run", "runs"], resident: ["block", "blocks"] });
const nounOf = (source, n) => `${count(n)} ${NOUNS[source][n === 1 ? 0 : 1]}`;
/** A grouping field in the source's own word; the ones that are no column say themselves. */
export const fieldWords = (source, field) => PROJECT_VIEW_SOURCES[source].columns[field] ?? { day: "Day", repository: "Repository", trigger: "Automation", flow: "Skill", model: "Model", repo: "Repository", kind: "Forge", reason: "Reason", problems: "Only problems", resident: "Automation" }[field] ?? field;

/** The words of a value, its markup where it has one, and the same muted where nobody knows. */
const valueHtml = (v) => (v.key === null && v.html === undefined ? html`<span class="muted">${v.words}</span>` : v.html ?? (v.out ? ui.outLink({ href: v.out, label: v.words }) : v.code ? html`<span class="code">${v.words}</span>` : v.cell ?? v.words));
/** A row's reference, which opens its own page. */
const linkHtml = (row, v) => { const href = row.href(); return href === null ? valueHtml(v) : html`<a class="${v.code ? "link code" : "link"}" href="${href}"${v.title ? html` title="${v.title}"` : null}>${v.words}</a>`; };
const REF_FIELD = Object.freeze({ work: "item", runs: "run", roadmap: "item", spend: "group", outcomes: "run" });

// ---- the five layouts -------------------------------------------------------------------------------------------------------

/** What a row's card on a board says under its reference: the two or three facts its own page's card has. */
const CARD_FACTS = Object.freeze({ work: ["checks", "review", "spent", "since"], runs: ["outcome", "flow", "spent", "ended"], roadmap: ["state", "blocked", "start"], outcomes: ["pull", "delivery", "firstPass", "after"] });

function rowCard(row, m, view) {
  const title = ["runs", "outcomes"].includes(m.source) ? null : row.of("title");
  const ref = row.of(REF_FIELD[m.source]);
  const href = row.href();
  const facts = CARD_FACTS[m.source].filter((f) => f !== m.spec.groupBy).map((f) => row.of(f)).filter((v) => v.key !== "none" && v.key !== NOTHING && !(v.key === null && v.html === undefined));
  return html`<article class="tk"><div class="tk__top">${row.mark()}${href === null ? html`<span class="tk__ref">${ref.words}</span>` : html`<a class="tk__ref" href="${href}" title="${ref.title ?? ref.words}">${ref.words}</a>`}</div>${["runs", "outcomes"].includes(m.source) ? html`<b class="tk__t">${row.of("item").words}</b>` : title !== null && title.key !== null && operatorOf(view) ? html`<b class="tk__t">${title.words}</b>` : null}<div class="tk__meta">${facts.map((v) => html`<span>${valueHtml(v)}</span>`)}</div></article>`;
}

/**
 * What a view drawn short keeps, whatever is in it: of a board the cards of one lane, of all of them, and the lanes of a field that is not the lane itself,
 * whose every value a board shows; of a matrix its columns, fewer where
 * they are days, whose names are longer.
 */
export const VIEW_CUT = Object.freeze({ lane: 2, cards: 5, lanes: 4, cols: 6, days: 5 });

/** The `n` groups of `field` a matrix or counts keep, at the view's limit or drawn short: the first, and of days the newest, which stand last there. */
const kept = (groups, field, n) => (field === "day" && groups.length > n ? groups.slice(-n) : groups.slice(0, n));

/**
 * What of a board stands on a page: its lanes, and the cards of each. `cut` is null for all of it, or `VIEW_CUT`. The cards are dealt a lane at a time,
 * and each lane has its first one, whatever that comes to.
 */
export function boardCut(m, cut = null) {
  const drawn = new Set(m.shown.map((r) => r.key));
  const groups = m.groups.slice(0, cut === null || m.spec.groupBy === "lane" ? VIEW_LANES_MAX : cut.lanes);
  const own = groups.map((g) => g.rows.filter((r) => drawn.has(r.key)).slice(0, VIEW_LANE_CARDS));
  if (cut === null) return { groups, cards: own, left: false };
  const most = own.map(() => 0);
  let free = Math.max(cut.cards, own.filter((rows) => rows.length > 0).length);
  for (let turn = 0; turn < cut.lane; turn++) for (let i = 0; i < own.length && free > 0; i++) if (own[i].length > most[i]) { most[i] += 1; free -= 1; }
  return { groups, cards: own.map((rows, i) => rows.slice(0, most[i])), left: groups.length < Math.min(m.groups.length, VIEW_LANES_MAX) || own.some((rows, i) => rows.length > most[i]) };
}

/** The lanes of a view that groups by lane as the board's, and any other field's values the most rows first. */
function board(m, view, id, { groups, cards }) {
  const floor = m.state === "partial" ? "at least " : "";
  const lanes = groups.map((g, i) => {
    const own = cards[i];
    const left = g.rows.length - own.length;
    return html`<section class="ln" id="${`${id}-ln-${i + 1}`}" aria-label="${`${g.of.words}, ${floor}${count(g.rows.length)}`}"><div class="ln__h tone-${g.of.tone ?? "idle"}">${g.of.icon ? ui.icon(g.of.icon, { size: "sm" }) : null}<h3>${g.of.words}</h3><span class="ln__n">${count(g.rows.length)}</span></div><div class="ln__cards">${own.map((r) => rowCard(r, m, view))}</div>${left > 0 ? html`<p class="ln__hint">And ${count(left)} more</p>` : null}</section>`;
  });
  const past = m.groups.length - groups.length;
  return html`<div class="vw-lanes" role="region" aria-label="${`${NOUNS[m.source][1]} by ${fieldWords(m.source, m.spec.groupBy).toLowerCase()}`}" tabindex="0">${lanes}</div>${past > 0 ? note(`And ${plural(past, "more value")} of ${fieldWords(m.source, m.spec.groupBy)} with ${nounOf(m.source, m.groups.slice(groups.length).reduce((n, g) => n + g.rows.length, 0))}.`) : null}`;
}

/** A view's columns for its reader: an operator's own labels, the source's words for anyone else, and no column of titles for them. */
export function viewColumns(m, view) {
  const words = PROJECT_VIEW_SOURCES[m.source].columns;
  const columns = m.spec.columns.map((c) => (typeof c === "string" ? { field: c, label: null } : c)).map((c) => ({ field: c.field, label: operatorOf(view) && typeof c.label === "string" ? c.label : m.source === "spend" && c.field === "group" ? fieldWords("spend", m.spec.groupBy) : words[c.field] }));
  const kept = operatorOf(view) ? columns : columns.filter((c) => c.field !== "title");
  // A view of titles alone would be a table of nothing for a viewer: its rows keep their references.
  return kept.length > 0 ? kept : [{ field: REF_FIELD[m.source], label: words[REF_FIELD[m.source]] }];
}

/** The columns that hold a sentence, and so keep a width it reads in; a reference or a word takes less. */
const WIDE_FIELDS = Object.freeze(["title", "outcome", "ask"]);

function table(m, view) {
  const columns = viewColumns(m, view);
  const ref = columns.find((c) => c.field === REF_FIELD[m.source]) ?? columns[0];
  const num = (field) => ["runs", "spent"].includes(field);
  const line = (row) => html`<tr><td>${row.mark()}</td>${columns.map((c) => { const v = row.of(c.field); const said = c === ref ? linkHtml(row, v) : valueHtml(v); return num(c.field) ? html`<td class="num">${said}</td>` : html`<td><span class="${WIDE_FIELDS.includes(c.field) ? "wt__t" : "wt__r"}">${said}</span></td>`; })}</tr>`;
  const drawn = new Set(m.shown.map((r) => r.key));
  const grouped = m.spec.groupBy !== undefined && m.source !== "spend";
  const rows = grouped
    ? m.groups.map((g) => [g, g.rows.filter((r) => drawn.has(r.key))]).filter(([, own]) => own.length > 0).map(([g, own]) => html`<tbody><tr class="wt__g"><th scope="rowgroup" colspan="${String(columns.length + 1)}">${g.of.words} <span class="muted">${count(g.rows.length)}</span></th></tr>${own.map(line)}</tbody>`)
    : html`<tbody>${m.shown.map(line)}</tbody>`;
  return html`<div class="wt-wrap" role="region" aria-label="${`The view's ${NOUNS[m.source][1]}`}" tabindex="0"><table class="wt wt--slot"><thead><tr><th scope="col"><span class="sr">What waits</span></th>${columns.map((c) => html`<th scope="col"${num(c.field) ? html` class="num"` : null}>${c.label}</th>`)}</tr></thead>${rows}</table></div>`;
}

/** The timeline on the roadmap's own drawing, a band for each group, and the same rows as a table under it, where each one's link is. */
function timeline(m, view, id) {
  const day = Math.floor(view.now / DAY_MS) * DAY_MS + DAY_MS - 1;
  const operator = operatorOf(view);
  const groups = m.spec.groupBy === undefined ? [{ of: { words: SOURCE_BAND[m.source] }, rows: m.shown }] : m.groups;
  const drawn = new Set(m.shown.map((r) => r.key));
  const undated = [];
  const band = (g) => ({ words: g.of.words, kind: "project", rows: g.rows.filter((r) => drawn.has(r.key)).flatMap((row) => {
    const bar = row.bar(day);
    if (bar === null) { undated.push(row); return []; }
    const title = m.source === "runs" ? row.of("item").words : operator && row.of("title").key !== null ? row.of("title").words : null;
    return [{ after: [], scope: "v", ...bar, ref: row.key, label: row.of(REF_FIELD[m.source]).words, title }];
  }) });
  const bands = groups.map(band).filter((b) => b.rows.length > 0);
  const chart = fleetGanttSvg({ bands, now: day, range: "all", id, atToday: true, label: `${LAYOUT_WORDS.timeline} of ${NOUNS[m.source][1]}` });
  const said = [
    chart.left > 0 ? `${nounOf(m.source, chart.left)} past what the chart draws ${chart.left === 1 ? "is" : "are"} in the table.` : null,
    chart.outside > 0 ? `${nounOf(m.source, chart.outside)} outside these weeks ${chart.outside === 1 ? "is" : "are"} in the table.` : null,
    undated.length > 0 ? `${nounOf(m.source, undated.length)} with no known day ${undated.length === 1 ? "is" : "are"} in the table alone.` : null,
  ].filter((s) => s !== null);
  const [from, to] = m.source === "roadmap" ? ["start", "end"] : m.source === "runs" ? ["started", "ended"] : ["since", null];
  const heads = ["Reference", m.source === "roadmap" ? "Forecast start" : m.source === "runs" ? "Started" : "Since", ...(to === null ? [] : [m.source === "roadmap" ? "Forecast end" : "Ended"]), "State"];
  const state = { work: "lane", runs: "outcome", roadmap: "state" }[m.source];
  const rows = html`<div class="wt-wrap" role="region" aria-label="The timeline as a table" tabindex="0"><table class="wt wt--slot"><thead><tr><th scope="col"><span class="sr">What waits</span></th>${heads.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${m.shown.map((r) => html`<tr><td>${r.mark()}</td><td><span class="wt__r">${linkHtml(r, r.of(REF_FIELD[m.source]))}</span></td><td>${valueHtml(r.of(from))}</td>${to === null ? null : html`<td>${valueHtml(r.of(to))}</td>`}<td>${r.of(state).words}</td></tr>`)}</tbody></table></div>`;
  return html`${chart.svg === null ? note("None of these rows has a day the timeline can draw.") : html`${chart.svg}${ganttLegend()}`}${said.length > 0 ? note(said.join(" ")) : null}<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>The same as a table</b><span>${nounOf(m.source, m.shown.length)}</span></summary><div class="wf-fold__b">${rows}</div></details>`;
}
const SOURCE_BAND = Object.freeze({ work: "Tasks", runs: "Runs", roadmap: "Roadmap" });

/** One cell of a matrix: how many, and the worst among them in words with its mark; for spend, the amount. */
function cell(m, rows, src) {
  if (rows.length === 0) return html`<td class="num"><span class="muted">${m.state === "partial" ? "none read" : "0"}</span></td>`;
  if (m.source === "spend") { const sum = spendSum(rows); return html`<td class="num">${spentText(sum)}<small class="wt__s">${plural(sum.runs, "run")}</small></td>`; }
  const worst = src.worst(rows);
  const glyph = worst === null ? null : worst.kind === "blocked" ? ui.icon("chain", { size: "sm" }) : ui.mark(worst.kind, { beside: true });
  return html`<td class="${worst === null ? "num" : "num vw-worst"}"><b>${count(rows.length)}</b>${worst === null ? null : html`<small class="wt__s">${glyph} ${worst.words}</small>`}</td>`;
}

/** The values a matrix has a column of, before any is left out. */
const matrixCols = (m) => groupsOf(m.groups.flatMap((g) => g.rows), m.spec.cols, m.spec);
/** How many of them it draws. */
const colsOf = (m, cut) => (cut === null ? VIEW_COLS_MAX : m.spec.cols === "day" ? cut.days : cut.cols);

function matrix(m, view, src, cut = null) {
  const { rows: across, cols: down } = m.spec;
  const cols = matrixCols(m);
  const shownCols = kept(cols, down, colsOf(m, cut));
  const lines = kept(m.groups, across, m.spec.limit);
  const keyOf = (v) => (v.key === null ? "u" : `k:${v.key}`);
  const body = lines.map((g) => {
    const by = new Map();
    for (const row of g.rows) { const k = keyOf(row.of(down)); if (!by.has(k)) by.set(k, []); by.get(k).push(row); }
    return html`<tr><th scope="row">${g.of.words}</th>${shownCols.map((c) => cell(m, by.get(keyOf(c.of)) ?? [], src))}</tr>`;
  });
  const past = [m.groups.length > lines.length ? `${plural(m.groups.length - lines.length, "more row")}${cut === null ? " past the view's limit" : ""}` : null, cols.length > shownCols.length ? `${plural(cols.length - shownCols.length, "more column")}${cut === null ? ` past the ${VIEW_COLS_MAX} a matrix draws` : ""}` : null].filter((p) => p !== null);
  return html`<div class="wt-wrap" role="region" aria-label="${`${fieldWords(m.source, across)} by ${fieldWords(m.source, down).toLowerCase()}`}" tabindex="0"><table class="wt wt--top"><thead><tr><th scope="col">${fieldWords(m.source, across)}</th>${shownCols.map((c) => html`<th scope="col" class="num">${c.of.words}</th>`)}</tr></thead><tbody>${body}</tbody></table></div>${past.length > 0 ? note(`Not drawn: ${past.join(", and ")}.`) : null}`;
}

/** Numbers, one per group, each with what it counts; for spend each is an amount, with the runs it is of. */
function counts(m) {
  const groups = kept(m.groups, m.spec.groupBy, m.spec.limit);
  const past = m.groups.length - groups.length;
  const spent = (g) => { const sum = spendSum(g.rows); return html`<div class="wf-stat"><span>${g.of.words}</span><b>${spentText(sum)}</b><small>${plural(sum.runs, "run")}</small></div>`; };
  const tiles = groups.map((g) => (m.source === "spend"
    ? spent(g)
    : html`<div class="${g.rows.length > 0 && g.of.tone && g.of.tone !== "idle" ? `wf-stat tone-${g.of.tone}` : "wf-stat"}"><span>${g.of.words}</span><b>${m.state === "partial" ? "at least " : ""}${count(g.rows.length)}</b></div>`));
  return html`<div class="wf-stats" role="group" aria-label="${`${NOUNS[m.source][1]} by ${fieldWords(m.source, m.spec.groupBy).toLowerCase()}`}">${tiles}</div>${past > 0 ? note(`And ${plural(past, "more value")} of ${fieldWords(m.source, m.spec.groupBy)}.`) : null}`;
}

/** A view of spend's figure as one, whatever its groups: the Spend page's own for the same runs. Several groups of one run are said. */
function sumHtml({ byModel, ...paid }) {
  const said = [paid.paidUnpriced > 0 ? `The cost of ${plural(paid.paidUnpriced, "run")} is not known.` : null, byModel && paid.runs > 0 ? "A run that used several models is counted under each." : null].filter((p) => p !== null);
  return note([`In all ${spentText(paid)} in ${plural(paid.runs, "run")}.`, ...said].join(" "));
}

// ---- a view whole -----------------------------------------------------------------------------------------------------------

/** An always-on automation's own page inside a frame that says whose words and numbers these are; a viewer reads its state alone. */
function residentFrame(m, view, { rows = null, all = null } = {}) {
  const known = m.resident !== null || nameShown(view, "resident", m.spec.filter.resident);
  const name = known ? m.spec.filter.resident : "An always-on automation";
  const own = known ? hrefTo(view, "resident", { name }) : null;
  const link = own === null || m.resident === null ? null : html`<a class="link" href="${own}">Its own page</a>`;
  const frame = (body) => html`<section class="vw-own" aria-label="${`${name}'s own words and numbers`}"><p class="vw-own__h">${ui.icon("comment", { size: "sm" })}<span><b>${name}</b>'s own words and numbers. pi-dispatch did not check them.</span>${link}</p>${body}</section>`;
  if (m.state === "read" && m.page) {
    const only = m.spec.layout === "counts" ? "numbers" : null;
    const first = rows === null ? { page: m.page, left: false } : residentFirstBlocks(m.page, { only, rows });
    const rest = !first.left ? null : all === null ? note("These are its first lines.") : html`<a class="cl-more" href="${all}">All of this view</a>`;
    return frame(html`${m.said ? note(m.said) : null}${residentBlocksHtml(first.page, view, { only })}${rest}`);
  }
  const tone = m.page?.tone ? note(`It says of itself: ${{ ok: "all well", attention: "something to look at", failed: "something failed", idle: "nothing to say" }[m.page.tone] ?? "not known"}.`) : null;
  return frame(html`${note(m.said)}${tone}${m.page?.updatedAt ? html`<p class="wf-sys__l">Written ${exactTimeHtml(Date.parse(m.page.updatedAt))}</p>` : null}`);
}

/**
 * One view's drawing: its layout, and under it what was left out, what is not known, and its source with its window. `id` starts every
 * id in it, so a page may draw several. `limit` draws it short (a preview's, a page's): that many rows, of an always-on automation's own page that many
 * lines, and of a board and a matrix what `VIEW_CUT` keeps; `all` is where all of it is drawn, for a page that leaves some of it out.
 */
export function projectViewBody(spec, view, { id = "vw", limit = null, all = null } = {}) {
  // A page of its own is shown by the view that stands (`projectViewCard`) and in the preview of Adopt, never beside a proposal.
  if (isCustomView(spec)) return customProposalSaid(spec, view);
  const cut = limit === null ? null : VIEW_CUT;
  const drawn = limit !== null && spec.layout !== "board" && spec.limit !== undefined && spec.limit > limit ? { ...spec, limit } : spec;
  const m = projectViewModel(drawn, view);
  if (spec.source === "resident") return html`${residentFrame(m, view, { rows: limit, all })}${note(`${SOURCE_SAID.resident}.`)}`;
  if (m.state === "unread" || m.state === "withheld") return note(m.said);
  // A project with no roadmap has no lanes either: its three empty ones would read as a plan with nothing in it.
  if (m.said !== null && m.state === "read" && m.total === 0) return html`${note(m.said)}<p class="wf-sys__l">${SOURCE_SAID[m.source]}.</p>`;
  const src = m.reader;
  const empty = m.total === 0 && !(spec.layout === "board" && spec.groupBy === "lane" && spec.filter === undefined);
  const lanes = spec.layout === "board" ? boardCut(m, cut) : null;
  const layout = empty ? html`<article class="stt">${ui.mark()}<div><b>${m.state === "partial" ? "Nothing among what could be read" : "Nothing to show"}</b><p>${spec.filter === undefined ? `The project has no ${m.source === "spend" ? "runs to count" : NOUNS[m.source][1]} here now.` : `No ${NOUNS[m.source][0]} matches the view's filter now.`}</p></div></article>` : { board: (x, v, i) => board(x, v, i, lanes), table, timeline, matrix: (x, v) => matrix(x, v, src, cut), counts }[spec.layout](m, view, id);
  const each = ["board", "table", "timeline"].includes(spec.layout);
  const more = !empty && each && m.more > 0 ? html`<p class="wf-sys__l">${`${m.state === "partial" ? "At least " : ""}${count(m.more)} more ${m.more === 1 ? "matches" : "match"} this view.`} ${m.moreLink === null ? null : html`<a class="link" href="${m.moreLink.href}">${m.moreLink.words}</a>`}</p>` : null;
  // What this page leaves out of the view itself, which its own address with every row draws.
  const left = empty || all === null ? false : spec.layout === "board" ? lanes.left : ["matrix", "counts"].includes(spec.layout) ? (drawn.limit < (spec.limit ?? 0) && m.groups.length > drawn.limit) || (spec.layout === "matrix" && cut !== null && matrixCols(m).length > colsOf(m, cut)) : drawn.limit < (spec.limit ?? 0) && m.more > 0;
  const whole = left ? html`<a class="cl-more" href="${all}">All of this view</a>` : null;
  const unknown = m.unknown.length === 0 ? null : note(m.unknown.map((u) => `${nounOf(m.source, u.n)} ${u.n === 1 ? "is" : "are"} left out because ${u.n === 1 ? "its" : "their"} ${u.words.toLowerCase()} ${u.n === 1 ? "is" : "are"} not known.`).join(" "));
  return html`${m.said === null ? null : note(m.said)}${layout}${m.sum === null || empty ? null : sumHtml(m.sum)}${whole}${more}${unknown}<p class="wf-sys__l">${SOURCE_SAID[m.source]}.</p>`;
}

const BY_WORDS = Object.freeze({ person: "a person", chat: "the Assistant", agent: "an agent", job: "a run", resident: "an always-on automation", repository: "the repository" });
/** Whether pi, and not a person, wrote a view: its mark stands beside its name for as long as it exists. */
export const madeByAgent = (entry) => ["chat", "agent", "job", "resident"].includes(entry?.by?.kind);
export const AGENT_MARK_WORDS = "Made by an agent";

/** Who made a view, and who took it up: "made through the Assistant, adopted by sam". A person's name is an operator's to read. */
export function madeText(entry, view) {
  if (entry === null || entry.id === PROJECT_VIEW_DEFAULT_ID) return "built in";
  const by = entry.by;
  if (by === null || by === undefined) return "who made it is not known";
  const named = typeof by.name === "string" && (operatorOf(view) || ["job", "resident"].includes(by.kind)) ? by.name : null;
  const who = by.kind === "repository" ? `from the repository${entry.commit ? ` at ${entry.commit.slice(0, 7)}` : ""}` : by.kind === "job" ? `made by run ${named ?? "not known"}` : by.kind === "resident" ? `made by ${named ?? BY_WORDS.resident}` : by.kind === "person" ? `made by ${named ?? BY_WORDS.person}` : `made through ${by.kind === "chat" ? BY_WORDS.chat : "an agent's token"}`;
  if (!entry.adoptedBy || by.kind === "person") return who;
  return `${who}, adopted by ${operatorOf(view) && typeof entry.adoptedBy.name === "string" ? entry.adoptedBy.name : BY_WORDS.person}`;
}

/** What is said of a view this release cannot read, and what can still be done with it. What is wrong with it may repeat its author's words, so it is an operator's to read. */
const brokenText = (entry, view, still) => (operatorOf(view) ? html`${note(`This release cannot draw this view: its ${entry.broken?.field ?? "spec"} ${entry.broken?.rule ?? "could not be read"}.`)}${note(`It is kept as it is. ${still}`)}` : note("This release cannot draw this view. It is kept as it is, and an operator can look at it."));

/** What a view is called: its title for an operator, its id for anyone else and where it has none. */
export const viewName = (entry, view) => (entry?.id === PROJECT_VIEW_DEFAULT_ID ? "The work board" : operatorOf(view) && typeof entry?.spec?.title === "string" ? entry.spec.title : entry?.id ?? "A view with no name here");
const agentMark = (entry) => (madeByAgent(entry) ? ui.chip(AGENT_MARK_WORDS) : null);
/** The built-in view as an entry among the others. */
export const DEFAULT_VIEW_ENTRY = Object.freeze({ id: PROJECT_VIEW_DEFAULT_ID, spec: PROJECT_VIEW_DEFAULT, by: null, at: null });

/**
 * A view as a card: its name, who made it and when, the way back to the default view where `back` gives an address, and its drawing. One
 * whose spec this release cannot read is said, never drawn as an empty one.
 */
export function projectViewCard(entry, view, { id = "vw", back = null, limit = null, all = null, sub = null, end: act = null, preview = null } = {}) {
  const broken = entry.spec === null;
  const time = Number.isFinite(Date.parse(entry.at ?? "")) ? html`, ${preview ? exactTimeHtml(Date.parse(entry.at)) : timeHtml(Date.parse(entry.at), view.now)}` : null;
  const end = back === null || entry.id === PROJECT_VIEW_DEFAULT_ID ? null : html`<span class="wf-card__end"><a class="link" href="${back}">Back to the default view</a></span>`;
  return html`<div class="wf-card vw-card"><div class="wf-card__h"><h2>${viewName(entry, view)}</h2><span class="wf-card__sub">${sub === null ? html`${madeText(entry, view)}${time}` : sub}</span>${agentMark(entry)}${end}${act === null ? null : html`<span class="wf-card__end">${act}</span>`}</div>${broken ? brokenText(entry, view, "A person can delete it, or read it with the release that made it.") : isCustomView(entry.spec) ? customViewHtml(entry, view, { preview }) : projectViewBody(entry.spec, view, { id, limit, all })}</div>`;
}

// ---- its shape, the proposals and the repository ---------------------------------------------------------------------------

/** One filter's value in words: a closed list's own, and a name as it is where its reader is told it. */
function filterWords(source, field, value, view) {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (field === "lane") { const g = groupsOf([], "lane", { source, filter: {} }).find((x) => x.of.key === value); return g?.of.words ?? value; }
  return PROJECT_VIEW_SOURCES[source].filter[field]?.closed === true || nameShown(view, field, value) ? value : "a name an operator reads";
}

/** A view's shape as facts, `[name, words]`: what the New view form edits and what a proposal says it is. */
export function viewShape(spec, view) {
  const words = PROJECT_VIEW_SOURCES[spec.source];
  const name = (f) => fieldWords(spec.source, f);
  const filter = Object.entries(spec.filter ?? {}).map(([f, v]) => `${name(f)}: ${[v].flat().map((x) => filterWords(spec.source, f, x, view)).join(" or ")}`);
  const columns = spec.columns === undefined ? null : viewColumns({ source: spec.source, spec }, view).map((c) => c.label);
  const sort = spec.sort === undefined ? null : `${name(spec.sort.replace(/^-/, ""))}, ${spec.sort.startsWith("-") ? "descending" : "ascending"}`;
  return [
    ["Shape", LAYOUT_WORDS[spec.layout]], ...(isCustomView(spec) ? [["Page", customPageText(spec.page)]] : []), [isCustomView(spec) ? "Numbers it gets" : "Source", words.label], ...(filter.length > 0 ? [["Filter", filter.join(", ")]] : []),
    ...(spec.rows === undefined ? [] : [["Rows and columns", `${name(spec.rows)} by ${name(spec.cols).toLowerCase()}`]]), ...(spec.groupBy === undefined ? [] : [["Grouped by", name(spec.groupBy)]]),
    ...(columns === null ? [] : [["Columns", columns.join(", ")]]), ...(sort === null ? [] : [["Sorted by", sort]]), ...(spec.limit === undefined ? [] : [["Limit", `${count(spec.limit)}; how many more is said`]]),
    ["Seen by", isCustomView(spec) ? "everyone who opens the project's pages here, with the same numbers" : "operators; anyone else sees the same rows without titles"],
  ];
}
export const viewShapeHtml = (spec, view) => html`<dl class="wf-props">${viewShape(spec, view).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;

/** The two acts on a proposal, for an operator on a console that takes changes; one nobody can read can only be dismissed. */
/** Whether Adopt could be more than refused here: a spec this release reads and, for a page of its own, no switch that keeps those off. */
export const adoptable = (spec, view) => spec !== null && !(isCustomView(spec) && customViewsOff(view) !== null);
const proposalActs = (project, p, view, taken) => (!canAct(view) ? null : html`<div class="tk__acts">${!adoptable(p.spec, view) ? null : ui.actForm({ action: "project-view-adopt", hidden: [["project", project], ["proposal", p.key], ["digest", p.digest], ...(taken ? [["replace", "yes"]] : [])], label: taken ? `Replace ${p.id}` : "Adopt", kind: ["sm"] })}${ui.actForm({ action: "project-view-dismiss", hidden: [["project", project], ["proposal", p.key]], label: "Dismiss", kind: ["sm", "ghost"] })}</div>`);

/**
 * The proposals that wait in a project, each drawn small from its spec with who asks and since when. `state` is the page's
 * `projectViews`. Past `drawn` of them each is said by its shape with the link `lookAt` gives. A proposal under the id of a view that stands says what adopting it would replace.
 */
export function projectViewProposals(state, view, { id = "vp", drawn = Infinity, lookAt = () => null } = {}) {
  const head = (sub) => html`<div class="wf-card__h"><h2>Proposed views</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}</div>`;
  if (state === null || state === undefined || state.unread || !Array.isArray(state.proposals)) return html`<div class="wf-card">${head(null)}${note("The proposed views could not be read, so whether one waits is not known. The next refresh tries again.")}</div>`;
  const more = state.moreProposals > 0 ? note(`${plural(state.moreProposals, "more proposal")} ${state.moreProposals === 1 ? "is" : "are"} kept that this release cannot read.`) : null;
  if (state.proposals.length === 0 && more !== null) return html`<div class="wf-card">${head(null)}${more}</div>`;
  if (state.proposals.length === 0) return html`<div class="wf-card">${head("none now")}${note("An agent, a job or an always-on automation may propose one. It is kept 30 days and shows nothing until a person adopts it.")}</div>`;
  const project = view.query?.id;
  const own = new Map((state.views ?? []).map((v) => [v.id, v]));
  const top = (p) => html`<div class="tk__top">${ui.mark("decide", { you: operatorOf(view) })}<b>${viewName(p, view)}</b>${agentMark(p)}</div>`;
  const since = (p) => (Number.isFinite(Date.parse(p.at ?? "")) ? html`${madeText(p, view)}, ${timeHtml(Date.parse(p.at), view.now)}.` : html`${madeText(p, view)}, since when is not known.`);
  const items = state.proposals.map((p, i) => {
    if (p.spec === null) return html`<li class="vw-prop">${top(p)}<p class="wf-sys__l">${since(p)}</p>${brokenText(p, view, "A person can dismiss it.")}${proposalActs(project, p, view, false)}</li>`;
    const taken = own.get(p.id) ?? null;
    const stands = taken === null || taken.by?.kind === "repository" ? null : taken;
    return html`<li class="vw-prop">${top(p)}<p class="wf-sys__l">${since(p)} ${capital(shapeText(p.spec))}.${stands === null ? null : ` The project has a view called ${p.id}: adopting this one replaces it.`}${taken !== null && stands === null ? ` The repository has a view called ${p.id} too: an adopted one stands over it.` : null}</p>${i < drawn || isCustomView(p.spec) ? projectViewBody(p.spec, view, { id: `${id}-${i + 1}`, limit: VIEW_PREVIEW_LIMIT }) : html`<p class="wf-sys__l"><a class="link" href="${lookAt(p.key)}">See it drawn</a></p>`}${proposalActs(project, p, view, stands !== null)}</li>`;
  });
  return html`<div class="wf-card">${head(`${count(items.length)} ${items.length === 1 ? "waits" : "wait"}`)}<ul class="vw-props">${items}</ul>${more}${note("A proposal is a spec only, drawn by the console. 20 are kept, for 30 days.")}</div>`;
}

/** A repository's path as a page says it; of a folder, which is none and never chosen, its last name alone, as every page says a folder. */
const shownPath = (repository) => { const path = repository.slice(repository.indexOf(":") + 1); return path.startsWith("/") ? path.split("/").filter((p) => p !== "").at(-1) ?? "a folder" : path; };
const FILE_WHY = Object.freeze({ name: "its name is not a view's", "not-a-file": "it is not a plain file", "too-large": "it is over 8 KiB", "not-utf8": "it is not UTF-8 text", invalid: "it does not pass the check", "page-missing": "the page it names is not beside it", "page-not-a-file": "its page is not a plain file", "page-too-large": "its page is over 256 KiB", "page-not-utf8": "its page is not UTF-8 text", "page-not-html": "its page is no HTML page: one starts with <!doctype html>" });
const READ_WHY = Object.freeze({ "refused": "the forge refused the credential", "not-found": "the forge has no such repository, or the credential may not see it", "no-credential": "no machine has a credential for it", "no-answer": "the forge did not answer", failed: "what was kept could not be understood" });
/**
 * What the project's chosen repository holds, as a card: which commit was read and when, each view a merge adopted, what is no view
 * and why, and what an adopted one stands over. `href(id)` is where a page draws a view, or null where it draws none.
 */
export function projectViewFilesHtml(state, view, { href = () => null, end = null, bare = false } = {}) {
  const card = (body) => (bare ? html`${body}${end}` : html`<div class="wf-card"><div class="wf-card__h"><h2>Views from the repository</h2></div>${body}${end}</div>`);
  if (state === null || state === undefined || state.unread || state.wrong) return card(note("Which repository gives this project views could not be read, so whether one does is not known."));
  if (typeof state.repository !== "string") return card(note("No repository of this project gives it views. A person chooses one; its files under .pi/views/ are then views a merge has adopted."));
  const f = state.files;
  const repo = shownPath(state.repository);
  if (f === null || f === undefined) return card(note(`${repo} has not been read yet. A worker with a credential for it reads .pi/views/ within a few minutes.`));
  const own = (state.views ?? []).filter((v) => v.by?.kind === "repository");
  const read = f.commit === null || f.commit === undefined ? null : html`${repo} at commit <span class="code">${f.commit.slice(0, 7)}</span>.${f.at ? html` Looked at ${timeHtml(Date.parse(f.at), view.now)}.` : null}`;
  const said = [
    f.state === "unread" ? `${repo} could not be read: ${READ_WHY[f.why] ?? "why is not known"}. Whether it holds a view is not known.` : f.state === "over" ? "Its folder holds more than one read takes, so none of its views is drawn." : f.state === "empty" ? "The repository has no commit yet." : f.views.length === 0 && f.refused.length === 0 && own.length === 0 && (state.covered ?? []).length === 0 ? "It holds no view under .pi/views/." : null,
    f.lastTry ? `The last try, since then, failed: ${READ_WHY[f.lastTry.why] ?? "why is not known"}.` : null,
    f.more > 0 ? `${plural(f.more, "more file")} there ${f.more === 1 ? "is" : "are"} not read.` : null,
  ].filter((l) => l !== null);
  const shape = (spec) => (spec === null || spec === undefined ? "a view this release cannot draw" : shapeText(spec));
  const li = (icon, title, small) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${small}</small></span></li>`;
  const items = [
    ...own.map((v) => li("eye", href(v.id) === null ? v.id : html`<a class="link" href="${href(v.id)}">${v.id}</a>`, `${shape(v.spec)}: a merged file counts as adopted`)),
    ...(state.covered ?? []).map((id) => li("info", `Its ${id} is not shown`, "the project adopted a view of that name, which stands")),
    ...f.refused.map((r) => li("attention", `${typeof r.file === "string" && (operatorOf(view) || isProjectViewId(r.file.replace(/\.json$/, ""))) ? r.file : "A file"} is no view`, `${FILE_WHY[r.why] ?? "why is not known"}${r.field && operatorOf(view) ? `. The view's ${r.field} ${r.rule}` : ""}`)),
  ];
  return card(html`${read === null ? null : html`<p class="wf-sys__l">${read}</p>`}${said.map(note)}${items.length === 0 ? null : html`<ul class="wf-next">${items}</ul>`}${note("A file never becomes the view the project opens with by itself: someone chooses it.")}`);
}

/** What a page says of the views themselves before any is drawn: that they could not be read, or that the chosen one is gone. */
export function projectViewsSaid(state) {
  if (state === null || state === undefined || state.unread) return note("The project's views could not be read, so this is the built-in board. The next refresh tries again.");
  if (state.wrong) return note(state.wrong === "newer" ? "The project's views were written by a newer pi-dispatch, so this is the built-in board. Upgrade this console to see them." : "The project's kept views could not be understood, so this is the built-in board. Restore them from a backup, or see docs/project-views.md.");
  const kept = state.moreViews > 0 ? note(`${plural(state.moreViews, "more view")} ${state.moreViews === 1 ? "is" : "are"} kept that this release cannot name. Upgrade this console to see ${state.moreViews === 1 ? "it" : "them"}.`) : null;
  if (state.missingDefault && (state.views ?? []).some((v) => v.id === state.missingDefault)) return html`${note(`This release cannot draw the view this project opens with, ${state.missingDefault}, so this is the built-in board.`)}${kept}`;
  if (!state.missingDefault) return kept;
  return html`${note(`The view this project opens with, ${state.missingDefault}, is no longer there, so this is the built-in board.`)}${kept}`;
}
