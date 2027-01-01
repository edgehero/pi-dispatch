/**
 * What a project's own view is drawn from (issue #1328, `INT-PROJECT-VIEW`): one reader per source, and per source how each field
 * of a row is said. The drawing is project-view-draw.mjs, the spec's validator and the table of sources the worker's.
 *
 * NO SECOND READER. Each source is what its own page reads: the lanes' cards (`allCards`), a project's runs (`fleet.runsPage` under
 * the Runs filter), its roadmap (`roadmap.read`, drawn from by `roadmapModel`), the Spend page's records and fold
 * (`makeProjectSpendReader`), what became of its runs (`readDeliveredByName`), an always-on automation's living page (`residentPageView`). What those pages keep from a role is kept
 * here because it is never asked for: a title is read for an operator's own load alone, a living page's words are cut by the page's
 * own projection, and an agent's copy is each source's own (`agentViewReads` in agent-read.mjs).
 *
 * TWO STEPS, as a page has them. `readProjectViews` is a load: it asks Valkey and the disk once for all the views it is given, and
 * what it returns is plain data. `projectViewModel` is pure: it takes that data and a page's view (its role above all) and says the
 * rows, the groups and what could not be read. A live tick loads once for every role and draws once for each.
 *
 * WHAT IT COSTS. The lanes and the roadmap are reads a project's page makes anyway. A project's runs are at most `VIEW_RUNS_MAX` of the
 * last `VIEW_DAYS` days, kept `VIEW_KEEP_MS` for every view and every reader of the project; every project's spend is one scan of that window
 * (`makeProjectSpendReader`), kept as long; and a view's figures are folded once for each read. So a redraw every two seconds reads nothing
 * again, and what is long is done in slices that leave the console answering (`inSlices`). A failed read is not kept.
 *
 * A FIGURE IS FOLDED FROM RUNS, NEVER PICKED FROM ROWS. Money is what the Spend page counts (`paidOf`), added up over the runs of a group, so
 * an estimate or a cost nobody knows is said beside it, what a plan carried is never in it, and a run of two models is one run.
 *
 * WHAT IS NOT KNOWN IS SAID. A source that was not read has `state: "unread"` and no rows, one read in part "partial"; a field a row
 * has no answer for is `NOT_KNOWN`, never "none"; and the rows a filter leaves out because its field is not known are counted.
 */
import { PROJECT_VIEW_KEPT_NAME, PROJECT_VIEW_SOURCES, projectViewNames, projectViewWithoutText } from "@edgehero/pi-dispatch/project-view";
import { memberScopeOf } from "@edgehero/pi-dispatch/projects";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { agentRoadmap } from "../agent-read.mjs";
import { followUpFactText } from "../follow-up-words.mjs";
import { recordInRepo, repoKeyOf } from "../costs.mjs";
import { inSlices } from "../in-slices.mjs";
import { mirrorUnread } from "../mirror-words.mjs";
import { paidSum } from "../spend-data.mjs";
import { moneyOf } from "../spend-view.mjs";
import { fromNewerRelease } from "../newer-release.mjs";
import { OUTCOME_AFTER_WORDS, OUTCOME_CHANGE_WORDS, OUTCOME_DELIVERY_WORDS, outcomeRowsOf } from "../project-outcomes.mjs";
import { residentPageView } from "../residents-view.mjs";
import { namesRepository, onlyRepositoryOf } from "../skills-view.mjs";
import { runMatches, runVenueOf, triggerFilterValueOf } from "../run-filter.mjs";
import { FORGE_LABELS, OUTCOME_KEYS, OUTCOME_KEY_WORDS, outcomeKey, shortRef, wholeRef } from "../words.mjs";
import { agentWorkLanes } from "../work-view.mjs";
import * as ui from "./kit.mjs";
import { count, costText, dayText, exactTimeHtml, moneyHtml, outcomeCell, runCost, timeHtml, triggerNameAt, utcText } from "./panels/common.mjs";
import { usd2 } from "../panel.mjs";
import { HOME_LANES } from "./panels/frame.mjs";
import { hrefTo, needsItemsOf, needsOf, pageMarks, projectsByJob, runMark, slotOf } from "./panels/overview.mjs";
import { LEFT_OUT_TEXT } from "./panels/machine-parts.mjs";
import { NO_REPOSITORY, OUTCOME_STATES } from "./panels/outcome-parts.mjs";
import { creditOf, listText, paidText } from "./panels/spend-parts.mjs";
import { ROADMAP_LANE_LABELS, ROADMAP_LANE_ORDER, roadmapDoneRows, roadmapModel, roadmapTimelineRows } from "./panels/roadmap.mjs";
import { statusWordOf } from "./roadmap-status.mjs";
import { allCards } from "./search.mjs";
import { cardQuestions, residentQuestionIdOf, waitsForCouncil } from "./task-board.mjs";
import { checksWords, itemParts, pullRequestOf, reviewWords, taskMarkOf, titleOf } from "./panels/tasks.mjs";

const DAY_MS = 86_400_000;
/** How far back a view of runs or of spend looks, the most runs it reads, and how long a read is kept for every view of the project. */
export const VIEW_DAYS = 30;
export const VIEW_RUNS_MAX = 500;
export const VIEW_KEEP_MS = 15_000;
const KEPT_PROJECTS = 64;

/** A field's answer: what it is filtered and grouped by (`key`), its words, and its markup where the words are not all of it. */
const said = (key, words, more = {}) => ({ key, words, ...more });
/** A field nobody could read, and one that has nothing: never the same. */
export const NOT_KNOWN = Object.freeze({ key: null, words: "not known" });
/** One this reader's copy leaves out (`agentOutcomeRows`), which is neither. */
// Made as it is asked for: machine-parts.mjs may still be loading when this module is, by the order a page or a test imports them in.
const leftOut = () => ({ key: null, words: LEFT_OUT_TEXT });
/** Nothing there. Its key is no name anyone could give, so a skill called "none" is a skill and a run without one is not it. */
export const NOTHING = "";
const none = (words = "none") => ({ key: NOTHING, words });
const yesNo = (is, yes, no) => (is === null ? NOT_KNOWN : said(is ? "yes" : "no", is ? yes : no));

// ---- the load ---------------------------------------------------------------------------------------------------------------

const keptBy = new WeakMap();
/** `read()` for `key`, kept `VIEW_KEEP_MS` beside `holder` and shared while it runs; one that failed is dropped at once. */
function kept(holder, key, now, read, failed) {
  if (!keptBy.has(holder)) keptBy.set(holder, new Map());
  const held = keptBy.get(holder);
  const hit = held.get(key);
  if (hit && now >= hit.at && now < hit.at + VIEW_KEEP_MS) return hit.promise;
  const entry = { at: now, promise: Promise.resolve().then(read) };
  held.delete(key);
  held.set(key, entry);
  while (held.size > KEPT_PROJECTS) held.delete(held.keys().next().value);
  const drop = () => { if (held.get(key) === entry) held.delete(key); };
  entry.promise.then((got) => { if (failed(got)) drop(); }, drop);
  return entry.promise;
}

