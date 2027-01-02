/**
 * One item of a project's roadmap as the WorkRoadmapItemCalm card draws it (issue #1720, `/projects/<id>/roadmap/<item>`): where does it
 * stand, and what does it wait for? Every read is the Roadmap tab's (`roadmap.mjs`'s model over the same roadmap read, its log read whole)
 * and two of the item's own: its work record (#1309), for what was spent on it, and its project's measured item cost from the last portfolio
 * snapshot (#1318, `alloc:snapshot`, Budget split's reader). Every write is the tab's own action (`roadmap-actions.mjs`): a move, a pin, an
 * add and a make each keep their preview, their Confirm, their Undo and their audit row, previewed in the slot and confirmed there.
 *
 * THE PAGE: the three lanes drawn with this one dark (`p-wric-where`), what stands before it and after it (`p-wric-chain`), what a task like
 * it takes (`p-wric-cost`), the task it is a part of (`p-wric-parts`), what happened to it (`p-wric-way`), and a line each for the rest
 * (`p-wric-rest`): every fact in words, every link and who says so, every change, and the project's work that is on no lane.
 *
 * WHO SEES WHAT, as on the tab: an operator reads the titles pi-dispatch keeps, the flow's reason and what the project's council made of a
 * request on it in its words; a viewer reads references, lanes, statuses and pi-dispatch's facts. Forms are drawn for an operator on a
 * console that takes changes.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { WORK_FORGE_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { ITEM_MAKE_AZURE_UNTESTED } from "@edgehero/pi-dispatch/roadmap-asks";
import { ITEM_COST_DAYS } from "@edgehero/pi-dispatch/portfolio-evidence";
import { personsNow } from "@edgehero/pi-dispatch/roadmap-store";
import { workSpentTail } from "../../work-view.mjs";
import { ROADMAP_ITEM_LOG_ROWS } from "../../roadmap-view.mjs";
import { councilFlagged } from "../../council-view.mjs";
import { itemMark } from "../needs-you.mjs";
import { startBody } from "../task-start-part.mjs";
import { clockHtml, dayText, exactTimeHtml, moneyHtml, plural, snapshotMissingText, timeHtml, withCreditHtml } from "./common.mjs";
import { SPLIT_EVIDENCE_WHY_WORDS } from "./spend.mjs";
import { DONE_WORDS, ROADMAP_LANE_LABELS, ROADMAP_LANE_ORDER, roadmapModel, updateCommand, writerText } from "./roadmap.mjs";
import { addForm, askWords, asksHtml, councilLine, holdWords, itemTags, laneBadge, makeHtml, roadmapItemHref, whyWaits, workOf } from "./roadmap-tab.mjs";

/** The page's own words, exported for the ledger and the tests. */
export const ROADMAP_ITEM_WORDS = Object.freeze({
  onTitle: "Where it stands",
  partsTitle: "Its parts",
  chainTitle: "What it waits for, and what waits for it",
  costTitle: "What it may take",
  wayTitle: "What happened",
  factsTitle: "Where it stands, in words",
  linksTitle: "Every link, and who says so",
  readTitle: "Where its parts are read",
  changesTitle: "Every change to it",
  updateTitle: "The update that moved it",
  offTitle: "Not on the roadmap",
  openTask: "Open the task",
  pinNote: (you) => `A pin keeps an item where ${you} put it: no update of the flow moves a pinned item.`,
  councilTile: "Yours to settle",
  councilTileViewer: "A person's to settle",
  depsNote: "From the forge solid, from the roadmap dashed, as on the Timeline.",
  depsNone: "Nothing it waits on, and nothing waits on it.",
  costPart: "Some of those days, or of their runs, were not read.",
  historyNone: "No change to it in the roadmap's log.",
  historyNote: `From the roadmap's log, its newest ${ROADMAP_ITEM_LOG_ROWS} rows; a pin is kept in its audit file alone.`,
  offNone: "Every open item of the last read is on a lane.",
  offUnread: "Not read yet: the open items show after the next read of the forge.",
  makeNote: "Make a new item opens an issue on the forge, after a preview. An operator makes one here; the Assistant or an agent only proposes one, which a person confirms.",
  noRoadmap: "No roadmap kept yet.",
  notMember: "No item of this project.",
  notOn: "Not on the roadmap.",
  notRead: "Not on the roadmap, and the last read does not hold it.",
});
const W = ROADMAP_ITEM_WORDS;

/**
 * What each forge gives of an item's parent and parts (#1301, #1274), as its reader reads them: GitHub and GitLab measured in
 * their labs, Azure DevOps as documented until its lab runs, Forgejo none.
 */
export const ROADMAP_PARTS_FORGES = Object.freeze({
  github: "Read from GitHub: its parent issue and sub-issues, measured in its lab (#1274).",
  gitlab: "Read from GitLab: a task's parent and an issue's tasks, measured in its lab (#1301).",
  azure: "Read from Azure DevOps: its parent and child work items, as documented; its lab has not run yet (#1274).",
  forgejo: "Forgejo keeps no parent or parts of an issue, so none is read.",
});
/** The most a lane's drawing holds, the most tasks before it and after it that stand open, its parts, and the changes of What happened. */
const LANE_BOXES = 10;
const CHAIN_ROWS = 3;
const PART_ROWS = 4;
const PART_DOTS = 12;
const WAY_ROWS = 4;
/** The most lines a list of this page draws: a parent of many parts or a long history says the rest in a count. */
export const ROADMAP_ITEM_ROWS = 20;

const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const card = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const say = (bold, text = null) => html`<p class="wf-say"><span>${bold === null ? null : html`<b>${bold}</b> `}${text}</span></p>`;
const note = (text) => html`<p class="wf-sys__l">${text}</p>`;
const props = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>`;
/** A control that opens what it offers right under it (bundle.css `.wl-open`), as a list's Move does. */
const opens = (label, body) => html`<details class="wl-open"><summary class="btn btn--sm">${ui.icon("steer", { size: "sm" })}${label}</summary>${body}</details>`;
const nextRow = (icon, title, small = null, more = null) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b>${small === null ? null : html` <small>${small}</small>`}${more}</span></li>`;
const fold = (title, sub, body) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
const ORDINALS = Object.freeze(["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"]);
/** `second`, `14th`: where an item stands in its lane, as the card says it. */
export const ordinal = (n) => ORDINALS[n - 1] ?? `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const entryRef = (lane, e) => (lane === "notPlanned" ? e?.ref : e);
const membersOf = (p) => (Array.isArray(p?.members) ? p.members : []).map((x) => (typeof x === "string" ? x : x?.label)).filter((x) => typeof x === "string");
const ofMember = (ref, member) => ref.startsWith(`${member}#`) || ref.startsWith(`${member}!`);

