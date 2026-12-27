/**
 * A project's own view (issue #1328, `INT-PROJECT-VIEW`): a small closed spec, and the ONE validator of it. The console, the
 * tools, a job's outbox, a resident's file and a repository's `.pi/views/<id>.json` are all judged here, so what one of them
 * takes every other takes, and nobody can propose what a person could not have made.
 *
 * A SPEC NAMES, IT NEVER SAYS HOW. It picks one of six layouts, one of the sources below and fields that source declares.
 * There is no query string, no expression, no template and no markup in it: what a view shows is drawn by the console from the
 * reader and the per-role copy the source's own page has, so a spec cannot reach a value its reader's own page keeps from them.
 * The two places a spec holds free text are its `title` and its columns' `label`s, one line of at most 80 characters with
 * nothing in it that nobody sees, and both are an operator's to read: anyone else reads the source's own words.
 *
 * A NAME THE SOURCE DOES NOT DECLARE IS REFUSED BY THAT NAME, as is a field its layout does not use: a spec that is ignored in
 * part says something else than its author wrote. What is refused is repeated only as letters, digits and dashes, cut short,
 * since a name in a spec is as much its author's text as any other.
 *
 * THE SIXTH LAYOUT, `custom` (issue #1329), names a page somebody wrote. The spec still says nothing of how it draws: the console shows the page
 * sealed, and hands it the source's rows as an agent may read them (`project-view-snapshot.mjs`).
 *
 * It reads nothing and keeps nothing: the store is project-view-store.mjs.
 */
import { ARTIFACT_NAME_RE } from "./artifacts-record.mjs";
import { AUTOMATION_NAME_MAX, automationNameProblem } from "./automation-name.mjs";
import { HOST_VENUE_NAME_RE } from "./backends.mjs";
import { residentNameProblem } from "./container-names.mjs";
import { SKILL_NAME_RE } from "./flow-gate.mjs";
import { FORGE_KINDS, RUN_KINDS } from "./forges.mjs";
import { findDuplicateKey } from "./json-duplicates.mjs";
import { OUTCOME_AFTERS, OUTCOME_CHANGES, OUTCOME_DELIVERIES } from "./outcome-record.mjs";
import { RECORD_REASON_RE } from "./record-reason.mjs";
import { outOfSight } from "./unseen.mjs";
import { WORK_LANES } from "./work-lanes.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/** A spec's most bytes, as it is written. */
export const PROJECT_VIEW_MAX_BYTES = 8 * 1024;
/** How many views a project keeps, its repository's beside them. The built-in one is not counted. */
export const PROJECT_VIEWS_MAX = 12;
/** How many proposals wait in a project, and for how long. */
export const PROJECT_VIEW_PROPOSALS_MAX = 20;
export const PROJECT_VIEW_PROPOSAL_MS = 30 * 86_400_000;
/** The longest title and column label, in characters as a reader counts them. */
export const PROJECT_VIEW_TEXT_MAX = 80;
export const PROJECT_VIEW_LIMIT_DEFAULT = 50;
export const PROJECT_VIEW_LIMIT_MAX = 200;
/** How many values one filter field takes: any one of them matches. */
export const PROJECT_VIEW_FILTER_VALUES = 20;
export const PROJECT_VIEW_LAYOUTS = Object.freeze(["board", "table", "timeline", "matrix", "counts", "custom"]);
/** The layout a page somebody wrote draws (issue #1329): the console gives it numbers and draws nothing of it itself. */
export const PROJECT_VIEW_CUSTOM = "custom";
/** The largest page kept as a view's own copy: a run's adopted file or a repository's, never an always-on automation's living one. */
export const PROJECT_VIEW_PAGE_MAX_BYTES = 256 * 1024;