/** A project's runs of the last `VIEW_DAYS` days, newest first: `{ records, state, cut }`, by the Runs page's own reader. */
async function readRuns(fleet, project, now, bound) {
  const since = now - VIEW_DAYS * DAY_MS;
  const records = [];
  let partial = false;
  let before = null;
  while (records.length < VIEW_RUNS_MAX) {
    const got = await fleet.runsPage({ filter: { project }, before, limit: 100, ...bound });
    if (!Array.isArray(got?.runs)) return { records, state: "unread", cut: false };
    records.push(...got.runs.filter((r) => Date.parse(r?.endedAt ?? r?.startedAt ?? "") >= since));
    if (got.unreachable && got.runs.length === 0) return { records, state: "unread", cut: false };
    partial ||= Boolean(got.unreachable) || mirrorUnread(got.mirror) || got.mirror === "truncated";
    if (!Number.isFinite(got.next) || got.next <= since || (before !== null && got.next >= before)) return { records: records.slice(0, VIEW_RUNS_MAX), state: partial ? "partial" : "read", cut: records.length > VIEW_RUNS_MAX };
    before = got.next;
  }
  return { records: records.slice(0, VIEW_RUNS_MAX), state: partial ? "partial" : "read", cut: true };
}

/** The dimensions a view of spend is split by: its rows and columns, or its one grouping. */
export const spendDims = (spec) => (spec.layout === "matrix" ? [spec.rows, spec.cols] : [spec.groupBy]);
/** What a read of spend is found by: the parts of a spec its figures follow from. */
export const spendKey = (spec) => JSON.stringify([spec.filter ?? null, spendDims(spec)]);

/** A record's place on one dimension of spend, `[key, automation's row]`; a model is the fold's own to say. */
function spendAt(record, dim) {
  if (dim === "day") return [String(record.endedAt ?? record.startedAt).slice(0, 10)];
  if (dim === "repository") return [repoKeyOf(record)];
  if (dim === "flow") return [typeof record.flow === "string" && record.flow !== "" ? record.flow : null];
  return [triggerFilterValueOf(record), Number.isSafeInteger(record.triggerIndex) ? record.triggerIndex : null];
}

/** What some runs paid, as Spend's own tables count it: all of each run, or the calls of `models` alone, a run once however many of them it asked. */
function paidOfParts(parts, models) {
  if (models === null) return paidSum(parts.map((p) => p.paid));
  return paidSum(parts.map((p) => p.models.filter((m) => models.includes(m.model)).map((m) => m.paid)).filter((own) => own.length > 0).map((own) => ({ ...paidSum(own), runs: 1, paidUnpriced: own.some((p) => p.paidMicros === null) ? 1 : 0, planRuns: own.some((p) => p.planRuns > 0) ? 1 : 0, ...(own.some((p) => p.creditRuns > 0) ? { creditRuns: 1 } : {}) })));
}

/**
 * One view's figures from a project's spend (`makeProjectSpendReader`): `{ rows, total, unnamed, met }`. `rows` has one row for each place on the
 * spec's dimensions, `{ at, ...paidOf }`; `total` is all of them as one figure, folded from the runs themselves, since a run of two models stands in two rows;
 * and `unnamed` how many of the runs made calls whose model is not known. A filter by model
 * counts those models' calls and no others.
 */
export function* spendFigures(read, spec, triggers = []) {
  const dims = spendDims(spec);
  const models = spec.filter?.model === undefined ? null : [spec.filter.model].flat();
  const others = Object.entries(spec.filter ?? {}).filter(([field]) => field !== "model");
  const outer = dims.filter((d) => d !== "model");
  const matched = [];
  const groups = new Map();
  for (const part of read.parts) {
    yield;
    if (!others.every(([field, v]) => spendMatches(part.record, field, [v].flat(), triggers))) continue;
    matched.push(part);
    const at = outer.map((d) => spendAt(part.record, d));
    const key = JSON.stringify(at.map(([k]) => k));
    if (!groups.has(key)) groups.set(key, { at, parts: [] });
    groups.get(key).parts.push(part);
  }
  const rows = [];
  for (const { at, parts } of groups.values()) {
    const split = !dims.includes("model") ? [models] : [...new Set(parts.flatMap((p) => p.models.map((m) => m.model)))].filter((m) => models === null || models.includes(m)).map((m) => [m]);
    for (const of of split) {
      yield;
      const paid = paidOfParts(parts, of);
      if (paid.runs > 0) rows.push({ at: dims.map((d) => (d === "model" ? of : at[outer.indexOf(d)])), ...paid });
    }
  }
  // The filter's names some run of the project has, for a reader who is not told the others (`namesOf`).
  const met = {};
  for (const [field, value] of projectViewNames(spec)) for (const p of read.parts) {
    yield;
    if (!(field === "model" ? p.models.some((m) => m.model === value) : spendMatches(p.record, field, [value], triggers))) continue;
    (met[field] ??= []).push(value);
    break;
  }
  return { met, rows, total: paidOfParts(matched, models), unnamed: matched.filter((p) => p.models.some((m) => m.model === null)).length };
}

const foldedOf = new WeakMap();
/** `spendFigures`, folded once for each read of the spend, whoever asks: a tick draws the same figures until the records are read again. */
async function spendOf(read, spec, triggers) {
  if (!foldedOf.has(read)) foldedOf.set(read, new Map());
  const held = foldedOf.get(read);
  const key = JSON.stringify([spendKey(spec), spec.filter?.trigger === undefined ? null : triggers.map((t) => [t?.index, t?.id, t?.name])]);
  if (!held.has(key)) held.set(key, inSlices(spendFigures(read, spec, triggers)));
  return held.get(key);
}

/** Whether a record has one of `values` in a field of the spend filter: a repository as Spend's own filter reads one, an automation by its name, id or the filter's own value. */
function spendMatches(record, field, values, triggers) {
  if (field === "flow") return values.includes(record.flow);
  if (field === "repository") return values.some((v) => recordInRepo(record, v));
  const t = triggers.find((row) => row?.index === record.triggerIndex) ?? null;
  return automationKeys(triggerFilterValueOf(record), t).some((k) => values.includes(k));
}

/** What an automation may be named by in a filter: the runs filter's value, its schedule or listener id, its name. */
const automationKeys = (value, row) => [value, row?.id, row?.name].filter((v) => typeof v === "string" && v !== "");

/**
 * What a page reads for `specs`, the views it draws of `project`: `{ lanes?, runs?, spend?, outcomes?, roadmap?, roadmapTitles?, residents?, titles?, names }`,
 * each only where a spec needs it. `names` (`namesOf`) is of `named`, every view the page tells anything of. The lanes are the page's own snapshot (`fleet.snapshot({ waiting: true, work: "cards" })`), and
 * so is the roadmap where the page holds it (`roadmap`). `who` is the load's reader as a page's load has it: titles and a living page's
 * words are asked for an operator's load and a live tick's, which draws for each role itself, and never where the fleet chat reads
 * (`who.chat`). `ask(fn, otherwise)` is the page's deadline. A read that fails is said by its own part and stops no other.
 */
