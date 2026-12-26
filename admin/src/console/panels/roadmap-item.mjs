/**
 * One item of a project's roadmap as the WorkRoadmapItem card draws it (issue #1363, `/projects/<id>/roadmap/<item>`): where it
 * stands on the roadmap and why, its Move and Pin, its parent and parts as its forge gives them, what it waits on and what
 * waits on it, what it may cost, its history, and the project's work that is on no lane. Every read is the Roadmap tab's
 * (`roadmap.mjs`'s model over the same roadmap read, its log read whole) and two of the item's own: its work record (#1309),
 * for what was spent on it, and its project's measured item cost from the last portfolio snapshot (#1318, `alloc:snapshot`,
 * Budget split's reader). Every write is the tab's own action (`roadmap-actions.mjs`): a move, a pin, an add and a make each
 * keep their preview, their Confirm, their Undo and their audit row. On this page each is previewed in the slot and
 * confirmed there, as every write outside a board is; the board's moves at once stay the lanes'.
 *
 * WHO SEES WHAT, as on the tab: an operator reads the item's title where pi-dispatch worked on it, the flow's reason and what
 * the project's council made of a request on it in its words; a viewer reads references, lanes, statuses and pi-dispatch's
 * facts. Forms are drawn for an operator on a console that takes changes.
 *
 * THE THREE MARKS (the old RoadmapPage card's, which the tab's lanes draw too): a title in bold is the issue's (the head's),
 * a line with the pencil is the flow's reason, a line with the shield is pi-dispatch's facts.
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
import { dayText, exactTimeHtml, moneyHtml, plural, snapshotMissingText, timeHtml, withCreditHtml } from "./common.mjs";
import { SPLIT_EVIDENCE_WHY_WORDS } from "./spend.mjs";
import { DONE_WORDS, ROADMAP_LANE_LABELS, ROADMAP_LANE_ORDER, roadmapModel, writerText } from "./roadmap.mjs";
import { addForm, askWords, asksHtml, councilLine, holdWords, itemTags, laneBadge, makeHtml, roadmapItemHref, whyWaits, workOf } from "./roadmap-tab.mjs";

/** The page's own words, exported for the ledger and the tests. */
export const ROADMAP_ITEM_WORDS = Object.freeze({
  onTitle: "On the roadmap",
  partsTitle: "Its parent and parts",
  depsTitle: "What it waits on, and what waits on it",
  costTitle: "What it may cost",
  historyTitle: "Its history",
  offTitle: "Not on the roadmap",
  openTask: "Open the task",
  pinNote: (you) => `A pin keeps an item where ${you} put it: no update of the flow moves a pinned item.`,
  councilTile: "Yours to settle",
  councilTileViewer: "A person's to settle",
  depsNote: "From the forge solid, from the roadmap dashed, as on the Timeline.",
  depsNone: "Nothing it waits on, and nothing waits on it.",
  costNote: "Measured from closed items, never a model's guess.",
  costPart: "In part: some of those days, or of their runs, were not read.",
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
/** The most lines a list of this page draws: a parent of many parts or a long history says the rest in a count. */
export const ROADMAP_ITEM_ROWS = 20;

const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const card = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const say = (bold, text = null) => html`<p class="wf-say"><span>${bold === null ? null : html`<b>${bold}</b> `}${text}</span></p>`;
const note = (text) => html`<p class="wf-sys__l">${text}</p>`;
const props = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>`;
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
 * that `p-wri-off` lists. From the roadmap read alone, before the page is drawn; at most a few hundred, each a reference.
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

/** The page's heading: the item short, and its title for an operator where pi-dispatch worked on it. */
export function roadmapItemTitle(view) {
  const x = roadmapItemModel(view);
  if (x.ref === null) return "Roadmap item";
  const title = titleOf(x, x.ref);
  return title === null ? x.m.short(x.ref) : `${x.m.short(x.ref)} ${title}`;
}

/** The crumb the page ends in: the item short. */
export const roadmapItemCrumb = (view) => {
  const x = roadmapItemModel(view);
  return x.ref === null ? "Item" : x.m.short(x.ref);
};

/** Under the heading: the project's tag, and whether the item is on its roadmap (the card's line). */
export function roadmapItemHeadline(view) {
  const x = roadmapItemModel(view);
  if (x.m.project === null) return null;
  return html`<span class="wf-ptag">${x.m.id}</span> ${x.lane === null ? "not" : html`in ${laneLabel(x.lane)}`} on ${x.m.id}'s roadmap`;
}

/** Open the task, at the head's end: the item's own task page, for every role, where the item is a forge's. */
export function roadmapItemHeadEnd(view) {
  const x = roadmapItemModel(view);
  const task = typeof x.ref === "string" ? x.ref.toLowerCase() : null;
  if (task === null || !WORK_FORGE_ITEM_RE.test(task)) return null;
  return ui.btn({ kind: ["sm"], label: W.openTask, icon: "chev-r", href: hrefOf("task", { item: task }) });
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
  if (w?.kind === "roadmap-job") return html`the flow's update${typeof w.jobId === "string" ? html`, run <a class="link code" href="${hrefOf("run", { id: w.jobId })}">${w.jobId}</a>` : null}`;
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
  const go = (label, fields) => ui.actForm({ action: "roadmap-move", hidden: [["project", m.id], ["ref", x.ref], ...fields], label, kind: ["sm", "ghost"] });
  const buttons = [
    x.at > 0 ? go("To the top", [["lane", x.lane], ["position", "1"]]) : null,
    x.at >= 0 && x.at < x.whole.length - 1 ? go("To the bottom", [["lane", x.lane], ["position", String(x.whole.length)]]) : null,
    ...ROADMAP_LANE_ORDER.filter((l) => l !== x.lane).map((l) => go(`To ${laneLabel(l)}`, [["lane", l]])),
  ].filter(Boolean);
  return fold("Move", `from ${laneLabel(x.lane)}`, html`<div class="tk__acts">${buttons}</div>`);
}

/** Add it to a lane, for an item the last read holds open and no lane holds: `roadmap-move`, previewed and confirmed. */
const addButtons = (x) => html`<div class="tk__acts">${["now", "next", "later"].map((lane) => ui.actForm({ action: "roadmap-move", hidden: [["project", x.m.id], ["ref", x.ref], ["lane", lane]], label: `Add to ${laneLabel(lane)}`, kind: ["sm"], icon: "plus" }))}</div>`;

/** What was asked of the host that keeps the roadmap about this item: being added, added with its Undo, or why not. */
const asksOf = (x) => asksHtml({ ...x.m, asks: x.m.asks.filter((a) => a.ref === x.ref || a.result?.ref === x.ref) });

/**
 * `p-wri-item`: where the item stands on the roadmap: its lane and place, its badge and marks, the flow's reason (an
 * operator's), who put it there and when, its pin, what holds it, when it starts, a request on it that waits with what the
 * council made of it; Pin here or Unpin and its Move menu. An item closed in the last 14 days says how and when; one no lane
 * holds, its Add to a lane, or the Add box with its reference where the last read does not hold it.
 */
export function roadmapItemOn(view) {
  const x = roadmapItemModel(view);
  const m = x.m;
  if (m.s === null) return card({ title: W.onTitle, body: html`<p class="note">${snapshotMissingText(view)}</p>` });
  if (m.projects === null) return card({ title: W.onTitle, body: say("The projects file could not be read.", "Which project this is, and its roadmap, are projects.json's; look at it on the Settings tab.") });
  if (m.project === null) return card({ title: W.onTitle, body: say(`No project ${m.id}.`, html`projects.json names no project ${m.id}. <a class="link" href="${hrefOf("projects")}">See every project</a>.`) });
  if (m.unreadable) return card({ title: W.onTitle, body: say("The roadmap could not be read.", "The deployment's Valkey did not answer; where this item stands is not known. Reload in a moment.") });
  if (x.member === null) return card({ title: W.onTitle, body: say(W.notMember, html`<span class="code">${x.ref}</span> is in none of ${m.id}'s repositories, so its roadmap cannot hold it. <a class="link" href="${hrefOf("project-roadmap", { id: m.id })}">Open ${m.id}'s roadmap</a>.`) });
  if (m.roadmap === null) return card({ title: W.onTitle, body: say(W.noRoadmap, m.settings === null || m.settings.mode === "off" ? `${m.id} keeps no roadmap: an operator turns it on under How this roadmap is kept.` : "Its lanes appear after the first update is kept.") });
  const viewer = m.operator ? null : note("As a viewer: you see references, lanes, statuses and pi-dispatch's facts; titles and the flow's reasons are shown to operators.");
  if (x.lane === null && x.done !== null) {
    const d = x.done;
    return card({ title: W.onTitle, body: html`<div class="tk__acts">${ui.badge(d.reason === "not-planned" ? "idle" : "ok", DONE_WORDS[d.reason] ?? "closed", { icon: d.reason === "not-planned" ? "cancel" : "done" })}</div>${props([["Lane", "Done, in the last 14 days"], ["Closed", html`${DONE_WORDS[d.reason] ?? "closed"}, ${exactTimeHtml(d.closedAt)}`], ["On the roadmap", d.from === "lane" ? html`from ${exactTimeHtml(d.began)}` : "not before it closed"]])}${viewer}` });
  }
  if (x.lane === null) {
    const open = x.fact !== null;
    const body = open ? say(W.notOn, "It is open in the last read of the forge, and no lane holds it.") : say(W.notRead, m.facts === null ? "The forge has not been read yet." : "It may be new since that read, closed, or past a read that stopped short: add it by its reference, and the host that keeps the roadmap reads it first.");
    const acts = !m.act ? null : open ? addButtons(x) : addForm(m, { item: x.ref, prefix: "wri-add" });
    return card({ title: W.onTitle, body: html`${body}${acts}${m.act ? asksOf(x) : null}${viewer}` });
  }
  const it = x.item;
  const pinned = Object.hasOwn(m.pins, x.ref) ? `yes, to ${laneLabel(m.pins[x.ref])}, by ${m.operator ? "you" : "a person"}` : "no";
  const why = m.operator && typeof it?.why === "string" ? html`${ui.icon("edit", { size: "sm" })}<span class="sr">The flow's reason: </span>${it.why}` : null;
  const holds = it ? holdWords(m, it) : [];
  const spent = x.card?.spentMicros > 0 || x.card?.creditMicros > 0 ? html`${withCreditHtml(x.card.spentMicros, x.card.creditMicros)} spent` : null;
  const facts = [...holds, spent].filter((f) => f !== null);
  const rows = [
    ["Lane", `${laneLabel(x.lane)}, ${ordinal(x.at + 1)} of ${x.whole.length}${it?.closed ? ": closed on the forge, it leaves the roadmap at the next update" : ""}`],
    why === null ? null : ["Why there", why],
    ["Put there", putThere(x) ?? `not in the log's newest ${ROADMAP_ITEM_LOG_ROWS} rows`],
    ["Pinned", pinned],
    ["Starts", startsWords(x)],
    facts.length === 0 ? null : ["What holds it", html`${ui.icon("shield", { size: "sm" })}<span class="sr">pi-dispatch's facts: </span>${facts.map((f, i) => html`${i > 0 ? "; " : ""}${f}`)}`],
  ];
  const marks = it ? html`<div class="tk__acts">${laneBadge(it, x.card)}${itemTags(m, it)}</div>` : null;
  const acts = m.act && !it?.closed ? html`<div class="tk__acts">${ui.actForm({ action: Object.hasOwn(m.pins, x.ref) ? "roadmap-unpin" : "roadmap-pin", hidden: [["project", m.id], ["ref", x.ref]], label: Object.hasOwn(m.pins, x.ref) ? "Unpin" : "Pin here", kind: ["sm"], icon: "flag" })}</div>${moveFold(x)}` : null;
  const legend = html`<p class="rm-legend">${m.operator ? html`<span><b>Title</b>: from the issue</span><span>${ui.icon("edit", { size: "sm" })}the flow's reason</span>` : null}<span>${ui.icon("shield", { size: "sm" })}pi-dispatch's facts</span></p>`;
  return card({ title: W.onTitle, body: html`${marks}${props(rows)}${requestLine(x)}${councilTile(m)}${acts}${note(W.pinNote(m.you))}${legend}${viewer}` });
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

/**
 * `p-wri-parts`: the item's parent and its parent's parts, this item among them, and its own parts, as its forge gives them
 * (#1301, #1274), each with where it stands; and which forge says so, and how surely.
 */
export function roadmapItemParts(view) {
  const x = roadmapItemModel(view);
  const m = x.m;
  if (m.project === null || m.unreadable || x.member === null || m.roadmap === null) return null;
  const forge = x.ref.split(":")[0];
  const said = note(ROADMAP_PARTS_FORGES[forge] ?? "Its forge gives no parent or parts here.");
  if (x.fact === null) return card({ title: W.partsTitle, body: html`${note(x.done !== null ? "It is closed, so the last read of its forge holds it no more, nor its parent and parts." : "The last read of its forge does not hold it, so its parent and parts are not known.")}${said}` });
  const parent = typeof x.fact.parent === "string" ? x.fact.parent : null;
  const parentFact = parent === null ? null : x.factOf.get(parent) ?? null;
  const siblings = Array.isArray(parentFact?.children) ? parentFact.children.filter((c) => typeof c === "string") : [];
  const own = (Array.isArray(x.fact.children) ? x.fact.children : []).filter((c) => typeof c === "string");
  const lines = [];
  if (parent !== null) {
    const title = titleOf(x, parent);
    lines.push(nextRow("flag", html`Parent: ${refLink(x, parent)}${title === null ? null : html` ${title}`}`, parentFact === null ? stateOf(x, parent) : `${partsCount(x, siblings)}; ${stateOf(x, parent)}`));
    for (const r of siblings.slice(0, ROADMAP_ITEM_ROWS)) lines.push(partRow(x, r));
  }
  const ownList = own.length === 0 ? null : html`<h3 class="wf-h4">Its own parts, ${partsCount(x, own)}</h3><ul class="wf-next">${own.slice(0, ROADMAP_ITEM_ROWS).map((r) => partRow(x, r))}</ul>`;
  const more = Math.max(0, siblings.length - ROADMAP_ITEM_ROWS) + Math.max(0, own.length - ROADMAP_ITEM_ROWS);
  const none = parent === null && own.length === 0 && forge !== "forgejo" ? note("No parent and no parts on its forge.") : null;
  return card({ title: W.partsTitle, body: html`${lines.length === 0 ? null : html`<ul class="wf-next">${lines}</ul>`}${ownList}${more > 0 ? note(`and ${more} more, which its forge holds`) : null}${none}${said}` });
}

// ---- what it waits on -------------------------------------------------------------------------------------------------------

/**
 * `p-wri-deps`: what the item waits on (the flow's order, and what blocks it on the forge, across repositories and projects)
 * and what waits on it (what it blocks on the forge, and what comes after it in the flow's order), each with where it stands.
 */
export function roadmapItemDeps(view) {
  const x = roadmapItemModel(view);
  const m = x.m;
  if (m.project === null || m.unreadable || x.member === null || m.roadmap === null) return null;
  const refs = (list) => (Array.isArray(list) ? list.filter((r) => typeof r === "string") : []);
  const after = x.item ? x.item.dependsOn : refs(m.roadmap?.dependsOn?.[x.ref]);
  const before = x.item ? x.item.neededBy : [];
  const blockedBy = refs(x.fact?.blockedBy);
  const blocks = refs(x.fact?.blocks);
  const line = (verb, r, source) => {
    const title = titleOf(x, r);
    return nextRow("chain", html`${verb} ${refLink(x, r)}`, html`${title === null ? null : html`${title}, `}${stateOf(x, r)}: ${source}`);
  };
  const lines = [
    ...after.map((r) => line("Comes after", r, "the flow's order")),
    ...blockedBy.map((r) => line("Blocked by", r, "the forge's link")),
    ...blocks.map((r) => line("Holds up", r, "the forge's link")),
    ...before.map((r) => line("Comes before", r, "the flow's order")),
  ];
  const end = html`<a class="link" href="${hrefOf("project-roadmap", { id: m.id, view: "timeline" })}">Timeline</a>`;
  const unread = x.fact?.linksUnread === true ? note("Its \"blocked by\" links could not be read whole at the last read, so one may be missing.") : null;
  const unknown = x.fact === null ? note("The last read of its forge does not hold it, so what the forge links it to is not known.") : null;
  if (lines.length === 0) return card({ title: W.depsTitle, end, body: html`${note(W.depsNone)}${unknown}${unread}` });
  return card({ title: W.depsTitle, end, body: html`<ul class="wf-next">${lines.slice(0, ROADMAP_ITEM_ROWS * 2)}</ul>${lines.length > ROADMAP_ITEM_ROWS * 2 ? note(`and ${lines.length - ROADMAP_ITEM_ROWS * 2} more`) : null}${unknown}${unread}${note(W.depsNote)}` });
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

/**
 * `p-wri-cost`: what an item of this project may cost and take, measured from the items it closed as done in the last 90
 * days (the median to the 80th percentile, from the last portfolio snapshot, #1318), "in part" where some of those days or
 * runs were not read and "not known" with why where it measured none; and what was spent on this item so far.
 */
export function roadmapItemCost(view) {
  const x = roadmapItemModel(view);
  const m = x.m;
  if (m.project === null || m.unreadable || x.member === null) return null;
  const ev = x.cost && !x.cost.newer && !x.cost.corrupt && !x.cost.unread ? x.cost : null;
  const c = ev?.projects?.[m.id]?.itemCost ?? null;
  const stat = (label, value, small) => html`<div class="wf-stat"><span>${label}</span><b>${value}</b><small>${small}</small></div>`;
  const part = c?.complete === false ? ", in part" : "";
  const [spent, spentSmall] = soFar(x);
  const stats = html`<div class="wf-stats">${c === null ? html`${stat("Similar items", "not known", costWhy(x))}${stat("Days", "not known", costWhy(x))}` : html`${stat("Similar items", html`${moneyHtml(c.medianMicros)} to ${moneyHtml(c.p80Micros)}`, `${c.items} closed in ${ITEM_COST_DAYS} days${part}`)}${stat("Days", String(c.medianDays), `median, ${c.p80Days} at p80`)}`}${stat("So far", spent, spentSmall)}</div>`;
  const when = typeof ev?.at === "string" ? html`, ${timeHtml(Date.parse(ev.at), m.now)}` : null;
  const how = c === null ? null : html`${note(html`The median to the 80th percentile of ${m.id}'s items closed as done in ${ITEM_COST_DAYS} days, by the last portfolio snapshot${when}.`)}${c.creditItems > 0 ? note(`${plural(c.creditItems, "more item")} used the credit a plan includes, so ${c.creditItems === 1 ? "it is" : "they are"} not in these numbers.`) : null}${c.complete ? null : note(W.costPart)}`;
  return card({ title: W.costTitle, body: html`${stats}${how}${note(W.costNote)}` });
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
const HISTORY_ICONS = Object.freeze({ request: "parked", proposed: "shield", pinned: "failed", clamped: "failed" });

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

/** `p-wri-history`: each move of the item, by whom and when, and what the flow asked or was refused, from the roadmap's log. */
export function roadmapItemHistory(view) {
  const x = roadmapItemModel(view);
  const m = x.m;
  if (m.project === null || m.unreadable || x.member === null || m.roadmap === null) return null;
  const lines = itemHistory(m.log, x.ref, { who: m.operator ? "you" : "a person" });
  if (lines.length === 0) return card({ title: W.historyTitle, body: html`${note(W.historyNone)}${note(W.historyNote)}` });
  const rows = lines.slice(0, ROADMAP_ITEM_ROWS).map((l) => nextRow(l.icon, l.title, html`${exactTimeHtml(Date.parse(l.row?.at ?? ""))}, ${whoOf(l.row)}${l.extra === null ? null : `: ${l.extra}`}`));
  return card({ title: W.historyTitle, sub: String(lines.length), body: html`<ul class="wf-next">${rows}</ul>${lines.length > ROADMAP_ITEM_ROWS ? note(`and ${lines.length - ROADMAP_ITEM_ROWS} older`) : null}${note(W.historyNote)}` });
}

// ---- not on the roadmap -----------------------------------------------------------------------------------------------------

/**
 * `p-wri-off`: the project's open work that no lane holds, each with when it last changed under it and, for an operator, Add to a lane
 * (its own page, where it is added to Now, Next or Later); then Add by reference and Make a new item, the tab's own forms, and
 * what was asked of the host that keeps the roadmap with its answers and their Undo.
 */
export function roadmapItemOff(view) {
  const x = roadmapItemModel(view);
  const m = x.m;
  if (m.project === null || m.unreadable || m.roadmap === null) return null;
  const off = m.notOn.filter((i) => i.ref !== x.ref);
  const rows = off.slice(0, ROADMAP_ITEM_ROWS).map((i) => {
    const title = titleOf(x, i.ref);
    const add = m.act ? html`<td>${ui.btn({ kind: ["sm"], label: "Add to a lane", icon: "plus", href: roadmapItemHref(m.id, i.ref) })}</td>` : null;
    // When it last changed stands under it: the read keeps no day an item was opened, which the card's Open column would say.
    const changed = html`<span class="reason">${i.kind === "pr" ? (i.draft === true ? "a draft pull request, " : "a pull request, ") : null}changed ${Number.isFinite(i.updatedAt) ? timeHtml(i.updatedAt, m.now) : "when is not known"}</span>`;
    return html`<tr><td>${refLink(x, i.ref)}${title === null ? null : html` ${title}`}${changed}</td>${add}</tr>`;
  });
  const table = rows.length === 0 ? note(m.facts === null ? W.offUnread : W.offNone) : html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Task</th>${m.act ? html`<th scope="col"><span class="sr">Add it</span></th>` : null}</tr></thead><tbody>${rows}</tbody></table></div>${off.length > ROADMAP_ITEM_ROWS ? note(`and ${off.length - ROADMAP_ITEM_ROWS} more, under Not on the roadmap on ${m.id}'s roadmap`) : null}`;
  if (!m.act) return card({ title: W.offTitle, sub: String(off.length), body: table });
  // Its preview says the rest; the page says its first sentence, in a line a card holds.
  const azure = m.members.some((r) => r.startsWith("azure:")) ? note(`${ITEM_MAKE_AZURE_UNTESTED.split(". ")[0]}.`) : null;
  // Each fold's line short enough for this column's width (the tab's say more beside its wider lanes).
  const forms = html`<div class="wf-stack">${fold("Add by reference", "#n or its address", addForm(m))}${makeHtml(m, { sub: "on the forge" })}${azure}</div>`;
  return card({ title: W.offTitle, sub: String(off.length), body: html`${table}${forms}${asksHtml(m)}${note(W.makeNote)}` });
}
