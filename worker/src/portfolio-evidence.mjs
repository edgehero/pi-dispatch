/**
 * What a portfolio snapshot says of each project's roadmap and of the items it finished (issue #1318,
 * `INT-CONTAINER-JOB-INPUTS`, the portfolio snapshot): the three blocks a project row carries, `roadmap`, `itemCost` and
 * `outcomes30d` (what its runs delivered, issue #1308), their fixed shapes, the words a null one gives for itself, and the copy of them the console's Budget split draws
 * (`alloc:snapshot`). A LEAF of shapes only: the snapshot builder (portfolio-snapshot.mjs) counts, the console reads, and
 * neither may drag the other's graph in.
 *
 * THE CONTENT RULE is the snapshot's own: integers, a boolean and fixed tokens. No reference, no title, no path and no
 * text: a block counts items, it never names one. Every value is rebuilt here from named fields, so a stored copy that
 * holds anything else (a newer release's field, a hand edit) shows nothing of it.
 *
 * WHY A NULL BLOCK SAYS WHY, beside it (`roadmapWhy`, `itemCostWhy`, `outcomes30dWhy`): a manager that reads a null as zero would read a
 * project with no roadmap as one with nothing left to do, and one with four finished items as one whose items cost
 * nothing, and one whose outcomes nobody could read as one that merged nothing. The word is one of a closed list, as `lastAttempt.reason` is a token, and the key is present only beside a null.
 */
import { ROADMAP_DONE_DAYS } from "./roadmap-items.mjs";

/** The console's copy of what the last portfolio snapshot gave per project (issue #1318): one JSON value, overwritten by each snapshot. */
export const PORTFOLIO_EVIDENCE_KEY = "alloc:snapshot";
/** The copy's shape version: a reader shows nothing of a newer one, never a part of it. */
export const PORTFOLIO_EVIDENCE_VERSION = 1;
/** How far back `itemCost` looks for items closed as done (the owner's decision of 9 Dec), bounded by what the host keeps. */
export const ITEM_COST_DAYS = 90;
/** The fewest finished items `itemCost` gives numbers for (the owner's decision of 9 Dec): one item's cost stays out of a model's reach. */
export const ITEM_COST_MIN_ITEMS = 5;
/** How far back `roadmap.done14d` counts: the roadmap's own Done window. */
export const ROADMAP_DONE_WINDOW_DAYS = ROADMAP_DONE_DAYS;
/** The roadmap block's counts, in the order the snapshot writes them after `mode`. */
export const ROADMAP_COUNT_FIELDS = Object.freeze(["now", "next", "later", "notPlanned", "waiting", "blocked", "openPullRequests", "done14d"]);
/** The counts that come from the last read of the project's items, null while there has been none. */
export const ROADMAP_READ_FIELDS = Object.freeze(["blocked", "openPullRequests", "done14d"]);
/** The item cost block's numbers, in the order the snapshot writes them before `complete`. */
export const ITEM_COST_FIELDS = Object.freeze(["items", "medianMicros", "p80Micros", "medianDays", "p80Days"]);
/**
 * Why a project's `roadmap` is null: `off` (projects.json keeps no roadmap for it, or its mode is off), `none` (it is on and
 * nothing is kept yet: the first update has not run), `unread` (the store did not answer, or holds what this release
 * cannot read), `not-a-project` (`_other`, the envelope's entry for every project it does not name), and in the console's
 * copy alone `oversize` (the snapshot with every project's blocks would pass its 64 KiB bound, so it was written without
 * them, `fleet.blocksOmitted`).
 */
export const ROADMAP_NULL_WHYS = Object.freeze(["off", "none", "unread", "not-a-project", "oversize"]);
/**
 * Why a project's `itemCost` is null: `too-few-items` (fewer than `ITEM_COST_MIN_ITEMS` items closed as done in the
 * window had a run), `unread` (what says how an item closed could not be read), `not-a-project` (`_other`), `oversize`
 * (as the roadmap's).
 */