export async function readProjectViews(deps, { project, specs, named = specs, who = {}, now, snapshot = null, roadmap = undefined, ask = async (fn, otherwise) => { try { return await fn(); } catch { return otherwise; } }, bound = {} }) {
  const words = who.chat !== true && (who.role === "operator" || (who.live === true && who.role === undefined));
  const of = (source) => specs.filter((s) => s.source === source);
  // A view of tasks is drawn from the page's own lanes: the pill then says so where they were not read (`dataUnread`).
  const out = of("work").length > 0 ? { lanes: true } : {};
  const jobs = [];
  if (of("runs").length > 0) {
    jobs.push(async () => {
      out.runs = typeof deps.fleet?.runsPage !== "function" ? { records: [], state: "unread", cut: false } : await ask(() => kept(deps.fleet, `runs:${project}`, now, () => readRuns(deps.fleet, project, now, bound), (got) => got.state !== "read"), { records: [], state: "unread", cut: false });
    });
  }
  if (of("spend").length > 0) {
    jobs.push(async () => {
      const read = typeof deps.projectSpend !== "function" ? { unreachable: true } : await ask(() => deps.projectSpend(project), { unreachable: true });
      const triggers = Array.isArray(snapshot?.triggers?.triggers) ? snapshot.triggers.triggers : [];
      out.spend = [];
      for (const [key, spec] of new Map(of("spend").map((s) => [spendKey(s), s]))) out.spend.push(Array.isArray(read?.parts) ? { key, state: read.newer > 0 ? "partial" : "read", newer: read.newer, ...await spendOf(read, spec, triggers) } : { key, state: "unread", newer: 0, rows: [], total: null, unnamed: 0 });
    });
  }
  if (of("outcomes").length > 0) {
    jobs.push(async () => { out.outcomes = outcomeRowsOf(typeof deps.projectOutcomes !== "function" ? null : await ask(() => deps.projectOutcomes(), null), project); });
  }
  if (of("roadmap").length > 0) {
    jobs.push(async () => {
      out.roadmap = roadmap !== undefined ? roadmap : typeof deps.roadmap?.read !== "function" ? { unreadable: "unavailable" } : await ask(() => deps.roadmap.read(project), { unreadable: "timeout" });
      const lanes = out.roadmap?.current?.roadmap?.lanes;
      const refs = lanes && typeof lanes === "object" ? ROADMAP_LANE_ORDER.flatMap((lane) => (Array.isArray(lanes[lane]) ? lanes[lane] : []).map((e) => (typeof e === "string" ? e : e?.ref))).filter((r) => typeof r === "string") : [];
      if (words && refs.length > 0 && typeof deps.fleet?.workTitles === "function") out.roadmapTitles = await ask(() => deps.fleet.workTitles([...new Set(refs)].slice(0, 500)), { unreachable: true });
    });
  }
  // Only the project's own: a view, which an agent may have written, never makes a load read another project's page.
  const mine = (Array.isArray(snapshot?.residents?.rows) ? snapshot.residents.rows : []).filter((r) => (r?.entry?.project ?? r?.project ?? null) === project).map((r) => r.name);
  const names = [...new Set(of("resident").map((s) => s.filter.resident))].filter((name) => mine.includes(name));
  if (names.length > 0 && who.role !== "agent") {
    out.residents = [];
    for (const name of names) {
      jobs.push(async () => {
        const got = typeof deps.fleet?.residentLivingPage !== "function" ? null : await ask(() => deps.fleet.residentLivingPage(name, bound), null);
        const read = got?.read ?? { unreadable: "timeout" };
        out.residents.push({ name, state: read.unreadable ? "unread" : read.absent || !read.page ? (read.unknown === true ? "unread" : "none") : "read", view: read.unreadable || read.absent ? null : residentPageView(read, { role: words ? "operator" : "viewer" }) });
      });
    }
  }
  // The titles of the tasks a view draws and of no other: which ones they are follows from the cards alone, whoever reads.
  if (words && of("work").length > 0 && typeof deps.fleet?.workTitles === "function") {
    jobs.push(async () => {
      const view = { role: "operator", now, query: { id: project }, data: { snapshot, viewReads: {} } };
      const items = [...new Set(of("work").flatMap((spec) => projectViewModel(spec, view).shown.map((r) => r.key)))];
      const got = { titles: {}, unreachable: false };
      for (let at = 0; at < items.length; at += 500) {
        const part = await ask(() => deps.fleet.workTitles(items.slice(at, at + 500)), { unreachable: true });
        if (part?.titles === undefined) { got.unreachable = true; break; }
        Object.assign(got.titles, part.titles);
      }
      if (items.length > 0) out.titles = got.unreachable ? { unreachable: true } : { titles: got.titles };
    });
  }
  await Promise.all(jobs.map((job) => job()));
  out.names = await inSlices(namesOf([...specs, ...named], { role: "operator", now, query: { id: project }, data: { snapshot, viewReads: out } }));
  // A reader who is not told a name finds a view's figures by the filter their copy of it has, so the key itself holds no such name.
  const shown = new Map(of("spend").map((s) => [spendKey(s), spendKey({ ...s, filter: projectViewWithoutText(s, (f, v) => out.names[f]?.includes(v) === true).filter })]));
  for (const s of out.spend ?? []) s.shownKey = shown.get(s.key) ?? null;
  return out;
}

/**
 * Whether an automation of the triggers file can start work for a project of `members`: on its folder, on the one repository it names (Azure
 * DevOps writes the last part alone), or, where it names none, on any repository of its forge, since the forge decides which.
 */
function servesMembers(t, members) {
  if (typeof t?.folder === "string") return members.includes(memberScopeOf({ kind: "local", folder: t.folder }));
  if (typeof t?.forge !== "string") return false;
  const only = onlyRepositoryOf(t);
  return members.some((m) => m.startsWith(`${t.forge}:`) && (only === undefined || namesRepository(t.forge, only, m.slice(t.forge.length + 1))));
}

/**
 * The names the views filter by that the project itself has, by field: its repositories, the name, skill or model of an automation that can start work
 * for it (`servesMembers`), its always-on automations, or what some row of the view's own source carries. Everybody reads those on the source's page.
 * Any other is a word only its author wrote, another project's automation among them, and "ceo-leaves-in-may" is a fine name for a skill: it is an
 * operator's to read, as a title is.
 */
function* namesOf(specs, view) {
  const s = view.data.snapshot;
  const all = ((Array.isArray(s?.projects?.projects) ? s.projects.projects : []).find((p) => p?.id === view.query.id)?.members ?? []).filter((m) => typeof m === "string");
  const triggers = (Array.isArray(s?.triggers?.triggers) ? s.triggers.triggers : []).filter((t) => servesMembers(t, all));
  const members = all.filter((m) => !m.startsWith("/"));
  const has = {
    repository: members.flatMap((m) => [m, m.slice(m.indexOf(":") + 1)]), flow: triggers.map((t) => t?.flow), model: triggers.map((t) => t?.model),
    trigger: triggers.flatMap((t) => [t?.id, t?.name, String(t?.index), `${t?.index}:${t?.forge}:${t?.type}`]),
    resident: (Array.isArray(s?.residents?.rows) ? s.residents.rows : []).filter((r) => (r?.entry?.project ?? r?.project ?? null) === view.query.id).map((r) => r.name),
  };
  has.repo = has.repository;
  const carried = (source, field, value) => {
    if (source === "runs") return (view.data.viewReads.runs?.records ?? []).some((r) => !fromNewerRelease(r) && runMatches(r, { [field]: value }));
    if (source === "spend") return (view.data.viewReads.spend ?? []).some((r) => r.met?.[field]?.includes(value));
    return source !== "resident" && projectViewModel({ layout: "counts", source, filter: { [field]: value } }, view).total > 0;
  };
  const names = {};
  const asked = new Set();
  for (const spec of specs) for (const [field, value] of projectViewNames(spec)) {
    const at = `${spec.source} ${field} ${value}`;
    if (asked.has(at) || value === PROJECT_VIEW_KEPT_NAME) continue;
    asked.add(at);
    yield;
    if (!names[field]?.includes(value) && (has[field]?.includes(value) || carried(spec.source, field, value))) (names[field] ??= []).push(value);
  }
  return names;
}
/** Whether this reader is told a name a view filters by. */
export const nameShown = (view, field, value) => operatorOf(view) || typeof value !== "string" || view.data?.viewReads?.names?.[field]?.includes(value) === true || view.data?.projectViews?.names?.[field]?.includes(value) === true;