const items = new WeakMap();

/**
 * The item the page draws, worked out once per page over the tab's model: `{ m, ref, lane, at, whole, item, fact, done, ...}`.
 * `item` is the lane's own (its marks, what holds it, its links as the tab reads them) where a lane holds it; `fact` the last
 * read's (its parent, parts and every link, across repositories); `done` its close where it closed in the last 14 days.
 */
export function roadmapItemModel(view) {
  if (view && items.has(view)) return items.get(view);
  const m = roadmapModel(view);
  const ref = typeof view?.query?.item === "string" ? view.query.item : null;
  const laneOf = (r) => ROADMAP_LANE_ORDER.find((l) => (m.roadmap?.lanes?.[l] ?? []).some((e) => entryRef(l, e) === r)) ?? null;
  const lane = ref === null ? null : laneOf(ref);
  const whole = lane === null ? [] : m.roadmap.lanes[lane].map((e) => entryRef(lane, e));
  const item = lane === null ? null : m.lanes[lane].find((i) => i.ref === ref) ?? null;
  const factOf = new Map((m.facts?.items ?? []).map((i) => [i.ref, i]));
  const doneOf = new Map(m.done.map((d) => [d.ref, d]));
  const fact = ref === null ? null : factOf.get(ref) ?? null;
  // Which project holds a reference's repository: this one, another of projects.json, or none, so a link names where it goes.
  const others = (m.projects ?? []).filter((p) => p?.id !== m.id).map((p) => ({ id: p.id, members: membersOf(p) }));
  const projectOf = (r) => (m.members.some((member) => ofMember(r, member)) || factOf.has(r) ? m.id : others.find((p) => p.members.some((member) => ofMember(r, member)))?.id ?? null);
  const member = ref === null ? null : m.members.find((x) => ofMember(ref, x)) ?? fact?.member ?? null;
  const got = view?.data?.roadmapItem ?? null;
  const model = { m, ref, lane, at: whole.indexOf(ref), whole, item, fact, done: ref === null ? null : doneOf.get(ref) ?? null, factOf, doneOf, laneOf, projectOf, member, card: ref === null ? null : workOf(m).get(ref) ?? null, work: got?.work ?? null, cost: got?.cost ?? null };
  if (view) items.set(view, model);
  return model;
}

/**
 * The references an item's page draws, whose titles an operator's load reads (`roadmapTitles`): the item, its parent and its
 * parent's parts, its own parts, what it is linked to on the forge and in the flow's order, and the open items no lane holds
 * that the line Not on the roadmap lists. From the roadmap read alone, before the page is drawn; at most a few hundred, each a reference.
 */
export function roadmapItemRefs(read, item) {
  const strs = (list) => (Array.isArray(list) ? list.filter((r) => typeof r === "string") : []);
  const facts = Array.isArray(read?.facts?.items) ? read.facts.items : [];
  const factOf = new Map(facts.filter((i) => typeof i?.ref === "string").map((i) => [i.ref, i]));
  const roadmap = read?.current?.roadmap ?? null;
  const lanes = roadmap?.lanes && typeof roadmap.lanes === "object" ? roadmap.lanes : {};
  const onLanes = new Set(ROADMAP_LANE_ORDER.flatMap((lane) => strs((Array.isArray(lanes[lane]) ? lanes[lane] : []).map((e) => entryRef(lane, e)))));
  const fact = factOf.get(item) ?? null;
  const parent = typeof fact?.parent === "string" ? fact.parent : null;
  const dependsOn = roadmap?.dependsOn && typeof roadmap.dependsOn === "object" ? roadmap.dependsOn : {};
  const neededBy = Object.entries(dependsOn).filter(([, on]) => strs(on).includes(item)).map(([r]) => r);
  const off = facts.map((i) => i?.ref).filter((r) => typeof r === "string" && !onLanes.has(r) && r !== item).slice(0, ROADMAP_ITEM_ROWS);
  const all = [item, ...(parent === null ? [] : [parent, ...strs(factOf.get(parent)?.children)]), ...strs(fact?.children), ...strs(fact?.blockedBy), ...strs(fact?.blocks), ...strs(dependsOn[item]), ...neededBy, ...off];
  return [...new Set(all.filter((r) => typeof r === "string"))];
}

/** A reference as this page draws it: short by the project's members, whole in its title, a link to its own page where it has one. */
function refLink(x, r) {
  const shown = x.m.short(r);
  const project = x.projectOf(r);
  const title = shown === r ? null : html` title="${r}"`;
  if (project === null) return html`<span class="code"${title}>${shown}</span>`;
  return html`<a class="link code" href="${roadmapItemHref(project, r)}"${title}>${shown}</a>`;
}

/** An operator's title of an item pi-dispatch worked on, else null. */
const titleOf = (x, r) => (x.m.operator && typeof x.m.titles[r] === "string" && x.m.titles[r] !== "" ? x.m.titles[r] : null);

/**
 * Where a reference stands, in words every role reads: its lane on this roadmap and what holds it, closed in the last 14
 * days, open and on no lane, in another project, or not read.
 */
function stateOf(x, r) {
  const m = x.m;
  const lane = x.laneOf(r);
  if (lane !== null) {
    const it = m.lanes[lane].find((i) => i.ref === r) ?? null;
    if (it?.closed) return `in ${laneLabel(lane)}, closed on the forge`;
    const holds = it ? holdWords(m, it).filter((w) => typeof w === "string") : [];
    return `in ${laneLabel(lane)}${holds.length > 0 ? `, ${holds[0]}` : it?.blockers.length > 0 ? ", blocked" : ""}`;
  }
  const done = x.doneOf.get(r);
  if (done) return `${DONE_WORDS[done.reason] ?? "closed"} ${dayText(done.closedAt, m.now)}`;
  if (x.factOf.has(r)) return `open, not on ${m.id}'s roadmap`;
  const project = x.projectOf(r);
  if (project !== null && project !== m.id) return `of project ${project}, not read here`;
  if (project === m.id) return m.complete ? "closed: the last read holds it no more" : "not in the last read, which stopped short";
  return "not read: a repository no project holds";
}

// ---- the head ---------------------------------------------------------------------------------------------------------------

/** A task by its title, an operator's where pi-dispatch keeps one; by its short reference to every other reader. */
const nameOf = (x, r) => titleOf(x, r) ?? x.m.short(r);