export const PROJECT_VIEW_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
/** Ids that are no view's: the built-in one, words an address or a page may use, and names every object answers to. */
export const PROJECT_VIEW_RESERVED_IDS = Object.freeze(["work-board", "default", "new", "views", "proposals", "constructor", "prototype"]);
export const PROJECT_VIEW_DEFAULT_ID = "work-board";
/** What a project opens with until it chooses another of its views: nobody can change or delete it. */
export const PROJECT_VIEW_DEFAULT = Object.freeze({ id: PROJECT_VIEW_DEFAULT_ID, layout: "board", source: "work", groupBy: "lane", sort: "since", limit: PROJECT_VIEW_LIMIT_MAX });

/** Whether `id` may name a view somebody makes. */
export const isProjectViewId = (id) => typeof id === "string" && PROJECT_VIEW_ID_RE.test(id) && !PROJECT_VIEW_RESERVED_IDS.includes(id);

// `closed`: every value is one of this module's own words, which `words` lists for a form. Any other rule takes a name, which is whatever its author wrote.
const oneOf = (words) => ({ ok: (v) => words.includes(v), says: `one of ${words.join(", ")}`, closed: true, words });
const PAGE_RUN_RE = /^[A-Za-z0-9._:-]{1,200}$/;
export const PAGE_SHA_RE = /^[0-9a-f]{64}$/;
const YES_NO = { ok: (v) => typeof v === "boolean", says: "true or false", one: true, closed: true };
const repositoryOk = (v) => {
	const at = v.indexOf(":");
	const path = at === -1 ? v : FORGE_KINDS.includes(v.slice(0, at)) ? v.slice(at + 1) : "";
	return v.length <= 200 && /^[A-Za-z0-9._/-](?:[A-Za-z0-9._/ -]*[A-Za-z0-9._/-])?$/.test(path);
};
const REPOSITORY = { ok: repositoryOk, says: "a repository's path, with or without its forge before it (acme/web, github:acme/web)" };
const FLOW = { ok: (v) => SKILL_NAME_RE.test(v), says: "a skill's name" };
// An automation as a person knows it: its name, a schedule's id, or the runs filter's own value for one.
const TRIGGER = { ok: (v) => automationNameProblem(v) === null || (v.length <= 160 && /^[A-Za-z0-9._:-]{1,160}$/.test(v)), says: `an automation's name (at most ${AUTOMATION_NAME_MAX} characters) or id` };
const MODEL = { ok: (v) => /^(?=.{1,128}$)[~@]?[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/.test(v), says: "a model's id" };
const RESIDENT = { ok: (v) => residentNameProblem(v) === null, says: "an always-on automation's name", one: true };

/** The words of a card's review, checks, follow-up and of what it waits for a person with, as a filter may name them. */
export const PROJECT_VIEW_REVIEWS = Object.freeze(["approved", "changes-requested", "none", "unknown"]);
export const PROJECT_VIEW_CHECKS = Object.freeze(["passed", "pending", "failed", "none", "unreadable"]);
export const PROJECT_VIEW_ASKS = Object.freeze(["question", "approval", "to-do", "look", "none"]);
export const PROJECT_VIEW_OUTCOMES = Object.freeze(["completed", "refused", "failed", "awaiting-input", "awaiting-approval", "cancelled", "policy"]);
export const PROJECT_VIEW_ROADMAP_LANES = Object.freeze(["now", "next", "later", "notPlanned"]);

const source = (row) => Object.freeze({ ...row, layouts: Object.freeze(row.layouts), filter: Object.freeze(row.filter), columns: Object.freeze(row.columns), sort: Object.freeze(row.sort), groupBy: Object.freeze(row.groupBy) });

/**
 * THE SOURCES, one row each: what it is called, the layouts it can be drawn in, the fields it may be filtered by with each
 * one's rule, its columns with the console's own word for each, what it may be sorted and grouped by, and its defaults. The
 * console has one reader per row (`project-view-sources.mjs`) and nothing else names a source, so a source is added by a row
 * here and its reader there.
 */
export const PROJECT_VIEW_SOURCES = Object.freeze({
	work: source({
		label: "Tasks",
		layouts: ["board", "table", "timeline", "matrix", "counts", "custom"],
		filter: { lane: oneOf(WORK_LANES), repository: REPOSITORY, trigger: TRIGGER, flow: FLOW, review: oneOf(PROJECT_VIEW_REVIEWS), checks: oneOf(PROJECT_VIEW_CHECKS), followUp: { ok: (v) => RECORD_REASON_RE.test(v), says: "a follow-up's word" }, ask: oneOf(PROJECT_VIEW_ASKS) },
		columns: { item: "Task", title: "Title", lane: "Where it stands", repository: "Repository", checks: "Checks", review: "Review", followUp: "Follow-up", ask: "Waits for", flow: "Skill", trigger: "Automation", pull: "Pull request", runs: "Runs", spent: "Spent", since: "Since" },
		sort: ["since", "spent", "runs", "item", "lane", "repository"],
		groupBy: ["lane", "repository", "flow", "trigger", "review", "checks", "followUp", "ask"],
		defaults: { columns: ["item", "title", "lane", "checks", "review", "spent", "since"], sort: "since", groupBy: "lane" },
	}),
	runs: source({
		label: "Runs",
		layouts: ["board", "table", "timeline", "matrix", "counts", "custom"],
		// The Runs page's own filter without its search (free text) and its project (the view's own): `run-filter.mjs`, held to it by a test.
		filter: { repo: { ok: (v) => !v.includes(":") && repositoryOk(v), says: "a repository's path" }, kind: oneOf(RUN_KINDS), flow: FLOW, trigger: { ok: (v) => /^[A-Za-z0-9._:-]{1,160}$/.test(v), says: "an automation as the Runs filter names it" }, host: { ok: (v) => WORKER_NAME_RE.test(v), says: "a machine's name" }, backend: { ok: (v) => HOST_VENUE_NAME_RE.test(v), says: "a venue's name" }, outcome: oneOf(PROJECT_VIEW_OUTCOMES), reason: { ok: (v) => RECORD_REASON_RE.test(v), says: "a reason's word" }, model: MODEL, problems: YES_NO },
		columns: { run: "Run", item: "Task", outcome: "Outcome", repository: "Repository", flow: "Skill", trigger: "Automation", host: "Machine", backend: "Runs in", model: "Model", spent: "Spent", started: "Started", ended: "Ended" },
		sort: ["ended", "started", "spent", "outcome", "flow", "repository"],
		groupBy: ["outcome", "repository", "flow", "trigger", "host", "backend", "model", "day"],
		defaults: { columns: ["run", "item", "flow", "outcome", "spent", "ended"], sort: "-ended", groupBy: "outcome" },
	}),
	roadmap: source({
		label: "Roadmap",
		layouts: ["board", "table", "timeline", "matrix", "counts", "custom"],
		filter: { lane: oneOf(PROJECT_VIEW_ROADMAP_LANES), pinned: YES_NO, blocked: YES_NO, repository: REPOSITORY },
		columns: { item: "Item", title: "Title", lane: "Lane", repository: "Repository", state: "State", pinned: "Pinned", blocked: "Blocked", dependsOn: "Depends on", start: "Forecast start", end: "Forecast end" },
		sort: ["lane", "start", "end", "item", "repository"],
		groupBy: ["lane", "repository", "state", "pinned", "blocked"],
		defaults: { columns: ["item", "title", "lane", "state", "start"], sort: "lane", groupBy: "lane" },
	}),
	spend: source({
		label: "Spend",
		layouts: ["table", "matrix", "counts", "custom"],
		filter: { repository: REPOSITORY, trigger: TRIGGER, flow: FLOW, model: MODEL },
		columns: { group: "Group", runs: "Runs", spent: "Spent" },
		sort: ["spent", "runs", "group"],
		groupBy: ["day", "repository", "trigger", "flow", "model"],
		defaults: { columns: ["group", "runs", "spent"], sort: "-spent", groupBy: "flow" },
	}),
	// What became of each run's work (issue #1308): a row is a run that was followed, and its pull request is judged by every run on it.
	outcomes: source({
		label: "Outcomes",
		layouts: ["board", "table", "matrix", "counts", "custom"],
		filter: { delivery: oneOf(OUTCOME_DELIVERIES), after: oneOf(OUTCOME_AFTERS), firstPass: YES_NO, change: oneOf(OUTCOME_CHANGES), repository: REPOSITORY, trigger: TRIGGER, flow: FLOW, model: MODEL },
		columns: { run: "Run", item: "Task", change: "Change", pull: "Pull request", delivery: "What became of it", firstPass: "First pass", after: "After the merge", repository: "Repository", flow: "Skill", trigger: "Automation", model: "Model", ended: "Ended", merged: "Merged" },
		sort: ["ended", "merged", "delivery", "flow", "repository"],
		groupBy: ["delivery", "after", "firstPass", "change", "repository", "flow", "trigger", "model", "day"],
		defaults: { columns: ["run", "item", "pull", "delivery", "firstPass", "after"], sort: "-ended", groupBy: "delivery" },
	}),
	// Drawn as its automation wrote it, inside a frame that says so: nothing to sort, group or choose, and no filter but whose page it is.
	resident: source({
		label: "An always-on automation's page",
		layouts: ["table", "counts"],
		filter: { resident: RESIDENT },
		needs: "resident",
		columns: {},
		sort: [],
		groupBy: [],
		defaults: {},
	}),
});
export const PROJECT_VIEW_SOURCE_IDS = Object.freeze(Object.keys(PROJECT_VIEW_SOURCES));

/** The fields of a spec each layout uses beside the ones every view has. */
const COMMON = ["id", "title", "layout", "source", "filter"];
export const PROJECT_VIEW_LAYOUT_FIELDS = Object.freeze({ board: ["groupBy", "sort", "limit"], table: ["groupBy", "columns", "sort", "limit"], timeline: ["groupBy", "limit"], matrix: ["rows", "cols", "limit"], counts: ["groupBy", "limit"], custom: ["page", "sort", "limit"] });
/** Those of one source's: a page of spend takes the field its amounts are split by, and an always-on automation's page takes none. */
export const projectViewUses = (source, layout) => (source === "resident" ? [] : source === "spend" && layout === PROJECT_VIEW_CUSTOM ? ["groupBy", ...PROJECT_VIEW_LAYOUT_FIELDS[layout]] : PROJECT_VIEW_LAYOUT_FIELDS[layout]);
/** Every field a spec may have at all, so one in the wrong place is told from one that is none. */
export const PROJECT_VIEW_FIELDS = Object.freeze([...COMMON, "groupBy", "columns", "sort", "rows", "cols", "limit", "page"]);

/** A plain object as `JSON.parse` makes one: no class, no accessor, nothing inherited. */
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
/** An author's word as a refusal may repeat it: letters, digits, dots, dashes and underscores, at most 40. */
const said = (word) => { const s = String(word).replace(/[^A-Za-z0-9._-]/g, "").slice(0, 40); return s === "" ? "a name of other characters" : `"${s}"`; };

/** What is wrong with a title or a label, as the end of a sentence, or null. */
export function projectViewTextProblem(value) {
	const size = `must be text of 1 to ${PROJECT_VIEW_TEXT_MAX} characters`;
	if (typeof value !== "string") return size;
	const text = value.trim();
	if (text === "" || [...text].length > PROJECT_VIEW_TEXT_MAX) return size;
	if (/[\r\n\u0085\u2028\u2029]/.test(text)) return "must be on one line";
	const hidden = outOfSight(text);
	return hidden === null ? null : `holds ${hidden}`;
}

class Refused extends Error {
	constructor(field, rule) {
		super(rule);
		this.field = field;
	}
}
const refuse = (field, rule) => { throw new Refused(field, rule); };

function filterOf(raw, src) {
	const declared = Object.keys(src.filter);
	if (raw === undefined) return {};
	if (!plain(raw)) refuse("filter", "must be an object of the source's fields");
	const out = {};
	for (const key of Object.keys(raw)) {
		if (!Object.hasOwn(src.filter, key)) refuse("filter", `names ${said(key)}, which ${src.label} has no field for: it has ${declared.join(", ")}`);
		const rule = src.filter[key];
		const values = Array.isArray(raw[key]) ? raw[key] : [raw[key]];
		if (rule.one === true && Array.isArray(raw[key])) refuse(`filter.${key}`, `must be ${rule.says}`);
		if (values.length === 0 || values.length > PROJECT_VIEW_FILTER_VALUES) refuse(`filter.${key}`, `must have 1 to ${PROJECT_VIEW_FILTER_VALUES} values`);
		for (const v of values) if ((rule === YES_NO ? false : typeof v !== "string") || rule.ok(v) !== true) refuse(`filter.${key}`, `must be ${rule.says}`);
		if (new Set(values).size !== values.length) refuse(`filter.${key}`, "names a value twice");
		out[key] = Array.isArray(raw[key]) ? [...values] : raw[key];
	}
	return out;
}

/** A grouping field of `src`, or a refusal by its name. */
function groupOf(field, value, src) {
	if (typeof value !== "string" || !src.groupBy.includes(value)) refuse(field, `names ${said(value)}, which ${src.label} cannot be grouped by: it can by ${src.groupBy.join(", ")}`);
	return value;
}

function columnsOf(raw, src) {
	if (!Array.isArray(raw) || raw.length === 0 || raw.length > Object.keys(src.columns).length) refuse("columns", `must be a list of 1 to ${Object.keys(src.columns).length} of the source's columns`);
	const seen = new Set();
	return raw.map((c) => {
		if (typeof c !== "string" && !(plain(c) && Object.keys(c).every((k) => k === "field" || k === "label") && typeof c.field === "string")) refuse("columns", 'must hold a column\'s name, or {"field", "label"}');
		const field = typeof c === "string" ? c : c.field;
		if (!Object.hasOwn(src.columns, field)) refuse("columns", `names ${said(field)}, which ${src.label} has no column for: it has ${Object.keys(src.columns).join(", ")}`);
		if (seen.has(field)) refuse("columns", `names ${said(field)} twice`);
		seen.add(field);
		if (typeof c === "string" || c.label === undefined) return field;
		const problem = projectViewTextProblem(c.label);
		if (problem !== null) refuse("columns", `${said(field)}'s label ${problem}`);
		return { field, label: c.label.trim() };
	});
}

const PAGE_SAYS = 'must be {"resident", "name"} for an always-on automation\'s page, {"run", "name"} for a file a run kept, or {"file"} in a repository';
/**
 * The page a custom view draws (issue #1329), one of three closed forms: `{ resident, name }`, a page an always-on automation keeps and may
 * change; `{ run, name, host?, sha256? }`, a file one run kept, whose `sha256` is the copy made when a person adopted it; `{ file }`, the
 * repository's own `.pi/views/<id>.html`, which only a spec of that folder may name and which is the only one it may name beside a resident's.
 */
function pageOf(raw, { id, repository }) {
	if (!plain(raw)) refuse("page", PAGE_SAYS);
	const keys = Object.keys(raw).sort().join(",");
	if (keys === "file") {
		if (!repository) refuse("page", "names a file, which only a view in a repository's .pi/views folder can");
		if (raw.file !== `${id}.html`) refuse("page", "must name the file beside it: the view's own id with .html after it");
		return { file: raw.file };
	}
	const nameOk = typeof raw.name === "string" && ARTIFACT_NAME_RE.test(raw.name);
	if (keys === "name,resident") {
		if (typeof raw.resident !== "string" || !RESIDENT.ok(raw.resident)) refuse("page.resident", `must be ${RESIDENT.says}`);
		if (!nameOk) refuse("page.name", "must be a kept file's name");
		return { resident: raw.resident, name: raw.name };
	}
	if (!["name,run", "host,name,run", "host,name,run,sha256", "name,run,sha256"].includes(keys)) refuse("page", PAGE_SAYS);
	if (repository) refuse("page", "names a run's file, which only a person adopts: a repository keeps its own page beside the view");
	if (typeof raw.run !== "string" || !PAGE_RUN_RE.test(raw.run)) refuse("page.run", "must be a run's id");
	if (!nameOk) refuse("page.name", "must be a kept file's name");
	if (raw.host !== undefined && (typeof raw.host !== "string" || !WORKER_NAME_RE.test(raw.host))) refuse("page.host", "must be a machine's name");
	if (raw.sha256 !== undefined && (typeof raw.sha256 !== "string" || !PAGE_SHA_RE.test(raw.sha256))) refuse("page.sha256", "must be the sha256 of the file");
	return { run: raw.run, name: raw.name, ...(raw.host !== undefined && { host: raw.host }), ...(raw.sha256 !== undefined && { sha256: raw.sha256 }) };
}

/**
 * Judge a spec: `{ ok: true, view }`, the spec rebuilt with nothing in it that was not read, or `{ ok: false, reason:
 * "view-invalid" | "view-oversize", field, rule }`. `input` is the text a file or a tool gave, or an object a caller holds.
 * `id` names the view where the caller does (a repository's file by its name), and a spec that says another is refused.
 * `repository` says the spec is a file of the project's repository, which is what may name a page beside it (`pageOf`). Never throws.
 */
export function judgeProjectView(input, { id = null, repository = false } = {}) {
	try {
		let text;
		try { text = typeof input === "string" ? input : JSON.stringify(input); } catch { text = undefined; }
		if (typeof text !== "string") refuse("spec", "must be one JSON object");
		if (Buffer.byteLength(text) > PROJECT_VIEW_MAX_BYTES) return { ok: false, reason: "view-oversize", field: "spec", rule: `must be at most ${PROJECT_VIEW_MAX_BYTES} bytes` };
		let raw;
		try { raw = JSON.parse(text); } catch { refuse("spec", "must be one JSON object"); }
		if (!plain(raw)) refuse("spec", "must be one JSON object");
		if (findDuplicateKey(text) !== null) refuse("spec", "names a field twice");
		for (const key of Object.keys(raw)) if (!PROJECT_VIEW_FIELDS.includes(key)) refuse(PROJECT_VIEW_FIELDS.includes(key) ? key : "spec", `has the field ${said(key)}, which a view has none of: it has ${PROJECT_VIEW_FIELDS.join(", ")}`);
		const named = Object.hasOwn(raw, "id") ? raw.id : id;
		if (typeof named !== "string" || !PROJECT_VIEW_ID_RE.test(named)) refuse("id", "must be 1 to 32 of a-z, 0-9 and -, starting and ending with a letter or digit");
		if (PROJECT_VIEW_RESERVED_IDS.includes(named)) refuse("id", `${said(named)} is not a name a view can have`);
		if (id !== null && named !== id) refuse("id", "must be the file's own name");
		if (!PROJECT_VIEW_LAYOUTS.includes(raw.layout)) refuse("layout", `must be one of ${PROJECT_VIEW_LAYOUTS.join(", ")}`);
		if (typeof raw.source !== "string" || !Object.hasOwn(PROJECT_VIEW_SOURCES, raw.source)) refuse("source", `must be one of ${PROJECT_VIEW_SOURCE_IDS.join(", ")}`);
		const src = PROJECT_VIEW_SOURCES[raw.source];
		if (!src.layouts.includes(raw.layout)) refuse("layout", `${src.label} cannot be drawn as ${raw.layout}: it can as ${src.layouts.join(", ")}`);
		const uses = projectViewUses(raw.source, raw.layout);
		for (const key of Object.keys(raw)) if (!COMMON.includes(key) && !uses.includes(key)) refuse(key, raw.source === "resident" ? `is no field of ${src.label}, which is drawn as it was written` : `is no field of a ${raw.layout}`);
		const view = { id: named };
		if (Object.hasOwn(raw, "title")) {
			const problem = projectViewTextProblem(raw.title);
			if (problem !== null) refuse("title", problem);
			view.title = raw.title.trim();
		}
		view.layout = raw.layout;
		view.source = raw.source;
		const filter = filterOf(raw.filter, src);
		if (src.needs !== undefined && !Object.hasOwn(filter, src.needs)) refuse(`filter.${src.needs}`, `must name ${src.filter[src.needs].says}`);
		if (Object.keys(filter).length > 0) view.filter = filter;
		if (uses.includes("groupBy") && Object.hasOwn(raw, "groupBy")) view.groupBy = groupOf("groupBy", raw.groupBy, src);
		else if (uses.includes("groupBy") && (raw.layout !== "table" || raw.source === "spend") && raw.layout !== "timeline") view.groupBy = src.defaults.groupBy;
		if (uses.includes("columns")) view.columns = Object.hasOwn(raw, "columns") ? columnsOf(raw.columns, src) : [...src.defaults.columns];
		if (uses.includes("rows")) {
			view.rows = groupOf("rows", raw.rows, src);
			view.cols = groupOf("cols", raw.cols, src);
			if (view.rows === view.cols) refuse("cols", "must be another field than rows");
		}
		if (uses.includes("page")) view.page = pageOf(raw.page, { id: named, repository });
		if (uses.includes("sort")) {
			view.sort = Object.hasOwn(raw, "sort") ? raw.sort : src.defaults.sort;
			if (typeof view.sort !== "string" || !src.sort.includes(view.sort.replace(/^-/, ""))) refuse("sort", `names ${said(view.sort)}, which ${src.label} cannot be sorted by: it can by ${src.sort.join(", ")}, each with - before it for the other way`);
		}
		if (uses.includes("limit")) {
			view.limit = Object.hasOwn(raw, "limit") ? raw.limit : PROJECT_VIEW_LIMIT_DEFAULT;
			if (!Number.isSafeInteger(view.limit) || view.limit < 1 || view.limit > PROJECT_VIEW_LIMIT_MAX) refuse("limit", `must be a whole number from 1 to ${PROJECT_VIEW_LIMIT_MAX}`);
		}
		return { ok: true, view };
	} catch (error) {
		if (error instanceof Refused) return { ok: false, reason: "view-invalid", field: error.field, rule: error.message };
		return { ok: false, reason: "view-invalid", field: "spec", rule: "could not be read" };
	}
}

/** A refusal as one sentence: the field and its rule, never a value of the spec. */
export const projectViewRefusalText = (r) => `The view's ${r.field} ${r.rule}.`;

/** A view's text by its own words, `[title, ...labels]`: what only an operator reads. */
export const projectViewTexts = (view) => [view?.title, ...(Array.isArray(view?.columns) ? view.columns : []).map((c) => c?.label)].filter((t) => typeof t === "string");
/** What stands in a filter for a name nobody but an operator is shown: every field takes it, and nothing has it. */
export const PROJECT_VIEW_KEPT_NAME = "kept-from-this-reader";
/** The names a view filters by, `[field, value]`: words of its author, unlike a filter's value from a closed list. */
export const projectViewNames = (view) => Object.entries(view?.filter ?? {}).filter(([field]) => PROJECT_VIEW_SOURCES[view.source]?.filter[field]?.closed !== true).flatMap(([field, value]) => [value].flat().map((v) => [field, v]));
/**
 * The same view with none of its author's words in it: what a viewer's page and an agent's copy are drawn from. A name it filters by stays where
 * `known(field, value)` says the reader's own pages have it, and is `PROJECT_VIEW_KEPT_NAME` otherwise, which matches as little as an unknown name does.
 */
export function projectViewWithoutText(view, known = () => false) {
	const { title: _title, ...rest } = view;
	const names = new Set(projectViewNames(view).map(([field]) => field));
	const shown = (field, value) => (known(field, value) ? value : PROJECT_VIEW_KEPT_NAME);
	const filter = view.filter === undefined ? {} : { filter: Object.fromEntries(Object.entries(view.filter).map(([field, value]) => [field, !names.has(field) ? value : Array.isArray(value) ? [...new Set(value.map((v) => shown(field, v)))] : shown(field, value)])) };
	return { ...rest, ...filter, ...(Array.isArray(view.columns) ? { columns: view.columns.map((c) => (typeof c === "string" ? c : c.field)) } : {}) };
}