// ---- the model --------------------------------------------------------------------------------------------------------------

const operatorOf = (view) => view?.role === "operator";
/** The snapshot as its reader has it: an agent's lanes are the agent's copy, whatever data the page was handed. */
const snapshotOf = (view) => { const s = view.data?.snapshot ?? null; return view.role === "agent" && s?.work ? { ...s, work: agentWorkLanes(s.work) } : s; };
const triggerRow = (s, index) => (Array.isArray(s?.triggers?.triggers) ? s.triggers.triggers : []).find((t) => t?.index === index) ?? null;

/** An automation as every page calls it, with each name a filter may know it by. */
function automation(view, value, index) {
  const row = Number.isSafeInteger(index) ? triggerRow(view.data?.snapshot, index) : (Array.isArray(view.data?.snapshot?.triggers?.triggers) ? view.data.snapshot.triggers.triggers : []).find((t) => t?.id === value) ?? null;
  if (typeof value !== "string" && !Number.isSafeInteger(index)) return none("no automation");
  const words = Number.isSafeInteger(index) ? triggerNameAt(view, index, `row ${index + 1}`) : typeof row?.name === "string" ? row.name : value;
  return said(value ?? `row ${index + 1}`, words, { matches: [...automationKeys(value, row), words] });
}

const repository = (key) => (typeof key === "string" && key !== "" ? said(key, key.slice(key.indexOf(":") + 1) || key, { matches: [key, key.slice(key.indexOf(":") + 1)], fold: true, title: `${FORGE_LABELS[key.slice(0, key.indexOf(":"))] ?? ""} ${key.slice(key.indexOf(":") + 1)}`.trim() }) : NOT_KNOWN);
/** `view.wholeTimes`: in a region that is read aloud an age is not said again, so it would go stale (issue #1325). */
const when = (ms, view) => (Number.isFinite(ms) ? said(String(ms), utcText(ms), { html: view.wholeTimes === true ? exactTimeHtml(ms) : timeHtml(ms, view.now), sort: ms }) : NOT_KNOWN);
const CHECK_SHORT = Object.freeze({ passed: "Checks passed", pending: "Checks running", failed: "Checks failed", none: "No checks" });
const REVIEW_SHORT = Object.freeze({ approved: "Approved", "changes-requested": "Changes requested", none: "No review yet" });
const ASK_WORDS = Object.freeze({ question: "a question", approval: "an approval", "to-do": "a To do", look: "a look", none: "nobody" });
const FOLLOW_SHORT = Object.freeze({ held: "Sent or waiting", would: "In shadow", "would-stop": "In shadow, would stop", stopped: "Stopped", unable: "None can go", none: "None" });

/** The kind of request a card waits for a person with; a request the snapshot could not read is not known, never "nobody". */
function askOf(card, s) {
  if (card.lane !== "you") return said("none", ASK_WORDS.none);
  const asks = [...(card.asks ?? []), ...cardQuestions(card)];
  if (asks.length === 0) return said("look", ASK_WORDS.look);
  if (!Array.isArray(s?.parked) || s.parkedUnreachable) return NOT_KNOWN;
  const p = s.parked.find((row) => (card.asks ?? []).includes(row?.jobId)) ?? s.parked.find((row) => cardQuestions(card).includes(residentQuestionIdOf(row)));
  if (p === undefined) return NOT_KNOWN;
  const key = isTodo(p.question) ? "to-do" : p.reason === "awaiting-approval" ? "approval" : "question";
  return said(key, ASK_WORDS[key]);
}

/** A slot's kind, as the Tasks list drew it: the one rule of what waits for whom is that list's. */
const kindOf = (mark) => /mk--([a-z]+)/.exec(String(mark))?.[1] ?? null;
/** What is worst among some rows, worst first, as `[kind of mark, its words for one, for more]`: a matrix's cell says one of them. */
const WORST_TASK = Object.freeze([["fix", "needs a fix", "need a fix"], ["ask", "asks a person", "ask a person"], ["decide", "waits for a decision", "wait for a decision"], ["todo", "waits for a person to do it", "wait for a person to do them"]]);
const worstOf = (list, rows, is) => { for (const [kind, one, many] of list) { const n = rows.filter((row) => is(row, kind)).length; if (n > 0) return { kind, n, words: `${count(n)} ${n === 1 ? one : many}` }; } return null; };