export const ITEM_COST_NULL_WHYS = Object.freeze(["too-few-items", "unread", "not-a-project", "oversize"]);
/** The outcome block's numbers, in the order the snapshot writes them before `complete` (issue #1318, outcomes.mjs `outcomes30dOf`). */
export const OUTCOMES_30D_FIELDS = Object.freeze(["pullRequests", "merged", "closedUnmerged", "open", "firstPass", "reverted", "noChange", "mergedNoTouch", "costPerMergedMicros"]);
/** How far back `outcomes30d` counts. */
export const OUTCOMES_30D_DAYS = 30;
/**
 * Why a project's `outcomes30d` is null: `off` (this deployment's workers follow no run's work, `PI_OUTCOMES=0`),
 * `not-started` (no worker has followed a run yet), `unread` (the outcome store did not answer), `not-a-project`
 * (`_other`), `oversize` (as the roadmap's).
 */
export const OUTCOMES_30D_NULL_WHYS = Object.freeze(["off", "not-started", "unread", "not-a-project", "oversize"]);
/** The roadmap modes a block names: `ROADMAP_MODES` but `off`, which is a null block (roadmap-plan.mjs). */
export const ROADMAP_BLOCK_MODES = Object.freeze(["advise", "keep", "drive"]);

const HEX_OR_TOKEN_RE = /^[A-Za-z0-9._:@-]{1,200}$/;
const TRIGGER_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const PROJECT_KEY_RE = /^(_other|[a-z0-9][a-z0-9-]{0,31})$/;
/** The most project rows a stored copy is read for: a plan's own bound (priorities.mjs `LIST_MAX`). */
const EVIDENCE_PROJECTS_MAX = 256;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** A `roadmap` block rebuilt from its named fields, or null for anything that is not one. */
export function roadmapBlockOf(raw) {
	if (!plain(raw) || !ROADMAP_BLOCK_MODES.includes(raw.mode)) return null;
	const out = { mode: raw.mode };
	for (const field of ROADMAP_COUNT_FIELDS) {
		const n = count(raw[field]);
		if (n === null && !(ROADMAP_READ_FIELDS.includes(field) && raw[field] === null)) return null;
		out[field] = n;
	}
	return out;
}

/** An `itemCost` block rebuilt from its named fields, or null for anything that is not one. */
export function itemCostBlockOf(raw) {
	if (!plain(raw) || typeof raw.complete !== "boolean") return null;
	const out = {};
	for (const field of ITEM_COST_FIELDS) {
		const n = count(raw[field]);
		if (n === null) return null;
		out[field] = n;
	}
	if (out.items < ITEM_COST_MIN_ITEMS) return null;
	// Issue #1606: how many more a plan's included credit paid for, there only where one did.
	if (count(raw.creditItems) > 0) out.creditItems = raw.creditItems;
	out.complete = raw.complete;
	return out;
}

/** An `outcomes30d` block rebuilt from its named fields, or null for anything that is not one. Only the cost of a merged pull request may be null: none has a known cost. */
export function outcomes30dBlockOf(raw) {
	if (!plain(raw) || typeof raw.complete !== "boolean") return null;
	const out = {};
	for (const field of OUTCOMES_30D_FIELDS) {
		const n = count(raw[field]);
		if (n === null && !(field === "costPerMergedMicros" && raw[field] === null)) return null;
		out[field] = n;
	}
	// Issue #1606: what plans' included credits paid of a merged one, beside what was billed, there only where any did.
	if (count(raw.creditPerMergedMicros) > 0) out.creditPerMergedMicros = raw.creditPerMergedMicros;
	out.complete = raw.complete;
	return out;
}

/**
 * One project's three blocks as the snapshot writes them: `{ roadmap, itemCost, outcomes30d }`, each null with its why
 * beside it (`roadmapWhy`, `itemCostWhy`, `outcomes30dWhy`) and the why absent beside a block. A block that does not
 * rebuild is null and `unread`. A row with no `outcomes30d` key at all, which a worker from before it wrote, stays without
 * one: a reader can tell a worker that has no such block from one whose read failed.
 */