/** The page's heading: the item's title for an operator where pi-dispatch worked on it, else the item short. */
export function roadmapItemTitle(view) {
  const x = roadmapItemModel(view);
  return x.ref === null ? "Roadmap item" : nameOf(x, x.ref);
}

/** The crumb the page ends in: the item short. */
export const roadmapItemCrumb = (view) => {
  const x = roadmapItemModel(view);
  return x.ref === null ? "Item" : x.m.short(x.ref);
};

/** Under the heading: the project's tag, the item's reference where the heading is its title, and whether it is on the roadmap. */
export function roadmapItemHeadline(view) {
  const x = roadmapItemModel(view);
  if (x.m.project === null) return null;
  return html`<span class="wf-ptag">${x.m.id}</span> ${titleOf(x, x.ref) === null ? null : html`<span class="code">${x.m.short(x.ref)}</span>, `}${x.lane === null ? "not" : html`in ${laneLabel(x.lane)}`} on ${x.m.id}'s roadmap`;
}

/** Open the task, at the head's end: the item's own task page, for every role, where the item is a forge's. */
export function roadmapItemHeadEnd(view) {
  const x = roadmapItemModel(view);
  const task = typeof x.ref === "string" ? x.ref.toLowerCase() : null;
  if (task === null || !WORK_FORGE_ITEM_RE.test(task)) return null;
  return ui.btn({ label: W.openTask, icon: "chev-r", href: hrefOf("task", { item: task }) });
}

// ---- on the roadmap ---------------------------------------------------------------------------------------------------------

/** Who put an item into Now where the log does not say, as the lanes' mark names the writer (`placed`, issue #1254). */
const PLACED_BY = Object.freeze({ person: "a person", agent: "an agent", job: "a job", resident: "a resident", "roadmap-job": "the flow's update", unknown: "an unknown writer" });

/**
 * Who put the item in its lane and when, from the newest log row that moved it there (a reorder within the lane is its
 * history's, not this); for one in Now the log does not name, who placed it; else null.
 */
function putThere(x) {
  // A person's move, a request applied, an update's applied change, or the flow's proposal applied whole (`itemHistory`).
  const put = itemHistory(x.m.log, x.ref).find((l) => l.placed && l.to === x.lane && l.from !== l.to);
  if (put) return html`${whoOf(put.row)}${put.viaProposal ? ", applying the flow's proposal" : null}, ${exactTimeHtml(Date.parse(put.row?.at ?? ""))}`;
  const placer = x.lane === "now" ? x.item?.placer : null;
  return typeof placer === "string" ? `by ${PLACED_BY[placer] ?? PLACED_BY.unknown}; when is not in the log's newest ${ROADMAP_ITEM_LOG_ROWS} rows` : null;
}

/** Who made a log row, as the history says it: by a person or an agent, the flow's update and its run, a job or a resident. */
function whoOf(row) {
  const w = row?.writer;
  if (w?.kind === "roadmap-job") return html`${updateCommand(w) === null ? "the flow's update" : html`the command <span class="code">${updateCommand(w)}</span>`}${typeof w.jobId === "string" ? html`, run <a class="link code" href="${hrefOf("run", { id: w.jobId })}">${w.jobId}</a>` : null}`;
  return w?.kind === "person" || w?.kind === "agent" ? html`by ${writerText(row)}` : writerText(row);
}

/** When the item starts, in the reader's words: what holds it in Now, its forecast or how it gets there from Next and Later. */
function startsWords(x) {
  const m = x.m;
  const it = x.item;
  const drive = m.settings?.mode === "drive" && (m.read?.drive?.journal ?? [])[0]?.would === x.ref ? "; drive would start it next, after the last update" : "";
  if (x.lane === "notPlanned") return "not while it is Not planned";
  if (x.lane === "now") {
    if (it?.status?.running?.length > 0) return `being worked now${drive}`;
    // Issue #1363: one only the flow put there is not drive's to start, so the page never says that it is.
    const counts = personsNow(m.read?.current ?? null, m.read?.pins ?? {}, m.settings?.alone ?? null).has(x.ref);
    const starts = counts ? "not started yet: a person, its automation or drive starts it" : "not started yet: a person or its automation starts it; drive leaves it until it is pinned to Now, or moved into it from another lane";
    return `${it?.blockers.length > 0 ? "once what blocks it closes" : starts}${drive}`;
  }
  const forecast = it?.forecast ? `from ${it.forecast.start}, ${it.forecast.days} day${it.forecast.days === 1 ? "" : "s"}, the flow's forecast; ` : "";
  const flows = Array.isArray(m.settings?.alone) && m.settings.alone.includes("into-now");
  return `${forecast}once it is in Now: ${flows ? "a person or the flow's own update moves it there, and drive starts none the flow put there" : "a person moves it there, and the flow only asks to"}`;
}