const work = {
  read(spec, view, s) {
    const project = view.query?.id;
    if (s === null) return { state: "unread", items: [], said: "The deployment's Valkey could not be read, so this view has nothing to show. The next refresh tries again." };
    if (s.projects?.invalid !== undefined || s.projects?.unreadable !== undefined) return { state: "unread", items: [], said: "The projects file could not be read, so which tasks are this project's is not known." };
    if (s.work?.cards === null || typeof s.work?.cards !== "object" || s.work.read === "unreadable") return { state: "unread", items: [], said: "The tasks could not be read, so this view has nothing to show. The next refresh tries again." };
    // Its people's order in Needs you, and in every lane the oldest first, are the board's; a view says its own.
    const items = allCards(s).filter((card) => card !== null && card.project === project);
    return { state: s.work.read === "whole" ? "read" : "partial", items, said: s.work.read === "whole" ? null : "Not every task could be read, so there may be more than these." };
  },
  context(view, s) { return { items: needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s)), council: waitsForCouncil(s, view.now) }; },
  key: (card) => card.item,
  worst: (rows) => worstOf(WORST_TASK, rows, (row, kind) => kindOf(row.mark()) === kind),
  mark: (card, view, s, c) => taskMarkOf(card, { ...view, data: { ...view.data, snapshot: s } }, c.items),
  href: (card, view) => hrefTo(view, "task", { item: card.item }),
  more: (view) => ["Every task, on Tasks", hrefTo(view, "tasks", { project: view.query?.id, view: "list" })],
  fields: {
    item: (card) => said(card.item, shortRef(card.item), { title: wholeRef(card.item) }),
    title: (card, view) => { const t = operatorOf(view) ? titleOf({ ...view, data: { workTitles: view.data?.viewReads?.titles } }, card.item) : null; return t === null ? NOT_KNOWN : said(t, t); },
    lane: (card) => said(card.lane, HOME_LANES[card.lane].name, { tone: HOME_LANES[card.lane].tone, icon: HOME_LANES[card.lane].icon, sort: WORK_LANES.indexOf(card.lane) }),
    repository: (card) => { const at = itemParts(card.item); return repository(at === null ? null : `${at.kind}:${at.repo}`); },
    checks: (card) => (card.pr === null ? said("none", CHECK_SHORT.none) : card.measured === false || card.checks === null || !Object.hasOwn(CHECK_SHORT, card.checks.state ?? "") ? { ...NOT_KNOWN, ...(card.checks?.state === "unreadable" ? { matches: ["unreadable"] } : {}) } : said(card.checks.state, CHECK_SHORT[card.checks.state], { cell: checksWords(card.checks) })),
    review: (card) => (card.pr === null ? said("none", REVIEW_SHORT.none) : card.measured === false || !Object.hasOwn(REVIEW_SHORT, card.review ?? "") ? { ...NOT_KNOWN, matches: ["unknown"] } : said(card.review, REVIEW_SHORT[card.review], { cell: reviewWords(card) })),
    followUp: (card) => { const w = card.followUp?.word ?? "none"; return said(w, FOLLOW_SHORT[w] ?? w, { cell: followUpFactText(card.followUp ?? null) ?? "none" }); },
    ask: (card, _view, s) => askOf(card, s),
    flow: (card) => (card.last === null || card.last === undefined ? none("no run") : typeof card.last.flow === "string" ? said(card.last.flow, card.last.flow) : NOT_KNOWN),
    trigger: (card, view) => (card.last === null || card.last === undefined ? none("no run") : Number.isSafeInteger(card.last.triggerIndex) ? automation(view, null, card.last.triggerIndex) : NOT_KNOWN),
    pull: (card, view) => { const pr = pullRequestOf(card, view); return pr === null ? none("none yet") : said(pr.label, pr.label, { out: pr.href }); },
    runs: (card) => (Number.isSafeInteger(card.runs) ? said(String(card.runs), count(card.runs), { num: true, sort: card.runs }) : NOT_KNOWN),
    spent: (card) => (Number.isSafeInteger(card.spentMicros) ? said(String(card.spentMicros), usd2(card.spentMicros, { spent: true }), { html: moneyHtml(card.spentMicros, { spent: true }), num: true, sort: card.spentMicros }) : { ...NOT_KNOWN, num: true }),
    since: (card, view) => when(card.lane === "done" ? card.closedAt ?? card.since : card.since, view),
  },
  bar(card, view, day) {
    const start = card.since;
    if (!Number.isFinite(start)) return null;
    const done = card.lane === "done";
    const end = done ? card.closedAt ?? start : day;
    return { start: Math.min(start, end), end: Math.max(end, start), done, reason: done ? (card.pr?.state === "merged" ? "merged" : "closed") : null, status: card.lane === "work" ? "running" : card.lane === "you" ? "parked" : null, blocked: false, closed: false, estimated: false, note: done ? [`${card.pr?.state === "merged" ? "merged" : "closed"} ${dayText(end, view.now)}`, "fin"] : [`${HOME_LANES[card.lane].name.toLowerCase()} since ${dayText(start, view.now)}`, card.lane === "you" ? "parked" : card.lane === "work" ? "now" : "plan"] };
  },
};

/** The tone of a run's note on the timeline, by its outcome's own status: the done green is a completed run's alone. */
const RUN_NOTE = Object.freeze({ ok: "fin", failed: "failed", parked: "parked" });
const atOf = (r) => Date.parse(r?.endedAt ?? r?.startedAt ?? "");
const runs = {
  read(spec, view) {
    const got = view.data?.viewReads?.runs ?? null;
    if (got === null || got.state === "unread") return { state: "unread", items: [], said: "The project's runs could not be read, so this view has nothing to show. The next refresh tries again." };
    // A record of a newer release is cut to its stable core: what its other fields mean there is not known here.
    const newer = got.records.filter(fromNewerRelease).length;
    const items = got.records.filter((r) => !fromNewerRelease(r));
    const parts = [got.state === "partial" ? "Not every machine's runs could be read, so there may be more than these." : null, got.cut ? `The project ran more in ${VIEW_DAYS} days than a view reads: these are its newest ${count(VIEW_RUNS_MAX)}.` : null, newer > 0 ? `${count(newer)} written by a newer pi-dispatch ${newer === 1 ? "is" : "are"} left out.` : null].filter((p) => p !== null);
    return { state: parts.length > 0 ? "partial" : "read", items, said: parts.length > 0 ? parts.join(" ") : null };
  },
  context: (view) => ({ marks: pageMarks(view), subscriptions: Array.isArray(view.data?.subscriptions) ? view.data.subscriptions : [] }),
  key: (r) => r.jobId,
  worst: (rows) => worstOf([["fix", "failed", "failed"], ["ask", "waits for a person", "wait for a person"]], rows, (row, kind) => (kind === "fix" ? row.of("outcome").key === "failed" : ["awaiting-input", "awaiting-approval"].includes(row.of("outcome").key))),
  mark: (r, view, _s, c) => slotOf(view, runMark(r, c.marks)),
  href: (r, view) => (typeof r.jobId === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(r.jobId) ? hrefTo(view, "run", { id: r.jobId }) : null),
  more(view, spec) {
    // The Runs filter takes one value a field: a list is the whole field there, which the words say.
    const one = Object.entries(spec.filter ?? {}).filter(([, v]) => !Array.isArray(v) || v.length === 1).flatMap(([k, v]) => (k === "problems" ? (v === true ? [[k, "1"]] : []) : [[k, [v].flat()[0]]]));
    const whole = one.length === Object.keys(spec.filter ?? {}).length;
    return [whole ? "All of them, on Runs" : "The nearest list, on Runs", hrefTo(view, "runs", { project: view.query?.id, ...Object.fromEntries(one) })];
  },
  // The Runs page's own rule for every field it filters by, each of a list's values in turn.
  matches: (r, field, values) => (field === "problems" ? runMatches(r, { problems: "1" }) === values[0] : values.some((v) => runMatches(r, { [field]: v }))),
  fields: {
    run: (r) => said(String(r.jobId), String(r.jobId), { code: true }),
    item: (r) => (typeof r.target === "string" && r.target !== "" ? said(r.target, shortRef(r.target), { title: wholeRef(r.target) }) : NOT_KNOWN),
    outcome: (r) => { const k = outcomeKey(r.outcome, r.reason); return k === null ? { ...NOT_KNOWN, html: outcomeCell(r) } : said(k, cap(OUTCOME_KEY_WORDS[k].word), { tone: OUTCOME_KEY_WORDS[k].status, html: outcomeCell(r), sort: OUTCOME_KEYS.indexOf(k) }); },
    repository: (r) => repository(repoKeyOf(r)),
    flow: (r) => (typeof r.flow === "string" && r.flow !== "" ? said(r.flow, r.flow) : none("no skill")),
    trigger: (r, view) => automation(view, triggerFilterValueOf(r), Number.isSafeInteger(r.triggerIndex) ? r.triggerIndex : null),
    host: (r) => (typeof r.host === "string" && r.host !== "" ? said(r.host, r.host) : NOT_KNOWN),
    backend: (r) => said(runVenueOf(r), runVenueOf(r)),
    model: (r) => (typeof r.model === "string" && r.model !== "" ? said(r.model, r.model) : NOT_KNOWN),
    spent: (r, _view, _s, c) => { const cost = runCost(r, c.subscriptions); return cost === null ? { ...NOT_KNOWN, words: "not metered", num: true } : said(String(cost.usd), costText(cost), { num: true, sort: cost.usd, atLeast: cost.floor === true, estimated: cost.class === "estimated" }); },
    started: (r, view) => when(Date.parse(r.startedAt ?? ""), view),
    ended: (r, view) => when(Date.parse(r.endedAt ?? ""), view),
    day: (r) => (Number.isFinite(atOf(r)) ? said(new Date(atOf(r)).toISOString().slice(0, 10), `${new Date(atOf(r)).toISOString().slice(0, 10)} UTC`) : NOT_KNOWN),
  },
  bar(r, view) {
    const start = Date.parse(r.startedAt ?? r.endedAt ?? "");
    const end = Date.parse(r.endedAt ?? r.startedAt ?? "");
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    const k = outcomeKey(r.outcome, r.reason);
    return { start, end, done: true, reason: k === "completed" ? "completed" : "not-planned", status: null, blocked: false, closed: false, estimated: false, note: [`${k === null ? "not known" : OUTCOME_KEY_WORDS[k].word} ${dayText(end, view.now)}`, k === null ? "plan" : RUN_NOTE[OUTCOME_KEY_WORDS[k].status] ?? "plan"] };
  },
};