export function evidenceOf({ roadmap = null, roadmapWhy = null, itemCost = null, itemCostWhy = null, outcomes30d, outcomes30dWhy = null } = {}) {
	const o = outcomes30dBlockOf(outcomes30d);
	const r = roadmapBlockOf(roadmap);
	const c = itemCostBlockOf(itemCost);
	return {
		roadmap: r,
		...(r === null ? { roadmapWhy: ROADMAP_NULL_WHYS.includes(roadmapWhy) ? roadmapWhy : "unread" } : {}),
		itemCost: c,
		...(c === null ? { itemCostWhy: ITEM_COST_NULL_WHYS.includes(itemCostWhy) ? itemCostWhy : "unread" } : {}),
		...(outcomes30d === undefined ? {} : { outcomes30d: o, ...(o === null ? { outcomes30dWhy: OUTCOMES_30D_NULL_WHYS.includes(outcomes30dWhy) ? outcomes30dWhy : "unread" } : {}) }),
	};
}

/**
 * The value `alloc:snapshot` holds after a snapshot was built: when, for which job and trigger, and each project's three
 * blocks. `snapshot` is the built snapshot object; `jobId` and `triggerId` the job's own (null where they do not fit).
 */
export function portfolioEvidenceOf(snapshot, { jobId = null, triggerId = null } = {}) {
	const projects = {};
	const omitted = snapshot?.fleet?.blocksOmitted === true;
	const noOutcomes = snapshot?.fleet?.outcomesOmitted === true;
	for (const p of Array.isArray(snapshot?.projects) ? snapshot.projects : []) {
		const why = p?.id === "_other" ? "not-a-project" : "oversize";
		if (typeof p?.id === "string" && PROJECT_KEY_RE.test(p.id)) projects[p.id] = omitted ? evidenceOf({ roadmapWhy: why, itemCostWhy: why, outcomes30d: null, outcomes30dWhy: why }) : evidenceOf(noOutcomes ? { ...p, outcomes30d: null, outcomes30dWhy: why } : p);
	}
	return {
		v: PORTFOLIO_EVIDENCE_VERSION,
		at: typeof snapshot?.generatedAt === "string" && INSTANT_RE.test(snapshot.generatedAt) ? snapshot.generatedAt : null,
		jobId: typeof jobId === "string" && HEX_OR_TOKEN_RE.test(jobId) ? jobId : null,
		triggerId: typeof triggerId === "string" && TRIGGER_ID_RE.test(triggerId) ? triggerId : null,
		projects,
	};
}

/**
 * Read `alloc:snapshot`'s value: `{ at, jobId, triggerId, projects }` rebuilt, `{ newer: true }` for a copy a newer release
 * wrote, `{ corrupt: true }` for one that does not decode, or null for none. Every field is rebuilt as the writer builds
 * it, so anything else the value holds is left out.
 */
export function parsePortfolioEvidence(text) {
	if (typeof text !== "string" || text === "") return null;
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return { corrupt: true };
	}
	if (!plain(raw) || !Number.isSafeInteger(raw.v) || raw.v < 1) return { corrupt: true };
	if (raw.v > PORTFOLIO_EVIDENCE_VERSION) return { newer: true };
	const projects = {};
	for (const [id, row] of Object.entries(plain(raw.projects) ? raw.projects : {}).slice(0, EVIDENCE_PROJECTS_MAX)) {
		if (PROJECT_KEY_RE.test(id) && plain(row)) projects[id] = evidenceOf(row);
	}
	return {
		at: typeof raw.at === "string" && INSTANT_RE.test(raw.at) ? raw.at : null,
		jobId: typeof raw.jobId === "string" && HEX_OR_TOKEN_RE.test(raw.jobId) ? raw.jobId : null,
		triggerId: typeof raw.triggerId === "string" && TRIGGER_ID_RE.test(raw.triggerId) ? raw.triggerId : null,
		projects,
	};
}