/** A request on the item that waits for a person, with what the project's council made of it; null where none does. */
function requestLine(x) {
  const m = x.m;
  const requests = Array.isArray(m.proposal?.requests) ? m.proposal.requests : [];
  const n = requests.findIndex((r) => r?.ref === x.ref && r.kind !== "goals");
  if (n < 0) return null;
  const r = requests[n];
  const council = m.councils?.rows?.[n] ?? null;
  // The flow's reason is the item's own, under Why there; one a member of the council flagged has the flag's triangle (#1242).
  // In the reader's words, as the tab's Waiting for you: a viewer reads that it waits for a person, and answers nothing.
  return say(m.operator ? "Waits for you:" : "Waits for a person:", html`${councilFlagged(council) ? html`${itemMark({ flagged: true })} ` : null}${askWords(m, r)}; ${whyWaits(r, m.settings, m.you)}.${councilLine(m, council)}${council === null ? " " : " · "}<a class="link" href="${`${hrefOf("project-roadmap", { id: m.id })}#p-wrm-waiting`}">${m.operator ? "Answer it on the roadmap" : "See it on the roadmap"}</a>`);
}

/**
 * Issue #1363, the carry-over's last part: where the project's council has roadmap in its mandate it advises, or records what
 * it would choose, and a person settles each request, also where the council decides others (issue #1241: a roadmap's request
 * has no item whose state it could check, and what it moves starts runs nobody asked for). Nothing where it has no say here.
 */
function councilTile(m) {
  const c = m.project?.council;
  const classes = Array.isArray(c?.mandate?.classes) ? c.mandate.classes : [];
  if (!c || c.mode === "off" || !classes.includes("roadmap")) return null;
  const does = c.mode === "advise" ? "advises on a request here" : "only records what it would choose on a request here";
  return html`<article class="stt">${ui.mark()}<div><b>${m.operator ? W.councilTile : W.councilTileViewer}</b><p>${`${m.id}'s council has roadmap in its mandate and ${does}. No council settles one, also where it decides other requests: a person does.`}</p></div></article>`;
}

/** The Move menu: to the top, to the bottom and to each other lane, each the tab's `roadmap-move`, previewed and confirmed. */
function moveFold(x) {
  const m = x.m;
  const go = (label, fields) => ui.actForm({ action: "roadmap-move", hidden: [["project", m.id], ["ref", x.ref], ...fields], label, kind: ["sm"] });
  const buttons = [
    x.at > 0 ? go("To the top", [["lane", x.lane], ["position", "1"]]) : null,
    x.at >= 0 && x.at < x.whole.length - 1 ? go("To the bottom", [["lane", x.lane], ["position", String(x.whole.length)]]) : null,
    ...ROADMAP_LANE_ORDER.filter((l) => l !== x.lane).map((l) => go(`To ${laneLabel(l)}`, [["lane", l]])),
  ].filter(Boolean);
  return opens("Move", html`<div class="tk__acts">${buttons}</div>`);
}

/** Add it to a lane, for an item the last read holds open and no lane holds: `roadmap-move`, previewed and confirmed. */
const addButtons = (x) => html`<div class="tk__acts">${["now", "next", "later"].map((lane) => ui.actForm({ action: "roadmap-move", hidden: [["project", x.m.id], ["ref", x.ref], ["lane", lane]], label: `Add to ${laneLabel(lane)}`, kind: ["sm"], icon: "plus" }))}</div>`;

/** What was asked of the host that keeps the roadmap about this item: being added, added with its Undo, or why not. */
const asksOf = (x) => asksHtml({ ...x.m, asks: x.m.asks.filter((a) => a.ref === x.ref || a.result?.ref === x.ref) });

/** Whether the page has an item to say anything of: its project and roadmap read, and the item one of its own. */
const drawn = (x) => x.m.s !== null && x.m.projects !== null && x.m.project !== null && !x.m.unreadable && x.member !== null && x.m.roadmap !== null;

/** The three lanes as small boxes, one a task, this one dark; and in words how full each is and where this one stands. */
function lanesHtml(x) {
  const m = x.m;
  const limit = Number.isSafeInteger(m.settings?.nowLimit) ? m.settings.nowLimit : null;
  const lane = (l) => {
    const n = (m.roadmap.lanes?.[l] ?? []).length, mine = l === x.lane;
    // A lane longer than its boxes keeps this one among them, at its end.
    const at = mine ? Math.min(x.at, LANE_BOXES - 1) : -1;
    const words = mine ? `${ordinal(x.at + 1)} of ${n}` : l === "now" && limit !== null ? `${n} of ${limit}${n >= limit ? ", full" : ""}` : String(n);
    return html`<li${mine ? html` class="rli-me"` : null}><b>${laneLabel(l)}</b><span aria-hidden="true">${Array.from({ length: Math.min(n, LANE_BOXES) }, (_, i) => (i === at ? html`<i class="rli-on"></i>` : html`<i></i>`))}</span><small>${words}</small></li>`;
  };
  return html`<ol class="rli">${["now", "next", "later"].map(lane)}</ol>`;
}

/**
 * `p-wric-where`: the lanes with this one dark, the flow's reason (an operator's), what holds it, a request on it that waits, and Move and
 * Pin here. An item closed in the last 14 days says how and when; one no lane holds has its Add to a lane, or the Add box with its reference
 * where the last read does not hold it. What could not be read, or is not there, is said here and nothing else of the page is drawn.
 */
export function roadmapItemWhere(view) {
  const x = roadmapItemModel(view);
  const m = x.m;
  if (m.s === null) return card({ title: W.onTitle, body: html`<p class="note">${snapshotMissingText(view)}</p>` });
  if (m.projects === null) return card({ title: W.onTitle, body: say("The projects file could not be read.", "Which project this is, and its roadmap, are projects.json's; look at it on the Settings tab.") });
  if (m.project === null) return card({ title: W.onTitle, body: say(`No project ${m.id}.`, html`projects.json names no project ${m.id}. <a class="link" href="${hrefOf("projects")}">See every project</a>.`) });
  if (m.unreadable) return card({ title: W.onTitle, body: say("The roadmap could not be read.", "The deployment's Valkey did not answer; where this item stands is not known. Reload in a moment.") });
  if (x.member === null) return card({ title: W.onTitle, body: say(W.notMember, html`<span class="code">${x.ref}</span> is in none of ${m.id}'s repositories, so its roadmap cannot hold it. <a class="link" href="${hrefOf("project-roadmap", { id: m.id })}">Open ${m.id}'s roadmap</a>.`) });
  if (m.roadmap === null) return card({ title: W.onTitle, body: say(W.noRoadmap, m.settings === null || m.settings.mode === "off" ? `${m.id} keeps no roadmap: an operator turns it on under How this roadmap is kept.` : "Its lanes appear after the first update is kept.") });
  if (x.lane === null && x.done !== null) {
    const d = x.done, word = DONE_WORDS[d.reason] ?? "closed";
    return card({ title: W.onTitle, body: html`<p class="kn-w">${ui.badge(d.reason === "not-planned" ? "idle" : "ok", word, { icon: d.reason === "not-planned" ? "cancel" : "done" })} ${exactTimeHtml(d.closedAt)}. ${d.from === "lane" ? html`It was on the roadmap from ${exactTimeHtml(d.began)}.` : "It was not on the roadmap before it closed."}</p>` });
  }
  if (x.lane === null) {
    const open = x.fact !== null;
    const body = open ? say(W.notOn, "It is open in the last read of the forge, and no lane holds it.") : say(W.notRead, m.facts === null ? "The forge has not been read yet." : "It may be new since that read, closed, or past a read that stopped short: add it by its reference, and the host that keeps the roadmap reads it first.");
    const acts = !m.act ? null : open ? addButtons(x) : addForm(m, { item: x.ref, prefix: "wri-add" });
    return card({ title: W.onTitle, body: html`${lanesHtml(x)}${body}${acts}${m.act ? asksOf(x) : null}` });
  }
  const it = x.item;
  const pinned = Object.hasOwn(m.pins, x.ref);
  const why = m.operator && typeof it?.why === "string" && it.why.trim() !== "" ? html`<p class="kn-w"><b>Why there:</b> ${it.why}</p>` : null;
  // Not planned is no lane of the drawing: that it stands there, and its place, is said instead.
  const apart = x.lane === "notPlanned" ? html`<p class="kn-w">It is Not planned, ${ordinal(x.at + 1)} of ${x.whole.length}.</p>` : null;
  const closed = it?.closed ? html`<p class="kn-w">It is closed on the forge, and leaves the roadmap at the next update.</p>` : null;
  const marks = it ? html`<div class="tk__acts">${laneBadge(it, x.card)}${itemTags(m, it)}</div>` : null;
  const asked = requestLine(x);
  const places = m.act && !it?.closed ? html`${moveFold(x)}${ui.actForm({ action: pinned ? "roadmap-unpin" : "roadmap-pin", hidden: [["project", m.id], ["ref", x.ref]], label: pinned ? "Unpin" : "Pin here", kind: ["sm"], icon: "flag" })}` : null;
  // Issue #1724: Start it stands beside them on one that is planned and that nothing started, with what takes it, or why nothing does.
  const start = it?.closed ? null : startBody(view, view.data?.roadmapItem?.start, x.ref.toLowerCase(), { stands: false, out: places });
  const acts = start ?? (places === null ? null : html`<div class="tk__acts">${places}</div>`);
  return card({ title: W.onTitle, body: html`${lanesHtml(x)}${apart}${why}${closed}${marks}${asked === null ? null : html`<div data-ask>${asked}</div>`}${acts}` });
}

/** Where the item stands, in words: its place, who put it there and when, its pin, when it starts, what was spent, and the council's part. */
function factsBody(x) {
  const m = x.m;
  const pinned = Object.hasOwn(m.pins, x.ref) ? `yes, to ${laneLabel(m.pins[x.ref])}, by ${m.operator ? "you" : "a person"}` : "no";
  const holds = x.item ? holdWords(m, x.item) : [];
  const why = m.operator && typeof x.item?.why === "string" ? x.item.why : null;
  const rows = [
    ["Lane", `${laneLabel(x.lane)}, ${ordinal(x.at + 1)} of ${x.whole.length}`],
    why === null ? null : ["Why there", `the flow's reason: ${why}`],
    ["Put there", putThere(x) ?? `not in the log's newest ${ROADMAP_ITEM_LOG_ROWS} rows`],
    ["Pinned", pinned],
    ["Starts", startsWords(x)],
    ["What holds it", holds.length === 0 ? "nothing" : html`${holds.map((f, i) => html`${i > 0 ? "; " : ""}${f}`)}`],
  ];
  return html`${props(rows)}${councilTile(m)}${note(W.pinNote(m.you))}`;
}

// ---- its parent and parts ---------------------------------------------------------------------------------------------------

/** The icon of a part's line: done, being worked, open, or not read. */
function partIcon(x, r) {
  if (x.doneOf.has(r)) return "done";
  const lane = x.laneOf(r);
  const it = lane === null ? null : x.m.lanes[lane].find((i) => i.ref === r);
  if (it?.status?.running?.length > 0) return "running";
  return x.factOf.has(r) ? "hourglass" : "info";
}

/** How many of a parent's parts are closed, where every one can be told; else how many the last read holds open. */
function partsCount(x, children) {
  const open = children.filter((c) => x.factOf.has(c)).length;
  const told = x.m.complete && children.every((c) => x.factOf.has(c) || x.doneOf.has(c) || x.projectOf(c) === x.m.id);
  return told ? `${children.length - open} of ${children.length} part${children.length === 1 ? "" : "s"} closed` : `${open} of ${children.length} part${children.length === 1 ? "" : "s"} open in the last read`;
}

/** One part's line: its reference, its title for an operator, and where it stands; this item says so. */
function partRow(x, r) {
  const title = titleOf(x, r);
  return nextRow(partIcon(x, r), html`${refLink(x, r)}${title === null ? null : html` ${title}`}`, r === x.ref ? "this item" : stateOf(x, r));
}

/** The parent and the parts a forge gave of the item, and which of the two lists the page leads with: its parent's, or its own. */
function partsOf(x) {
  const strs = (list) => (Array.isArray(list) ? list.filter((c) => typeof c === "string") : []);
  const parent = typeof x.fact?.parent === "string" ? x.fact.parent : null;
  const parentFact = parent === null ? null : x.factOf.get(parent) ?? null;
  return { parent, parentFact, siblings: strs(parentFact?.children), own: strs(x.fact?.children) };
}

/** A list of parts drawn: a mark each, green where it is closed, and how many are. Where one cannot be told, the count alone, in words. */
function partDots(x, children) {
  const words = partsCount(x, children);
  if (!/closed$/.test(words) || children.length > PART_DOTS) return html`<p class="ptd"><b>${words}</b></p>`;
  const done = children.filter((c) => !x.factOf.has(c)).length;
  return html`<p class="ptd"><span aria-hidden="true">${children.map((_, i) => (i < done ? html`<i class="on"></i>` : html`<i></i>`))}</span><b>${words}</b></p>`;
}

/** Whether a part is closed: it was closed in the last days, or a read that was whole holds it no more. */
const closedHere = (x, r) => x.doneOf.has(r) || (x.m.complete && !x.factOf.has(r) && x.projectOf(r) === x.m.id);
/** A part's line in the calm card: by its title, with where it stands. */
const partLine = (x, r) => ({ mark: closedHere(x, r) ? "done" : partIcon(x, r), title: nameOf(x, r), small: r === x.ref ? "this one" : closedHere(x, r) && !x.doneOf.has(r) ? "closed" : stateOf(x, r), href: x.projectOf(r) === null ? null : roadmapItemHref(x.projectOf(r), r) });

/**
 * `p-wric-parts`: the task it is a part of with the other parts of it, or its own parts, as its forge gives them (#1301, #1274), each with
 * where it stands. Not drawn where it has neither; which forge says so, and how surely, is under The rest of it.
 */
export function roadmapItemParts(view) {
  const x = roadmapItemModel(view);
  if (!drawn(x) || x.fact === null) return null;
  const { parent, parentFact, siblings, own } = partsOf(x);
  if (parent === null && own.length === 0) return null;
  const list = (children) => html`${partDots(x, children)}${ui.lineList(inFront(x, children).slice(0, PART_ROWS).map((r) => partLine(x, r)))}${children.length > PART_ROWS ? note(`and ${children.length - PART_ROWS} more, under ${W.readTitle}`) : null}`;
  const ofParent = parent === null ? null : siblings.length > 0 ? list(siblings) : note(parentFact === null ? `${stateOf(x, parent)}, so its other parts are not known.` : "Its other parts are not in the last read.");
  const ofOwn = own.length === 0 ? null : html`${parent === null ? null : html`<h3 class="wf-h3">Its own parts</h3>`}${list(own)}`;
  return card({ title: parent === null ? W.partsTitle : `A part of ${nameOf(x, parent)}`, body: html`${ofParent}${ofOwn}` });
}

/** Parts in the order a person asks for them: this item, what is worked on or open, then what is closed. */
const inFront = (x, children) => children.map((r, i) => [r, r === x.ref ? 0 : closedHere(x, r) ? 2 : 1, i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([r]) => r);

/** Where its parts are read: its forge's word, and every parent and part it gave, whole. */
function partsBody(x) {
  const forge = x.ref.split(":")[0];
  const said = note(ROADMAP_PARTS_FORGES[forge] ?? "Its forge gives no parent or parts here.");
  if (x.fact === null) return html`${note(x.done !== null ? "It is closed, so the last read of its forge holds it no more, nor its parent and parts." : "The last read of its forge does not hold it, so its parent and parts are not known.")}${said}`;
  const { parent, parentFact, siblings, own } = partsOf(x);
  const lines = [];
  if (parent !== null) {
    const title = titleOf(x, parent);
    lines.push(nextRow("flag", html`Parent: ${refLink(x, parent)}${title === null ? null : html` ${title}`}`, parentFact === null ? stateOf(x, parent) : `${partsCount(x, siblings)}; ${stateOf(x, parent)}`));
    for (const r of siblings.slice(0, ROADMAP_ITEM_ROWS)) lines.push(partRow(x, r));
  }
  const ownList = own.length === 0 ? null : html`<h3 class="wf-h3">Its own parts, ${partsCount(x, own)}</h3><ul class="wf-next">${own.slice(0, ROADMAP_ITEM_ROWS).map((r) => partRow(x, r))}</ul>`;
  const more = Math.max(0, siblings.length - ROADMAP_ITEM_ROWS) + Math.max(0, own.length - ROADMAP_ITEM_ROWS);
  const none = parent === null && own.length === 0 && forge !== "forgejo" ? note("No parent and no parts on its forge.") : null;
  return html`${lines.length === 0 ? null : html`<ul class="wf-next">${lines}</ul>`}${ownList}${more > 0 ? note(`and ${more} more, which its forge holds`) : null}${none}${said}`;
}

// ---- what it waits on -------------------------------------------------------------------------------------------------------

/** What the item waits on and what waits on it, each with who says so: the flow's order, or a link on its forge. */
function linksOf(x) {
  const refs = (list) => (Array.isArray(list) ? list.filter((r) => typeof r === "string") : []);
  const after = x.item ? x.item.dependsOn : refs(x.m.roadmap?.dependsOn?.[x.ref]);
  const before = x.item ? x.item.neededBy : [];
  const flow = "the flow's order", forge = "the forge's link";
  return {
    before: [...refs(x.fact?.blockedBy).map((r) => ["Blocked by", r, forge]), ...after.map((r) => ["Comes after", r, flow])],
    after: [...refs(x.fact?.blocks).map((r) => ["Holds up", r, forge]), ...before.map((r) => ["Comes before", r, flow])],
  };
}

/** What the last read cannot say of its links, or nothing: never drawn as no link at all. */
const linksUnread = (x) => [
  x.fact === null ? "The last read of its forge does not hold it, so what the forge links it to is not known." : null,
  x.fact?.linksUnread === true ? "Its \"blocked by\" links could not be read whole at the last read, so one may be missing." : null,
].filter(Boolean);

/**
 * `p-wric-chain`: the tasks before it, this one dark, and the tasks after it, each opening on its own page: what the flow's order and its
 * forge's links say, across repositories and projects. A task both name stands once.
 */
export function roadmapItemChain(view) {
  const x = roadmapItemModel(view);
  if (!drawn(x) || x.done !== null) return null;
  const links = linksOf(x);
  const once = (list) => [...new Set(list.map(([, r]) => r))];
  const [before, after] = [once(links.before), once(links.after)];
  const box = (r) => { const project = x.projectOf(r), inner = html`<b>${nameOf(x, r)}</b><small>${stateOf(x, r)}</small>`; return project === null ? html`<a>${inner}</a>` : html`<a href="${roadmapItemHref(project, r)}">${inner}</a>`; };
  const side = (refs) => (refs.length === 0 ? null : html`<li>${refs.slice(0, CHAIN_ROWS).map(box)}${refs.length > CHAIN_ROWS ? html`<small>and ${refs.length - CHAIN_ROWS} more</small>` : null}</li>`);
  const end = html`<a class="link" href="${hrefOf("project-roadmap", { id: x.m.id, view: "timeline" })}">Timeline</a>`;
  const said = linksUnread(x).map(note);
  if (before.length === 0 && after.length === 0) return card({ title: W.chainTitle, end, body: html`${said.length > 0 ? said : note(W.depsNone)}` });
  const row = [side(before), html`<li class="chn-me"><a aria-current="page"><b>${nameOf(x, x.ref)}</b><small>this one</small></a></li>`, side(after)];
  return card({ title: W.chainTitle, end, body: html`<ol class="chn">${row}</ol>${said}` });
}

/** Every link of the item, a line each, with where the other stands and who says so. */
function linksBody(x) {
  const links = linksOf(x);
  const all = [...links.before, ...links.after];
  const line = ([verb, r, source]) => { const title = titleOf(x, r); return nextRow("chain", html`${verb} ${refLink(x, r)}`, html`${title === null ? null : html`${title}, `}${stateOf(x, r)}: ${source}`); };
  if (all.length === 0) return html`${linksUnread(x).length > 0 ? null : note(W.depsNone)}${linksUnread(x).map(note)}`;
  return html`<ul class="wf-next">${all.slice(0, ROADMAP_ITEM_ROWS * 2).map(line)}</ul>${all.length > ROADMAP_ITEM_ROWS * 2 ? note(`and ${all.length - ROADMAP_ITEM_ROWS * 2} more`) : null}${linksUnread(x).map(note)}${note(W.depsNote)}`;
}

// ---- what it may cost -------------------------------------------------------------------------------------------------------

/** Why the measured cost is not known, in Budget split's words for a null block, or why the snapshot gave nothing. */
function costWhy(x) {
  const ev = x.cost;
  if (ev === null || ev === undefined) return "no portfolio snapshot has measured it";
  if (ev.newer) return "measured by a newer pi-dispatch";
  if (ev.corrupt || ev.unread) return "the last snapshot could not be read";
  const row = ev.projects?.[x.m.id] ?? null;
  if (row === null) return "the last snapshot did not hold this project";
  return Object.hasOwn(SPLIT_EVIDENCE_WHY_WORDS, row.itemCostWhy ?? "") ? SPLIT_EVIDENCE_WHY_WORDS[row.itemCostWhy] : "not measured";
}

/** What was spent on the item itself, from its work record: `[value, small]`. */
function soFar(x) {
  const w = x.work;
  if (w?.record) return [withCreditHtml(w.record.spentMicros, w.record.creditMicros), workSpentTail(w.record).trim()];
  if (w?.none) return [moneyHtml(0, { spent: true }), "pi-dispatch has run nothing on it"];
  if (w?.newer) return ["not known", "kept by a newer pi-dispatch"];
  return ["not known", "its work record could not be read"];
}

/** That it is worked now, or what a roadmap that is driven waits for, in one short sentence for the card; every condition is under Where it stands, in words. A person may start it before that (issue #1724). */
function startsShort(x) {
  if (x.done !== null || x.lane === null || x.lane === "notPlanned" || x.item?.closed) return null;
  if (x.lane !== "now") return "Nothing starts it by itself before it is in Now.";
  if (x.item?.status?.running?.length > 0) return "It is being worked now.";
  if (x.item?.blockers.length > 0) return "Nothing starts it by itself before what blocks it closes.";
  return null;
}

/**
 * `p-wric-cost`: what a task of this project takes and costs, measured from those it closed as done in the last 90 days (the median to the
 * 80th percentile, from the last portfolio snapshot, #1318), never a model's guess. Not known says why; and what was spent on this one.
 */
export function roadmapItemCost(view) {
  const x = roadmapItemModel(view);
  const m = x.m;
  if (!drawn(x)) return null;
  const ev = x.cost && !x.cost.newer && !x.cost.corrupt && !x.cost.unread ? x.cost : null;
  const c = ev?.projects?.[m.id]?.itemCost ?? null;
  const [spent, spentSmall] = soFar(x);
  const big = c === null ? html`<p class="sp-n"><span><b>Not known</b></span></p>` : html`<p class="sp-n"><span><b>${plural(c.medianDays, "day")}</b> of work</span><span><b>${moneyHtml(c.medianMicros)} to ${moneyHtml(c.p80Micros)}</b></span></p>`;
  const how = c === null ? note(`What a task here takes is ${costWhy(x) === "not measured" ? "not measured" : `not known: ${costWhy(x)}`}.`)
    : note(`As ${plural(c.items, "task")} of ${m.id} that closed in ${ITEM_COST_DAYS} days: half took that or less, 8 in 10 at most ${plural(c.p80Days, "day")}.${c.complete ? "" : ` ${W.costPart}`}`);
  const credit = c !== null && c.creditItems > 0 ? note(`${plural(c.creditItems, "more task")} used the credit a plan includes, so ${c.creditItems === 1 ? "it is" : "they are"} not in these numbers.`) : null;
  const starts = startsShort(x);
  return card({ title: W.costTitle, body: html`${big}${how}${credit}<p class="kn-w"><b>So far:</b> ${spent}, ${spentSmall}</p>${starts === null ? null : note(starts)}` });
}

// ---- its history ------------------------------------------------------------------------------------------------------------

/**
 * What became of a change the flow's update made or asked for, as the history says it to `who` ("you" for an operator, "a
 * person" for a viewer, as the tab's Waiting for you says it); nothing for one that applied.
 */
const historyOutcomes = (who) => ({
  request: `asked of ${who}: it was not the flow's to make alone`,
  proposed: `proposed, for ${who} to apply whole`,
  pinned: "not made: it is pinned",
  clamped: "not made: the update had moved as many items as it may",
});
const HISTORY_ICONS = Object.freeze({ request: "parked", proposed: "shield", pinned: "minus", clamped: "minus" });

/** A move as its history line names it: added to a lane, from a lane to a lane, or within one. */
function movedTitle(from, to, ask = null) {
  if (from === null || from === undefined) return ask === "make" ? `Made and added to ${laneLabel(to)}` : `Added to ${laneLabel(to)}`;
  if (from === to) return `Moved within ${laneLabel(to)}`;
  return `${laneLabel(from)} to ${laneLabel(to)}`;
}

/** Every change of the log to this item, newest first: `{ icon, title, extra, row }`. */
export function itemHistory(log, ref, { who = "you" } = {}) {
  const HISTORY_OUTCOMES = historyOutcomes(who);
  const rows = Array.isArray(log) ? log : [];
  const lines = [];
  // A proposal applied whole (`apply-proposal`, advise mode) names no item: its row holds counts alone. What it moved is the
  // proposal the newest row of proposed changes older than it holds, so that row's change of this item is the apply's,
  // made by whoever applied it, at its row's place in the history. `apply` the newest apply not yet matched, read newest first.
  let apply = null;
  rows.forEach((row, at) => {
    if (row?.kind === "apply-proposal") {
      apply = { row, at };
      return;
    }
    if ((row?.kind === "person-move" || row?.kind === "apply-request") && !(Array.isArray(row.changes) && row.changes.length > 1)) {
      if (row.ref === ref) lines.push({ at, icon: "info", title: movedTitle(row.from, row.to, row.ask ?? null), extra: row.kind === "apply-request" ? "a request applied" : null, row, from: row.from ?? null, to: row.to, placed: true, viaProposal: false });
      return;
    }
    const changes = Array.isArray(row?.changes) ? row.changes : [];
    const proposed = changes.some((c) => c?.outcome === "proposed");
    for (const c of changes) {
      if (c?.ref !== ref) continue;
      if (c.outcome === "proposed" && apply !== null) lines.push({ at: apply.at, icon: "info", title: movedTitle(c.from, c.to), extra: "the flow's proposal, applied whole", row: apply.row, from: c.from ?? null, to: c.to, placed: true, viaProposal: true });
      lines.push({ at, icon: HISTORY_ICONS[c.outcome] ?? "info", title: movedTitle(c.from, c.to), extra: HISTORY_OUTCOMES[c.outcome] ?? null, row, from: c.from ?? null, to: c.to, placed: c.outcome === "applied", viaProposal: false });
    }
    // That proposal is the one the apply took; an older one was another apply's, or none's.
    if (proposed) apply = null;
  });
  // Newest first, each at the row it is of (an apply's line at its own row, above the proposal it took).
  return lines.map((l, n) => [l, n]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(([l]) => l);
}

/** Who made a change, short: the flow's update opens its run, whose id is no word of the page. */
function byWhom(row) {
  const w = row?.writer;
  const who = updateCommand(w) === null ? html`The flow's update` : html`The command ${updateCommand(w)}`;
  return w?.kind === "roadmap-job" ? (typeof w.jobId === "string" ? html`<a class="link" href="${hrefOf("run", { id: w.jobId })}">${who}</a>` : who) : html`By ${writerText(row)}`;
}
/** One change as a line of the story: what moved, when, by whom, and what became of it. */
const changeLine = (now) => (l) => ({ at: clockHtml(Date.parse(l.row?.at ?? ""), now), kind: l.icon === "parked" ? "you" : l.icon === "info" ? "flag" : l.icon, title: l.title, text: html`${byWhom(l.row)}${l.extra === null ? null : `: ${l.extra}`}` });
const changesOf = (x) => itemHistory(x.m.log, x.ref, { who: x.m.operator ? "you" : "a person" });

/** `p-wric-way`: the newest changes of the item, by whom and when, and what the flow asked or was refused, from the roadmap's log. */
export function roadmapItemWay(view) {
  const x = roadmapItemModel(view);
  if (!drawn(x)) return null;
  const lines = changesOf(x);
  if (lines.length === 0) return card({ title: W.wayTitle, body: note(W.historyNone) });
  return card({ title: W.wayTitle, body: html`${ui.story(lines.slice(0, WAY_ROWS).map(changeLine(x.m.now)))}${lines.length > WAY_ROWS ? html`<p><a class="cl-more" href="#${ITEM_CHANGES_ID}">${lines.length - WAY_ROWS} older</a></p>` : null}` });
}

// ---- not on the roadmap -----------------------------------------------------------------------------------------------------

/**
 * The project's open work that no lane holds, each with when it last changed under it and, for an operator, Add to a lane (its own page, where
 * it is added to Now, Next or Later); then Add by reference and Make a new item, the tab's own forms, and what was asked of the host that
 * keeps the roadmap with its answers and their Undo.
 */
function offBody(x, off) {
  const m = x.m;
  const rows = off.slice(0, ROADMAP_ITEM_ROWS).map((i) => {
    const title = titleOf(x, i.ref);
    const add = m.act ? html`<td>${ui.btn({ kind: ["sm"], label: "Add to a lane", icon: "plus", href: roadmapItemHref(m.id, i.ref) })}</td>` : null;
    // When it last changed stands under it: the read keeps no day an item was opened, which the card's Open column would say.
    const changed = html`<span class="reason">${i.kind === "pr" ? (i.draft === true ? "a draft pull request, " : "a pull request, ") : null}changed ${Number.isFinite(i.updatedAt) ? timeHtml(i.updatedAt, m.now) : "when is not known"}</span>`;
    return html`<tr><td>${refLink(x, i.ref)}${title === null ? null : html` ${title}`}${changed}</td>${add}</tr>`;
  });
  const table = rows.length === 0 ? note(m.facts === null ? W.offUnread : W.offNone) : html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Task</th>${m.act ? html`<th scope="col"><span class="sr">Add it</span></th>` : null}</tr></thead><tbody>${rows}</tbody></table></div>${off.length > ROADMAP_ITEM_ROWS ? note(`and ${off.length - ROADMAP_ITEM_ROWS} more, under Not on the roadmap on ${m.id}'s roadmap`) : null}`;
  if (!m.act) return table;
  // Its preview says the rest; the page says its first sentence, in a line a card holds.
  const azure = m.members.some((r) => r.startsWith("azure:")) ? note(`${ITEM_MAKE_AZURE_UNTESTED.split(". ")[0]}.`) : null;
  const forms = html`<div class="wf-stack">${fold("Add by reference", "#n or its address", addForm(m))}${makeHtml(m, { sub: "on the forge" })}${azure}</div>`;
  return html`${table}${forms}${note(W.makeNote)}`;
}

/** The flow's update that moved the item last: the kept last update where it was that one, else its run. */
function updateLine(x) {
  const row = changesOf(x).find((l) => l.placed && l.row?.writer?.kind === "roadmap-job" && typeof l.row.writer.jobId === "string")?.row ?? null;
  if (row === null) return null;
  const last = x.m.last?.jobId === row.writer.jobId;
  return { icon: "rerun", title: W.updateTitle, small: clockHtml(Date.parse(row.at ?? ""), x.m.now), href: last ? hrefOf("project-roadmap-update", { id: x.m.id }) : hrefOf("run", { id: row.writer.jobId }) };
}

/** The ids of the folds a link opens (script.mjs, `openNamedFold`). */
export const ITEM_FACTS_ID = "wri-facts";
export const ITEM_LINKS_ID = "wri-links";
export const ITEM_PARTS_ID = "wri-parts";
export const ITEM_CHANGES_ID = "wri-changes";
export const ITEM_OFF_ID = "wri-off";

/** `p-wric-rest`: the project's work on no lane, the update that moved it, and every fact, link, part and change of it in words. */
export function roadmapItemRest(view) {
  const x = roadmapItemModel(view);
  if (!drawn(x)) return null;
  const off = x.m.notOn.filter((i) => i.ref !== x.ref), changes = changesOf(x), links = linksOf(x);
  const count = links.before.length + links.after.length;
  const forge = x.ref.split(":")[0];
  // What was asked for another task stands open: a press reloads the page, and its answer is never behind a closed line.
  const asked = x.m.act ? asksHtml({ ...x.m, asks: x.m.asks.filter((a) => a.ref !== x.ref && a.result?.ref !== x.ref) }) : null;
  return card({
    title: ui.REST_TITLE,
    body: html`${ui.ways([
      { icon: "plus", title: W.offTitle, small: x.m.facts === null ? "not read yet" : `${plural(off.length, "task")} of ${x.m.id}`, id: ITEM_OFF_ID, body: offBody(x, off) },
      updateLine(x),
      x.lane === null ? null : { icon: "info", title: W.factsTitle, small: "who put it there, its pin, when it starts", id: ITEM_FACTS_ID, body: factsBody(x) },
      { icon: "chain", title: W.linksTitle, small: count === 0 ? "none" : plural(count, "link"), id: ITEM_LINKS_ID, body: linksBody(x) },
      { icon: "issue", title: W.readTitle, small: forge === "forgejo" ? "its forge keeps none" : "the issues on its forge", id: ITEM_PARTS_ID, body: partsBody(x) },
      changes.length === 0 ? null : { icon: "clock", title: W.changesTitle, small: String(changes.length), id: ITEM_CHANGES_ID, body: html`${ui.story(changes.slice(0, ROADMAP_ITEM_ROWS).map(changeLine(x.m.now)))}${changes.length > ROADMAP_ITEM_ROWS ? note(`and ${changes.length - ROADMAP_ITEM_ROWS} older`) : null}${note(W.historyNote)}` },
    ])}${asked}`,
  });
}