const STATE_WORDS = Object.freeze({ closed: "Closed on the forge", parked: "Waits for a person", council: "With its council", held: "Held", running: "Being worked", blocked: "Blocked", open: "Open" });
const STATE_TONE = Object.freeze({ closed: "ok", parked: "parked", council: "idle", held: "idle", running: "running", blocked: "attention", open: "idle" });
const dayOf = (ms) => (Number.isFinite(ms) ? said(new Date(ms).toISOString().slice(0, 10), new Date(ms).toISOString().slice(0, 10), { sort: ms }) : none("no date"));
const roadmap = {
  read(spec, view) {
    const got = view.data?.viewReads?.roadmap;
    if (got === undefined || got === null || got.unreadable) return { state: "unread", items: [], said: "The roadmap could not be read, so this view has nothing to show. The next refresh tries again." };
    if (got.current?.corrupt) return { state: "unread", items: [], said: "The kept roadmap could not be understood, so this view has nothing to show. The roadmap's own page says what to do." };
    if (!got.current) return { state: "read", items: [], said: "The project has no roadmap yet." };
    const m = roadmapModel({ role: view.role, now: view.now, readOnly: true, query: { id: view.query?.id }, data: { ...view.data, roadmap: view.role === "agent" ? agentRoadmap(got) : got, roadmapTitles: operatorOf(view) ? view.data?.viewReads?.roadmapTitles : null, roadmapCouncils: null } });
    const start = Math.floor(view.now / DAY_MS) * DAY_MS;
    const bars = new Map(roadmapTimelineRows(m, start).map((b) => [b.ref, b]));
    const items = ROADMAP_LANE_ORDER.flatMap((lane) => m.lanes[lane].map((item) => ({ ...item, lane, bar: bars.get(item.ref) ?? null, m })));
    return { state: "read", items, m, said: m.complete ? null : "The last read of the forge was not whole, so whether an item is closed or blocked there may not be known.", start };
  },
  context: () => ({}),
  key: (i) => i.ref,
  worst: (rows) => worstOf([["ask", "waits for a person", "wait for a person"], ["blocked", "blocked", "blocked"]], rows, (row, kind) => (kind === "ask" ? row.of("state").key === "parked" : row.of("blocked").key === "yes")),
  mark: (i, view) => ui.mark((i.status?.parked ?? []).length > 0 ? (i.status.parked[0].by === "approval" ? "decide" : "ask") : null, { you: operatorOf(view) }),
  href: (i, view) => hrefTo(view, "project-roadmap-item", { id: view.query?.id, item: i.ref }) ?? hrefTo(view, "project-roadmap", { id: view.query?.id }),
  more: (view) => ["The whole roadmap", hrefTo(view, "project-roadmap", { id: view.query?.id })],
  fields: {
    item: (i) => said(i.ref, i.m.short(i.ref), { title: i.ref }),
    title: (i) => { const t = i.m.operator && Object.hasOwn(i.m.titles, i.ref) ? i.m.titles[i.ref] : null; return typeof t === "string" && t !== "" ? said(t, t) : NOT_KNOWN; },
    lane: (i) => said(i.lane, ROADMAP_LANE_LABELS[i.lane], { sort: ROADMAP_LANE_ORDER.indexOf(i.lane) }),
    repository: (i) => repository(typeof i.member === "string" ? i.member : itemParts(i.ref) === null ? null : `${itemParts(i.ref).kind}:${itemParts(i.ref).repo}`),
    state: (i) => { const k = i.closed ? "closed" : statusWordOf(i.status) ?? (i.blockers.length > 0 ? "blocked" : "open"); return said(k, STATE_WORDS[k], { tone: STATE_TONE[k] }); },
    pinned: (i) => yesNo(i.pinned !== null, "Pinned", "Not pinned"),
    // Which items block it is the forge's answer: without a whole read of it "not blocked" is not known.
    blocked: (i) => (i.blockers.length > 0 ? said("yes", "Blocked", { cell: `by ${i.blockers.slice(0, 2).map(i.m.short).join(", ")}${i.blockers.length > 2 ? " and more" : ""}` }) : i.m.complete ? said("no", "Not blocked") : NOT_KNOWN),
    dependsOn: (i) => (i.dependsOn.length === 0 ? none() : said(i.dependsOn.join(" "), `${i.dependsOn.slice(0, 3).map(i.m.short).join(", ")}${i.dependsOn.length > 3 ? " and more" : ""}`)),
    start: (i) => dayOf(i.bar?.start),
    end: (i) => dayOf(i.bar?.end),
  },
  bar: (i, view) => (i.bar === null ? null : { ...i.bar, done: false, scope: "v", after: i.bar.after.map((ref) => ({ ref, flow: !i.blockers.includes(ref) })), note: [STATE_WORDS[i.closed ? "closed" : statusWordOf(i.status) ?? (i.blockers.length > 0 ? "blocked" : "open")].toLowerCase(), i.closed ? "fin" : statusWordOf(i.status) === "parked" ? "parked" : statusWordOf(i.status) === "council" ? "council" : i.blockers.length > 0 ? "blocked" : statusWordOf(i.status) === "running" ? "now" : "plan"] }),
  doneRows: (got) => (got.m ? roadmapDoneRows(got.m) : []),
};

/** What became of the project's runs (issue #1308), by the report the Overview's Delivered counts: a run each, its pull request judged by every run on it. */
const outcomes = {
  read(spec, view) {
    const got = view.data?.viewReads?.outcomes ?? null;
    if (got === null || got.state === "unread") return { state: "unread", items: [], said: "What became of the project's runs could not be read, so this view has nothing to show. The next refresh tries again." };
    if (got.state === "off" || got.state === "not-started") return { state: "read", items: [], said: OUTCOME_STATES[got.state][2] };
    // Outcomes' own rule for this reader (`outcomesWithheld`): a view of one repository has no rows to count for it, and no zero.
    if (view.role === "agent" && spec.filter?.repository !== undefined) return { state: "withheld", items: [], said: `${NO_REPOSITORY} on what was delivered, so a view of one repository has nothing to show.` };
    const said = [got.state === "partial" ? "Some of what ran may be missing, so a number here may be short." : null, Number.isFinite(got.cutFromMs) ? `These begin at ${utcText(got.cutFromMs)}: what ran before is in none of them.` : null].filter((w) => w !== null);
    return { state: got.state, items: got.rows, said: said.length === 0 ? null : said.join(" ") };
  },
  context: (view) => ({ marks: pageMarks(view) }),
  key: (r) => r.runId,
  worst: (rows) => worstOf([["fix", "reverted or failing after its merge", "reverted or failing after their merge"]], rows, (row) => ["reverted", "checks-failed"].includes(row.of("after").key)),
  mark: (r, view, _s, c) => slotOf(view, runMark({ jobId: r.runId }, c.marks)),
  href: (r, view) => (typeof r.runId === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(r.runId) ? hrefTo(view, "run", { id: r.runId }) : null),
  more: (view) => ["Its runs, on Runs", hrefTo(view, "runs", { project: view.query?.id })],
  fields: {
    run: (r) => said(String(r.runId), String(r.runId), { code: true }),
    item: (r) => (r.leftOut === true ? leftOut() : typeof r.target === "string" && r.target !== "" ? said(r.target, shortRef(r.target), { title: wholeRef(r.target) }) : NOT_KNOWN),
    change: (r) => (r.change === "unknown" ? { ...NOT_KNOWN, matches: ["unknown"] } : said(r.change, OUTCOME_CHANGE_WORDS[r.change])),
    pull: (r) => (r.leftOut === true ? leftOut() : r.pull === null ? none("none") : said(`${r.pull.repo}#${r.pull.number}`, `${r.pull.repo.slice(r.pull.repo.indexOf(":") + 1)}#${r.pull.number}`)),
    delivery: (r) => (r.delivery === "unknown" ? { ...NOT_KNOWN, matches: ["unknown"] } : said(r.delivery, OUTCOME_DELIVERY_WORDS[r.delivery], { tone: { merged: "ok", open: "running" }[r.delivery] ?? "idle" })),
    // Only a merged pull request has a first pass to speak of, or anything after its merge.
    firstPass: (r) => (r.delivery !== "merged" ? none("not merged") : r.firstPass === null ? NOT_KNOWN : yesNo(r.firstPass, "Merged as first pushed", "Changed before its merge")),
    after: (r) => (r.delivery !== "merged" ? none("not merged") : r.after === null || r.after === "unknown" ? { ...NOT_KNOWN, matches: ["unknown"] } : said(r.after, OUTCOME_AFTER_WORDS[r.after], { tone: { stable: "ok", reverted: "failed", "checks-failed": "failed" }[r.after] ?? "idle" })),
    repository: (r) => (r.leftOut === true ? leftOut() : repository(r.repository)),
    flow: (r) => (typeof r.flow === "string" && r.flow !== "" ? said(r.flow, r.flow) : NOT_KNOWN),
    trigger: (r, view) => (r.trigger === null ? NOT_KNOWN : r.trigger.startsWith("cron:") ? automation(view, r.trigger.slice(5), null) : automation(view, null, Number(r.trigger.slice(5)))),
    model: (r) => (typeof r.model === "string" ? said(r.model, r.model, { matches: [r.model, r.model.slice(r.model.indexOf("/") + 1)] }) : NOT_KNOWN),
    ended: (r, view) => when(r.endedAt, view),
    merged: (r, view) => (r.delivery !== "merged" ? none("not merged") : when(r.mergedAt, view)),
    day: (r) => (Number.isFinite(r.endedAt) ? said(new Date(r.endedAt).toISOString().slice(0, 10), `${new Date(r.endedAt).toISOString().slice(0, 10)} UTC`) : NOT_KNOWN),
  },
};

/** What some runs paid, with Spend's marks, and what a plan carried beside it, at list price and never in the amount. */
export function spentText(sum) {
  const row = moneyOf(sum, false);
  const list = listText(row);
  const said = list === "" ? paidText(row) : `${paidText(row)}, ${row.planListMicros > 0 ? `${list} at list price on plans` : "plan use not known"}`;
  // Issue #1606: what plans' included credits paid, a third amount beside the two.
  return !(sum.creditRuns > 0) ? said : `${said}, ${Number.isSafeInteger(sum.creditMicros) ? creditOf(sum.creditMicros) : "included credit not known"}`;
}
/** A value of one dimension of spend, in the words the other sources use for the same field. */
function spendValue(dim, [key, index = null], view) {
  if (dim === "trigger") return automation(view, key, index);
  if (dim === "repository") return key === null ? none("no repository") : repository(key);
  if (key === null) return dim === "flow" ? none("no skill") : NOT_KNOWN;
  return said(key, dim === "day" ? `${key} UTC` : key);
}
const spend = {
  read(spec, view) {
    const got = (view.data?.viewReads?.spend ?? []).find((r) => r.key === spendKey(spec)) ?? null;
    if (got === null || got.state === "unread" || !got.total) return { state: "unread", items: [], said: "The project's spend could not be read, so this view has nothing to show. The next refresh tries again." };
    const dims = spendDims(spec);
    const parts = [
      got.newer > 0 ? `${count(got.newer)} ${got.newer === 1 ? "run" : "runs"} written by a newer pi-dispatch ${got.newer === 1 ? "is" : "are"} left out.` : null,
      spec.filter?.model !== undefined && got.unnamed > 0 ? `${count(got.unnamed)} ${got.unnamed === 1 ? "run" : "runs"} made calls whose model is not known: what those cost is not in these amounts.` : null,
    ].filter((p) => p !== null);
    return { state: got.state, items: got.rows.map((r) => ({ ...r, dims })), said: parts.length > 0 ? parts.join(" ") : null, sum: { ...got.total, byModel: dims.includes("model") } };
  },
  context: () => ({}),
  key: (r) => JSON.stringify(r.at.map(([k]) => k)),
  mark: (_r, view) => slotOf(view, null),
  href: (_r, view) => hrefTo(view, "insights", { project: view.query?.id }),
  more: (view) => ["All of it, on Spend", hrefTo(view, "insights", { project: view.query?.id })],
  // The read is of this very filter: nothing is left to match.
  matches: () => true,
  fields: {
    group: (r, view) => spendValue(r.dims[0], r.at[0], view),
    runs: (r) => said(String(r.runs), count(r.runs), { num: true, sort: r.runs }),
    spent: (r) => said(String(r.paidMicros), spentText(r), { num: true, sort: r.paidMicros ?? -1, atLeast: moneyOf(r, false).atLeast, estimated: r.paidEstimated === true }),
    ...Object.fromEntries(["day", "repository", "trigger", "flow", "model"].map((dim) => [dim, (r, view) => spendValue(dim, r.at[r.dims.indexOf(dim)] ?? [null], view)])),
  },
};

const resident = {
  read(spec, view) {
    const name = spec.filter.resident;
    if (view.role === "agent") return { state: "withheld", items: [], said: "What an always-on automation wrote on its page is not in an agent's copy. A person reads it on this view." };
    const s = view.data?.snapshot ?? null;
    const row = (Array.isArray(s?.residents?.rows) ? s.residents.rows : []).find((r) => r?.name === name) ?? null;
    // A view of a project shows that project's own automations: one of another project, or of none, is named by neither.
    if (row !== null && (row.entry?.project ?? row.project ?? null) !== view.query?.id) return { state: "withheld", items: [], said: "The always-on automation this view names is not one of this project's." };
    if (row === null) return { state: "unread", items: [], said: Array.isArray(s?.residents?.rows) && !s.residents.unreachable ? "No always-on automation has the name this view names." : "The always-on automations could not be read. The next refresh tries again." };
    const got = (view.data?.viewReads?.residents ?? []).find((r) => r.name === name) ?? null;
    if (got === null || got.state === "unread") return { state: "unread", items: [], row, said: "Its page could not be read. The next refresh tries again." };
    if (got.state === "none") return { state: "read", items: [], row, said: "It has written no page yet." };
    const tone = got.view?.tone ?? null;
    if (!operatorOf(view)) return { state: "withheld", items: [], row, page: { tone, updatedAt: got.view?.updatedAt ?? null }, said: "What it wrote is an operator's to read." };
    return { state: "read", items: [], row, page: got.view, said: got.view?.refusal ? "Its newer page was refused, so this is the last good one. Its own page says why." : null };
  },
};

/** Several rows of spend as one figure: rows whose places are drawn as one, such as a repository two records spell apart. Their runs are not the same runs. */
export const spendSum = (rows) => paidSum(rows.map((r) => r.item));

const cap = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/** One reader per source of the spec's own table (a test holds the two together). */
export const PROJECT_VIEW_READERS = Object.freeze({ work, runs, roadmap, spend, outcomes, resident });

/** What each source is drawn of, for the line under a view: what it counts and over which time. */
export const SOURCE_SAID = Object.freeze({
  work: "Tasks: what pi-dispatch records for each",
  runs: `Runs that ended in the last ${VIEW_DAYS} days`,
  roadmap: "The project's roadmap and its last read of the forge",
  spend: `Spend of the runs of the last ${VIEW_DAYS} days, from this machine's records as Spend reads them`,
  outcomes: `What became of the runs that ended in the last ${VIEW_DAYS} days, as pi-dispatch followed their pull requests`,
  resident: "An always-on automation's page, as it wrote it",
});

const orderOf = (a, b) => (a.sort !== undefined && b.sort !== undefined ? a.sort - b.sort : String(a.words) < String(b.words) ? -1 : String(a.words) > String(b.words) ? 1 : 0);

/**
 * A view's rows as its reader may see them: `{ spec, state, said, total, shown, more, moreLink, groups?, unknown, sum?, page? }`. `sum` is a view of spend's whole figure. `shown` is
 * at most the spec's `limit` rows, each `{ key, item, mark, href, of(field) }`; `groups` every group of the matched rows in its order,
 * `{ of, rows, total }`; `unknown` the filter's fields whose value some row has no answer for, with how many rows that left out.
 * `spec` keeps its author's title and column labels: `project-view-draw.mjs` draws them for an operator alone, and an agent's copy of the page's data has none.
 */
export function projectViewModel(spec, view) {
  const src = PROJECT_VIEW_READERS[spec.source];
  const s = snapshotOf(view);
  const got = src.read(spec, view, s);
  const base = { spec, source: spec.source, state: got.state, said: got.said ?? null, page: got.page ?? null, resident: got.row ?? null, sum: got.sum ?? null, total: 0, shown: [], groups: [], more: 0, moreLink: null, unknown: [], reader: src };
  if (spec.source === "resident" || got.state === "unread" || got.state === "withheld") return base;
  const context = src.context(view, s);
  const make = (item) => {
    const cells = new Map();
    const of = (field) => { if (!cells.has(field)) cells.set(field, src.fields[field](item, view, s, context)); return cells.get(field); };
    return { key: src.key(item), item, of, mark: () => src.mark(item, view, s, context), href: () => src.href(item, view), bar: (day) => src.bar?.(item, view, day) ?? null };
  };
  const unknown = new Map();
  const rows = got.items.map(make).filter((row) => Object.entries(spec.filter ?? {}).every(([field, wanted]) => {
    const values = [wanted].flat();
    const at = field === "repo" ? "repository" : field;
    const v = Object.hasOwn(src.fields, at) ? row.of(at) : { key: "" };
    if (src.matches) {
      const hit = src.matches(row.item, field, values);
      if (!hit && v.key === null) unknown.set(at, (unknown.get(at) ?? 0) + 1);
      return hit;
    }
    const keys = v.matches ?? (v.key === null ? [] : [v.key]);
    const hit = values.some((w) => (typeof w === "boolean" ? v.key === (w ? "yes" : "no") : keys.some((k) => k === w || (v.fold === true && k.toLowerCase() === w.toLowerCase()))));
    if (!hit && v.key === null) unknown.set(field, (unknown.get(field) ?? 0) + 1);
    return hit;
  }));
  if (spec.sort !== undefined) {
    const field = spec.sort.replace(/^-/, "");
    const way = spec.sort.startsWith("-") ? -1 : 1;
    // What is not known stands last, whichever way the rest runs.
    rows.sort((a, b) => { const [x, y] = [a.of(field), b.of(field)]; return (x.key === null) - (y.key === null) || way * orderOf(x, y) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0); });
  }
  const limit = spec.limit ?? rows.length;
  const by = spec.layout === "matrix" ? spec.rows : spec.groupBy;
  const groups = by === undefined ? [] : groupsOf(rows, by, spec);
  // A board and a table under heads give their rows out group by group, so what is past the limit is the last groups' and is said there.
  const inOrder = by === undefined || ["matrix", "counts", "custom"].includes(spec.layout) ? rows : groups.flatMap((g) => g.rows);
  const shown = inOrder.slice(0, limit);
  const [words, href] = src.more(view, spec);
  return { ...base, total: rows.length, shown, groups, more: rows.length - shown.length, moreLink: href === null ? null : { words, href }, unknown: [...unknown].map(([field, n]) => ({ field, words: PROJECT_VIEW_SOURCES[spec.source].columns[field] ?? field, n })), done: src.doneRows?.(got) ?? [] };
}

/**
 * `rows` by one field: the lanes in their own order with the empty ones among them, anything else the most rows first. Days stand in time in a matrix and
 * in counts, which are read across; where a view lists its rows, and stops at its limit, the newest day is first.
 */
export function groupsOf(rows, field, spec) {
  const groups = new Map();
  if (field === "lane") for (const [key, words] of spec.source === "work" ? WORK_LANES.map((l) => [l, HOME_LANES[l].name]) : ROADMAP_LANE_ORDER.map((l) => [l, ROADMAP_LANE_LABELS[l]])) groups.set(`k:${key}`, { of: { key, words, ...(spec.source === "work" ? { tone: HOME_LANES[key].tone, icon: HOME_LANES[key].icon } : {}) }, rows: [] });
  for (const row of rows) {
    const v = row.of(field);
    const key = v.key === null ? "u" : `k:${v.key}`;
    if (!groups.has(key)) groups.set(key, { of: v, rows: [] });
    groups.get(key).rows.push(row);
  }
  const list = [...groups.values()];
  const wanted = spec.filter?.[field];
  // A lane the filter leaves out is not an empty one.
  const kept = field === "lane" && wanted !== undefined ? list.filter((g) => [wanted].flat().includes(g.of.key)) : list;
  if (field === "lane") return kept;
  const first = (g) => (field === "day" ? 0 : -g.rows.length);
  const way = field === "day" && !["matrix", "counts", "custom"].includes(spec.layout) ? -1 : 1;
  return kept.sort((a, b) => (a.of.key === null) - (b.of.key === null) || first(a) - first(b) || way * orderOf(a.of, b.of));
}
