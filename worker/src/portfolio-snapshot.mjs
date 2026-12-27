/**
 * The portfolio snapshot, `/job/portfolio.json` (issue #505, INT-CONTAINER-JOB-INPUTS): what a flagged cron job's agent
 * reads to write a priorities plan (INT-PRIORITIES-PLAN-CONTRACT). A job container is queue-blind on purpose
 * (DES-JOB-OUTBOX-CHAINING), so the facts a project manager needs are written into its read-only `/job` instead: the
 * envelope's numbers, the applied split, what each project has spent in the window, and how its runs went.
 *
 * THE CONTENT RULE, and why it is strict. The agent reads this file as facts. So it holds ids, digests, integers, ISO
 * instants and fixed enum tokens only, plus two kinds of operator configuration: project ids and a member's label
 * (`github:acme/web` as projects.json stores it, or `local:<basename>` for a folder, the `targetFor` rule), and a label
 * holding a control, format, bidi or unassigned character is replaced by the member's ref. It holds no
 * issue text, no title, no task, no plan `reason` and no path: each is text an agent or a forge user wrote, and the next
 * manager run would read it as if it were a fact. Every value is rebuilt here from named fields, charset-checked, and
 * nothing is spread from a record, a state or a row.
 *
 * Money is integer micro-dollars, from the FLEET-WIDE counters (the `budget:usd:s:*` keys every host reserves and
 * settles in), so the numbers are complete on every host. A counter holds what was spent AND what running jobs still
 * hold: that is the number the next job is admitted against, so it is the one a manager should plan with. Run counts
 * come from the local run history merged with the Valkey run mirror; without a mirror (no `PI_WORKER_NAME`) they are
 * this host's alone, and `fleet.runsComplete` says so. A run record from a NEWER pi-dispatch (issue #761, run-history.mjs
 * `recordReadable`) is not counted, from either source, and makes `fleet.runsComplete` false the same way: a count that
 * reads a record past its stable core could count a field that release gave another meaning.
 *
 * WHAT A PROJECT'S MONEY BOUGHT (issue #1318). Each project row also carries three blocks of counts (portfolio-evidence.mjs
 * holds their shapes): `outcomes30d`, the pull requests its runs of 30 days opened, merged and what a merged one cost,
 * counted by outcomes.mjs from the outcome records (issue #1308) as the Outcomes page counts them; `roadmap`, its lanes and what holds them, read from the roadmap store (`roadmap:<p>` and the last
 * read's facts, `roadmap:<p>:items`), and `itemCost`, what an item it finished cost and how long it took, from its run
 * records grouped by the item they ran on. All three are read here and never written: the snapshot changes no roadmap
 * (`REQ-ROADMAPS`). A source that does not answer makes its block null with `unread` beside it and the job still runs:
 * a manager can plan without them, as it planned before them. `runs7d` and `fleet.runsComplete` are read as before; the
 * days past them, 90 back, are read for `itemCost` alone.
 */

import * as nodeFs from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { AUDIT_OUTCOMES, STATE_WRITERS, memberDollarKeyPrefix } from "./allocation.mjs";
import { dayKey, monthKey, weekKey } from "./budget.mjs";
import { recordCreditMicros } from "./cost-fold.mjs";
import { targetSeparator, isForgeKind } from "./forges.mjs";
import { outcomes30dOf } from "./outcomes.mjs";
import { ITEM_COST_DAYS, ITEM_COST_MIN_ITEMS, OUTCOMES_30D_DAYS, PORTFOLIO_EVIDENCE_KEY, ROADMAP_BLOCK_MODES, ROADMAP_DONE_WINDOW_DAYS, evidenceOf, portfolioEvidenceOf } from "./portfolio-evidence.mjs";
import { OTHER, PLAN_FIELDS, PLAN_RULES, envelopeEntries, scopeRef } from "./priorities.mjs";
import { InfraRetry } from "./processor.mjs";
import { isProjectId } from "./project-id.mjs";
import { roadmapKeys } from "./roadmap-store.mjs";
import { recordReadable } from "./run-history.mjs";
import { RUNS_INDEX_MAX, mergeRuns, readMirrorStart, readMirroredRuns } from "./run-mirror.mjs";
import { scopeDollarKeyPrefix } from "./scoped-limits.mjs";
import { WORK_FORGE_ITEM_RE, WORK_RECORD_VERSION, runBilledMicros, workFactsKey } from "./work-record.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";

/** The snapshot's shape version. */
export const PORTFOLIO_SNAPSHOT_VERSION = 1;
/** The largest snapshot written, in bytes. Over it the job is refused before it spends. */
export const PORTFOLIO_SNAPSHOT_MAX_BYTES = 64 * 1024;
/** The refusal of a job whose snapshot would be larger than `PORTFOLIO_SNAPSHOT_MAX_BYTES`. */
export const PORTFOLIO_SNAPSHOT_OVERSIZE = "portfolio-snapshot-oversize";
/** How far back `runs7d` counts. */
export const RUNS_WINDOW_DAYS = 7;
/** The run outcomes `runs7d` counts. */
export const RUN_OUTCOMES = Object.freeze(["completed", "policy", "failed"]);
/** The `byReason` key a reason that is not a plain token is counted under: the token rule, never the text. */
export const OTHER_REASON = "other";

const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_RE = /^[a-z][a-z0-9-]{0,63}$/;
const HEX16_RE = /^[0-9a-f]{16}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
// What a label may not hold: every control, format character (the bidi controls included), surrogate, private-use or
// unassigned code point, and the line and paragraph separators. Each can change what a reader sees.
const LABEL_REFUSED = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;

const asDate = (now) => (now instanceof Date ? now : new Date(now));
const instant = (value) => (typeof value === "string" && INSTANT_RE.test(value) && Number.isFinite(Date.parse(value)) ? value : null);
const micros = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The envelope window that holds `now`: `{ kind, start, end }`, `end` the first day after it (UTC dates). */
export function windowBounds(kind, now) {
	const d = asDate(now);
	const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
	if (kind === "day") return { kind, start: ymd(day), end: ymd(day + DAY_MS) };
	if (kind === "week") {
		const monday = day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
		return { kind, start: ymd(monday), end: ymd(monday + 7 * DAY_MS) };
	}
	if (kind === "month") return { kind, start: ymd(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)), end: ymd(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) };
	throw new TypeError(`unknown envelope window: ${kind}`);
}

/** A counter key of `prefix` for the envelope window holding `now`, by budget.mjs's own key functions. */
function windowKey(prefix, kind, now) {
	return kind === "day" ? dayKey(now, prefix) : kind === "week" ? weekKey(now, prefix) : monthKey(now, prefix);
}

/** A counter's value as micro-dollars: absent is 0 (nothing reserved yet), anything that is no integer is 0. */
function counterMicros(raw) {
	if (raw === null || raw === undefined) return 0;
	const n = Number(raw);
	return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * A member's label: a forge member as projects.json stores it, a folder as `local:<basename>` (never the path). A label
 * holding a character `LABEL_REFUSED` names, or longer than 200 code points, is the member's ref instead.
 */
export function memberLabel(member) {
	const label = isAbsolute(member) ? `local:${basename(member)}` : member;
	return LABEL_REFUSED.test(label) || [...label].length > 200 ? scopeRef(member) : label;
}

/** An empty `runs7d`. */
function emptyRuns() {
	return { completed: 0, policy: 0, failed: 0, byReason: {} };
}

/** `byReason` with its keys sorted, so the bytes do not depend on the order runs were read in. */
function sortedCounts(counts) {
	return Object.fromEntries(Object.keys(counts).sort().map((k) => [k, counts[k]]));
}

/**
 * Count runs by envelope entry: a record's `project` when the envelope names it, else `_other`. Only the three outcomes
 * and a reason that is a plain token are read; a reason that is not one counts under `other`, so no text a record could
 * carry (a planted title included) reaches the snapshot.
 */
function countRuns(records, entries, sinceMs) {
	const out = Object.fromEntries(entries.map((id) => [id, emptyRuns()]));
	for (const r of records) {
		const at = Date.parse(r?.endedAt ?? r?.startedAt ?? "");
		if (!Number.isFinite(at) || at < sinceMs) continue;
		if (!RUN_OUTCOMES.includes(r?.outcome)) continue;
		const id = isProjectId(r?.project) && r.project !== OTHER && entries.includes(r.project) ? r.project : OTHER;
		const row = out[id];
		row[r.outcome] += 1;
		if (r.reason !== null && r.reason !== undefined) {
			const key = typeof r.reason === "string" && TOKEN_RE.test(r.reason) ? r.reason : OTHER_REASON;
			row.byReason[key] = (row.byReason[key] ?? 0) + 1;
		}
	}
	for (const id of entries) out[id].byReason = sortedCounts(out[id].byReason);
	return out;
}

/** The applied plan as the snapshot shows it, or null for the neutral split (then a plan's `basis` is null). */
function planOf(state) {
	if (typeof state?.planId !== "string" || !HEX16_RE.test(state.planId)) return null;
	return {
		id: state.planId,
		writer: STATE_WRITERS.includes(state.writer) ? state.writer : null,
		appliedAt: instant(state.appliedAt),
		validUntil: instant(state.validUntil),
		clamped: state.clamped === true,
	};
}

/** The last attempt of this trigger's portfolio jobs, from an `alloc:log` row: enum tokens and an id only. */
function lastAttemptOf(row) {
	if (!row || typeof row !== "object") return null;
	const out = {
		at: instant(row.at),
		outcome: AUDIT_OUTCOMES.includes(row.outcome) ? row.outcome : null,
		reason: typeof row.reason === "string" && TOKEN_RE.test(row.reason) ? row.reason : null,
		planId: typeof row.planId === "string" && HEX16_RE.test(row.planId) ? row.planId : null,
	};
	if (PLAN_FIELDS.includes(row.field)) {
		out.field = row.field;
		out.rule = PLAN_RULES.includes(row.rule) ? row.rule : null;
	}
	return out;
}

/** When the next plan may apply: the last plan plus the interval, or null when no writer's plan has applied. */
function planAllowedAfter(state, envelope) {
	const last = Date.parse(state?.lastPlanAt ?? "");
	const hours = envelope?.delegation?.minIntervalHours;
	if (!Number.isFinite(last) || !Number.isInteger(hours)) return null;
	return new Date(last + hours * 60 * 60 * 1000).toISOString();
}

/** A value a store kept as JSON, parsed: null for none, `{ corrupt: true }` for one that does not decode. */
function stored(raw) {
	if (typeof raw !== "string" || raw === "") return null;
	try {
		return JSON.parse(raw);
	} catch {
		return { corrupt: true };
	}
}
const plainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const lane = (roadmap, name) => (Array.isArray(roadmap?.lanes?.[name]) ? roadmap.lanes[name] : []);

/**
 * A project's `roadmap` block (issue #1318): `{ block }`, or `{ why }` for a null one. `settings` is the project's
 * projects.json roadmap block, `record` the stored roadmap (`roadmap:<p>`, `{ id, roadmap, at, writer }`) and `facts` the
 * last read's facts (`roadmap:<p>:items`), each as `stored` parsed it. Counts only, by the Roadmap page's own rules: an
 * item waits when the roadmap in force says whom it waits for (`waitsFor`) and it is on Now, Next or Later; it is blocked
 * when an item the forge says blocks it is still open in the last read; an open pull request is one the last read holds;
 * done is what the last read says closed in the Done window, as done (`completed`, `merged`, or `closed` where the forge
 * keeps no reason), never `not-planned`. The three the last read gives are null while no read is kept.
 */
export function roadmapCountsOf({ settings, record, facts, nowMs }) {
	if (!ROADMAP_BLOCK_MODES.includes(settings?.mode)) return { why: "off" };
	if (record === null || record === undefined) return { why: "none" };
	if (!plainObject(record) || record.corrupt || !plainObject(record.roadmap) || !plainObject(record.roadmap.lanes)) return { why: "unread" };
	const roadmap = record.roadmap;
	const open = ["now", "next", "later"].flatMap((name) => lane(roadmap, name)).filter((ref) => typeof ref === "string");
	const waits = plainObject(roadmap.waitsFor) ? roadmap.waitsFor : {};
	const read = plainObject(facts) && !facts.corrupt && Array.isArray(facts.items) ? facts : null;
	const held = new Map((read?.items ?? []).filter((i) => typeof i?.ref === "string").map((i) => [i.ref, i]));
	const doneSince = nowMs - ROADMAP_DONE_WINDOW_DAYS * DAY_MS;
	return {
		block: {
			mode: settings.mode,
			now: lane(roadmap, "now").length,
			next: lane(roadmap, "next").length,
			later: lane(roadmap, "later").length,
			notPlanned: lane(roadmap, "notPlanned").length,
			waiting: open.filter((ref) => Object.hasOwn(waits, ref) && typeof waits[ref]?.who === "string" && typeof waits[ref]?.since === "string").length,
			blocked: read === null ? null : open.filter((ref) => (Array.isArray(held.get(ref)?.blockedBy) ? held.get(ref).blockedBy : []).some((b) => held.has(b))).length,
			openPullRequests: read === null ? null : read.items.filter((i) => i?.kind === "pr").length,
			done14d: read === null ? null : (Array.isArray(read.done) ? read.done : []).filter((d) => d?.reason !== "not-planned" && Number.isFinite(d?.closedAt) && d.closedAt >= doneSince && d.closedAt <= nowMs).length,
		},
	};
}

/**
 * The item a run record ran on, as the work record and the roadmap spell it (`github:acme/web#12`, lower case), or null:
 * a forge job's `target` (`acme/web#12`) under its `kind`, or a target that is already an item (a council's). A cron
 * run on a repository, a watch's, a folder's and a merge review's (whose record names no forge) are on no item here.
 */
export function runItemOf(record) {
	if (typeof record?.target !== "string") return null;
	const whole = record.target.toLowerCase();
	if (WORK_FORGE_ITEM_RE.test(whole)) return whole;
	if (!isForgeKind(record.kind)) return null;
	const item = `${record.kind}:${record.target}`.toLowerCase();
	return WORK_FORGE_ITEM_RE.test(item) ? item : null;
}

/** The pull request `number` of the repository `item` is in, as an item (`github:acme/web#15`, `gitlab:acme/web!15`), or null. */
function pullRequestItemOf(item, number) {
	const m = /^([a-z]+):(.+)[#!][0-9]+$/.exec(item);
	if (m === null || !Number.isSafeInteger(number) || number < 1) return null;
	const pull = `${m[1]}:${m[2]}${targetSeparator(m[1], "pull_request")}${number}`;
	return WORK_FORGE_ITEM_RE.test(pull) ? pull : null;
}

/** The value at the nearest rank `p` (0 to 1) of ascending integers: one of them, never a mean of two. */
function nearestRank(sorted, p) {
	return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/**
 * When an item closed as done, by the facts the host keeps, or null while that is not known. The roadmap's last read
 * says how it closed (`done`, the Done window's items), and that wins: `completed`, `merged`, and `closed` where the
 * forge keeps no reason (as the roadmap's Done lane draws it), never `not-planned`. Else the item's work record, which
 * its runs wrote (issue #1309): a pull request merged, or an issue closed whose own pull request merged. A work record
 * keeps an issue's close and not how it closed, so an issue closed with no merged pull request may have been closed as
 * not planned, and is no item done. `{ closedAt, startedAt }`, `startedAt` the first run its work record knew of (null
 * with no work record: the first run read stands, and the count says it may be short); `{ newer: true }` for a work
 * record this release cannot read.
 */
function doneOf(item, { done, work }) {
	const d = done.get(item);
	const f = work.get(item);
	const newer = plainObject(f) && Number.isSafeInteger(f.v) && f.v > WORK_RECORD_VERSION;
	const facts = plainObject(f) && f.v === WORK_RECORD_VERSION ? f : null;
	const since = Number.isSafeInteger(facts?.since) ? facts.since : null;
	if (d !== undefined) return d.reason === "not-planned" || !Number.isFinite(d.closedAt) ? null : { closedAt: d.closedAt, startedAt: since };
	if (newer) return { newer: true };
	if (facts === null) return null;
	if (facts.type === "pull_request") return facts.pr?.state === "merged" && Number.isSafeInteger(facts.pr.closedAt ?? facts.closedAt) ? { closedAt: facts.pr.closedAt ?? facts.closedAt, startedAt: since } : null;
	if (facts.type === "issue") return facts.itemState === "closed" && facts.pr?.state === "merged" && Number.isSafeInteger(facts.closedAt) ? { closedAt: facts.closedAt, startedAt: since } : null;
	return null;
}

/**
 * A project's `itemCost` block (issue #1318): `{ block }`, or `{ why }` for a null one. `runs` is the project's run
 * records in the window (`sinceMs` to `nowMs`), `done` what its roadmap's last read says closed (item to `{ closedAt,
 * createdAt, reason }`), `work` each item's work record lane facts, `reachMs` how far back the runs were read (the window,
 * or the run history's retention where that is shorter), `runsComplete` whether they were read whole and `closesKnownMs`
 * how long the host knows an item closed (`ITEM_CLOSES_KNOWN_MS`).
 *
 * An item counts when it closed as done inside the window and at least one of the project's runs ran on it: what it cost
 * is every such run's billed micro-dollars (`runBilledMicros`, the work record's own rule), and how long it took the whole
 * days, rounded up, from its first run to its close. A job's pull request, which its work record joined to the issue,
 * is part of the issue's item: its runs count there, and it is no item of its own. An item that the credit of a plan paid any run of
 * (issue #1606) is none of $0: it is left out, and `creditItems` says how many are, where any is. Median and 80th percentile by nearest
 * rank; fewer than `ITEM_COST_MIN_ITEMS` items is null. `complete` is false where the window is cut (the owner's decision
 * of 9 Dec: bounded by retention and marked incomplete where it cuts): when the runs' reach is shorter than the window
 * (`reachMs` after `sinceMs`), when a close is known for less than the window (an item that closed earlier is not
 * found), when the runs were not read whole, when an item's first run is older than the reach or not known from a work
 * record (its earlier runs may be past retention), or when a work record of a newer release left an item's close unknown.
 */
export function itemCostOf({ runs, done = new Map(), work = new Map(), sinceMs, reachMs, nowMs, runsComplete, closesKnownMs = ITEM_CLOSES_KNOWN_MS }) {
	const byItem = new Map();
	for (const r of runs) {
		const item = runItemOf(r);
		const at = Date.parse(r?.endedAt ?? r?.startedAt ?? "");
		if (item === null || !Number.isFinite(at) || at < sinceMs) continue;
		const start = Date.parse(r?.startedAt ?? r?.endedAt ?? "");
		const micros = runBilledMicros(r);
		const row = byItem.get(item) ?? { first: Number.POSITIVE_INFINITY, micros: 0, onCredit: false };
		row.onCredit ||= recordCreditMicros(r) !== null;
		row.first = Math.min(row.first, start);
		row.micros += Number.isSafeInteger(micros) && micros > 0 ? micros : 0;
		byItem.set(item, row);
	}
	// A job's pull request, joined to its issue: its runs are the issue's.
	for (const [item, row] of [...byItem]) {
		const facts = work.get(item);
		if (facts?.type !== "issue" || !byItem.has(item)) continue;
		const pull = pullRequestItemOf(item, facts.pr?.number);
		const joined = pull !== null && pull !== item ? byItem.get(pull) : undefined;
		if (joined === undefined) continue;
		row.first = Math.min(row.first, joined.first);
		row.micros += joined.micros;
		row.onCredit ||= joined.onCredit;
		byItem.delete(pull);
	}
	const costs = [];
	const days = [];
	let creditItems = 0;
	let complete = runsComplete === true && reachMs <= sinceMs && closesKnownMs >= nowMs - sinceMs;
	for (const [item, row] of byItem) {
		const closed = doneOf(item, { done, work });
		if (closed?.newer) {
			complete = false;
			continue;
		}
		if (closed === null || closed.closedAt < sinceMs || closed.closedAt > nowMs) continue;
		if (row.onCredit) {
			creditItems++;
			continue;
		}
		const first = Math.min(Number.isFinite(row.first) ? row.first : closed.closedAt, closed.startedAt ?? Number.POSITIVE_INFINITY);
		if (closed.startedAt === null || first < reachMs) complete = false;
		costs.push(row.micros);
		days.push(Math.ceil(Math.max(0, closed.closedAt - first) / DAY_MS));
	}
	if (costs.length < ITEM_COST_MIN_ITEMS) return { why: "too-few-items" };
	costs.sort((a, b) => a - b);
	days.sort((a, b) => a - b);
	return { block: { items: costs.length, medianMicros: nearestRank(costs, 0.5), p80Micros: nearestRank(costs, 0.8), medianDays: nearestRank(days, 0.5), p80Days: nearestRank(days, 0.8), ...(creditItems > 0 ? { creditItems } : {}), complete } };
}

/**
 * How long the host knows an item closed (issue #1318): the longer of how long its work record is kept after its last
 * write (`WORK_KEPT_MS`, the look that saw it close being about the last) and the roadmap's Done window. Under
 * `ITEM_COST_DAYS` it cuts the window, so an item cost says it is incomplete until closes are kept longer.
 */
export const ITEM_CLOSES_KNOWN_MS = Math.max(WORK_KEPT_MS, ROADMAP_DONE_WINDOW_DAYS * DAY_MS);

/** How many keys one MGET of the evidence reads at most: a busy fleet's 90 days name thousands of items. */
const EVIDENCE_MGET_MAX = 1000;

/**
 * Read what the two blocks are counted from, for the envelope's projects: each project's stored roadmap and last read
 * (`roadmap:<p>`, `roadmap:<p>:items`), and the work record lane facts of every item `records` ran on, in MGETs of at most
 * `EVIDENCE_MGET_MAX` keys. `{ roadmaps: Map(id -> { record, facts }), work: Map(item -> facts) }`; throws on a Valkey
 * fault, which the caller turns into `unread` blocks.
 */
async function readEvidence(redis, ids, records) {
	const items = [...new Set(records.map(runItemOf).filter((i) => i !== null))];
	const keys = [...ids.flatMap((id) => [roadmapKeys(id).roadmap, roadmapKeys(id).items]), ...items.map((i) => workFactsKey(i))];
	const values = [];
	for (let i = 0; i < keys.length; i += EVIDENCE_MGET_MAX) values.push(...(await redis.mget(...keys.slice(i, i + EVIDENCE_MGET_MAX))));
	// Every value is read by its key's place: a read that answered for fewer keys than it was asked would put one item's
	// facts on another.
	if (values.length !== keys.length) throw new Error("the evidence read answered for another number of keys");
	const roadmaps = new Map(ids.map((id, n) => [id, { record: stored(values[2 * n]), facts: stored(values[2 * n + 1]) }]));
	const work = new Map(items.map((item, n) => [item, stored(values[2 * ids.length + n])]).filter(([, f]) => plainObject(f) && !f.corrupt));
	return { roadmaps, work };
}

/**
 * What makes ANOTHER project's numbers short and not this one's: a word of the report's own counts (outcomes.mjs
 * `OUTCOME_PARTIALS`) that names a run or a pull request the report did attribute. Every other word is about the read
 * itself, or about a run nobody can put in a project, so it stands for every project.
 */
const OUTCOMES_OWN_REASONS = Object.freeze(["outcomes-unread", "pull-requests-cut", "costs-unknown", "touches-unknown"]);
/** No run of the project was followed in the window: its counts are zero, and a cost with nothing merged under it is null. */
const NO_OUTCOMES = Object.freeze({ pullRequests: 0, merged: 0, closedUnmerged: 0, open: 0, firstPass: 0, reverted: 0, noChange: 0, mergedNoTouch: 0, costPerMergedMicros: null, partial: false });

/**
 * A project's `outcomes30d` (issue #1318): `{ block }`, or `{ why }` for a null one. `report` is outcomes.mjs
 * `readOutcomes`'s answer over `OUTCOMES_30D_DAYS`, or null for a read that failed. A project the report holds no run of
 * has zeros only because the report was read; `complete` is then still false where the read was cut.
 */
export function outcomes30dCountsOf(report, id) {
	if (report?.state === "off") return { why: "off" };
	if (report?.state === "not-started") return { why: "not-started" };
	if (report?.state !== "ready" || report.windowDays !== OUTCOMES_30D_DAYS) return { why: "unread" };
	const numbers = report.groups.project.find((g) => g.key === id) ?? NO_OUTCOMES;
	return { block: outcomes30dOf(numbers, { partial: report.coverage.reasons.some((r) => !OUTCOMES_OWN_REASONS.includes(r)) }) };
}

/**
 * Each envelope entry's three blocks, `{ roadmap, roadmapWhy?, itemCost, itemCostWhy?, outcomes30d, outcomes30dWhy? }` (portfolio-evidence.mjs
 * `evidenceOf`), by id. `_other` is no project and has neither. A Valkey fault in their reads makes every block that
 * needed them null and `unread`; a project whose roadmap is off says `off` whatever Valkey answered, since that is
 * projects.json's to say.
 */
async function evidenceRows({ redis, entries, byId, records, runs, reachMs, closesKnownMs, outcomes, nowMs }) {
	const ids = entries.filter((id) => id !== OTHER);
	const sinceMs = nowMs - ITEM_COST_DAYS * DAY_MS;
	const reach = Number.isFinite(reachMs) ? Math.max(reachMs, sinceMs) : sinceMs;
	let read = null;
	try {
		read = await readEvidence(redis, ids, records.filter((r) => isProjectId(r?.project) && ids.includes(r.project)));
	} catch {
		read = null;
	}
	const out = new Map([[OTHER, evidenceOf({ roadmapWhy: "not-a-project", itemCostWhy: "not-a-project", outcomes30d: null, outcomes30dWhy: "not-a-project" })]]);
	for (const id of ids) {
		const settings = byId.get(id)?.roadmap ?? null;
		const r = !ROADMAP_BLOCK_MODES.includes(settings?.mode) ? { why: "off" } : read === null ? { why: "unread" } : roadmapCountsOf({ settings, record: read.roadmaps.get(id).record, facts: read.roadmaps.get(id).facts, nowMs });
		const c =
			read === null
				? { why: "unread" }
				: itemCostOf({ runs: records.filter((x) => x?.project === id), done: doneItemsOf(read.roadmaps.get(id).facts), work: read.work, sinceMs, reachMs: reach, nowMs, runsComplete: (runs.itemsComplete ?? runs.complete) === true, closesKnownMs });
		const o = outcomes30dCountsOf(outcomes, id);
		out.set(id, evidenceOf({ roadmap: r.block ?? null, roadmapWhy: r.why ?? null, itemCost: c.block ?? null, itemCostWhy: c.why ?? null, outcomes30d: o.block ?? null, outcomes30dWhy: o.why ?? null }));
	}
	return out;
}

/**
 * `snapshot` as a snapshot before issue #1318 was, every row without its three blocks (a null one with its why costs about
 * 110 bytes too), and `fleet.blocksOmitted` true, so a manager can tell them left out from a worker that has none.
 */
function withoutEvidence(snapshot) {
	return { ...snapshot, projects: snapshot.projects.map(({ roadmap, roadmapWhy, itemCost, itemCostWhy, outcomes30d, outcomes30dWhy, ...rest }) => rest), fleet: { ...snapshot.fleet, blocksOmitted: true } };
}

/**
 * `snapshot` without `outcomes30d` alone, and `fleet.outcomesOmitted` true: what is left out first, so a fleet whose
 * snapshot held the other two blocks before the third existed keeps them.
 */
function withoutOutcomes(snapshot) {
	return { ...snapshot, projects: snapshot.projects.map(({ outcomes30d, outcomes30dWhy, ...rest }) => rest), fleet: { ...snapshot.fleet, outcomesOmitted: true } };
}

/** The roadmap's Done items of one project's last read, by lower-cased reference, for `itemCostOf`. */
function doneItemsOf(facts) {
	const list = plainObject(facts) && !facts.corrupt && Array.isArray(facts.done) ? facts.done : [];
	return new Map(list.filter((d) => typeof d?.ref === "string").map((d) => [d.ref.toLowerCase(), d]));
}

/**
 * Build the snapshot object. `envelope` and `digest` are this host's (envelope.mjs), `projects` the parsed projects.json,
 * `limits` the parsed scoped-limits.json (a member's spend is read from the key its matched row settles in,
 * `memberDollarKeyPrefix`, the one enforcement uses),
 * `allocation` `{ state, lastAttempt }` (the applied state `alloc:plan` and the newest `alloc:log` row of this trigger's
 * portfolio jobs), `redis` the client the counters are read from (one MGET), `runs` `{ records, complete, itemRecords?,
 * itemsComplete? }` (the merged history of the last 7 days and whether it was read whole; for `itemCost` the runs back to
 * `ITEM_COST_DAYS`, which default to `records`, and whether those were, which defaults to `complete`), `reachMs` how far
 * back that history reaches (the window's start, or the run history's retention where that is shorter), `closesKnownMs`
 * how long a close stays known (`ITEM_CLOSES_KNOWN_MS`), `outcomes` the 30 days' outcome report (null: not read) and `now` the clock. Throws on a Valkey fault in the counters; the caller
 * turns that into an InfraRetry. A fault in the reads of the roadmap and the work records is the blocks' `unread`.
 */
export async function buildPortfolioSnapshot({ envelope, digest, projects = [], limits = null, allocation = {}, redis, runs = { records: [], complete: false }, reachMs = null, closesKnownMs = ITEM_CLOSES_KNOWN_MS, outcomes = null, now }) {
	const at = asDate(now);
	const state = allocation.state ?? null;
	const kind = envelope.window;
	const entries = envelopeEntries(envelope);
	const byId = new Map((Array.isArray(projects) ? projects : []).filter((p) => isProjectId(p?.id)).map((p) => [p.id, p]));

	// Every counter in ONE read: each entry's project key, then each member that has a repo share.
	const keys = [];
	const rows = entries.map((id) => {
		const projectKey = keys.push(windowKey(scopeDollarKeyPrefix(`project:${id}`), kind, at)) - 1;
		const members = id === OTHER ? [] : (byId.get(id)?.members ?? []).filter((m) => typeof m === "string" && m !== "");
		const memberRows = members
			.map((m) => {
				const ref = scopeRef(m);
				const weight = state?.repoWeights?.[id]?.[ref];
				return { ref, label: memberLabel(m), weight: Number.isInteger(weight) ? weight : null, allocation: micros(state?.repos?.[id]?.[ref]), key: Number.isInteger(weight) ? keys.push(windowKey(memberDollarKeyPrefix(m, { limits }), kind, at)) - 1 : null };
			})
			.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
		return { id, projectKey, memberRows };
	});
	const values = keys.length > 0 ? await redis.mget(...keys) : [];
	const records = Array.isArray(runs.records) ? runs.records : [];
	const counted = countRuns(records, entries, at.getTime() - RUNS_WINDOW_DAYS * DAY_MS);
	const evidence = await evidenceRows({ redis, entries, byId, records: Array.isArray(runs.itemRecords) ? runs.itemRecords : records, runs, reachMs, closesKnownMs, outcomes, nowMs: at.getTime() });

	return {
		version: PORTFOLIO_SNAPSHOT_VERSION,
		generatedAt: at.toISOString(),
		window: windowBounds(kind, at),
		envelope: {
			digest: typeof digest === "string" && HEX16_RE.test(digest) ? digest : null,
			totalMicros: envelope.totalMicros,
			maxStepPct: envelope.delegation?.maxStepPct ?? null,
			minIntervalHours: envelope.delegation?.minIntervalHours ?? null,
			maxPlanDays: envelope.delegation?.maxPlanDays ?? null,
			planAllowedAfter: planAllowedAfter(state, envelope),
		},
		plan: planOf(state),
		lastAttempt: lastAttemptOf(allocation.lastAttempt),
		projects: rows.map(({ id, projectKey, memberRows }) => ({
			id,
			floorMicros: envelope.floors[id],
			weight: Number.isInteger(state?.weights?.[id]) ? state.weights[id] : envelope.defaultWeights[id],
			allocationMicros: micros(state?.allocations?.[id]),
			spentMicros: counterMicros(values[projectKey]),
			members: memberRows.map((m) => ({ ref: m.ref, label: m.label, ...(m.weight === null ? {} : { weight: m.weight, allocationMicros: m.allocation, spentMicros: counterMicros(values[m.key]) }) })),
			runs7d: counted[id],
			...evidence.get(id),
		})),
		fleet: { runsComplete: runs.complete === true },
	};
}

/**
 * The run records of this host's history (`PI_LOGS_DIR/*.json`) that ended at or after `sinceMs`: `{ records, complete }`.
 * A file older than the window by its mtime is not opened (a record is written when its run ends). Never throws: a
 * missing directory is no runs, and any other fault reads as `complete: false`. A record from a newer pi-dispatch is
 * left out and counted in `newerSkipped` (present only when there were any), judged against the window by its core
 * times, the rule `countRuns` reads.
 */
export function readLocalRuns({ logsDir, sinceMs, fs = nodeFs }) {
	let names;
	try {
		names = fs.readdirSync(logsDir);
	} catch (error) {
		return { records: [], complete: error?.code === "ENOENT" };
	}
	const records = [];
	let complete = true;
	let newerSkipped = 0;
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		try {
			const st = fs.statSync(join(logsDir, name));
			if (!st.isFile() || st.mtimeMs < sinceMs) continue;
			const rec = JSON.parse(fs.readFileSync(join(logsDir, name), "utf8"));
			if (!rec || typeof rec !== "object" || typeof rec.jobId !== "string") continue;
			if (recordReadable(rec)) records.push(rec);
			else if (Date.parse(rec.endedAt ?? rec.startedAt ?? "") >= sinceMs) newerSkipped++;
		} catch (error) {
			// A record reaped between the listing and the read is simply gone; anything else leaves the count short.
			if (error?.code !== "ENOENT") complete = false;
		}
	}
	return { records, complete, ...(newerSkipped > 0 ? { newerSkipped } : {}) };
}

/**
 * What `itemCost` keeps of a run record (issue #1318): the fields `runItemOf` and `runBilledMicros` read and its times, or
 * null for a run on no item or of no project. The days past the last 7 are kept in this form alone, so 90 days of a busy
 * host's records are never held whole.
 */
export function itemRunOf(record) {
	if (!isProjectId(record?.project) || runItemOf(record) === null) return null;
	const micros = runBilledMicros(record);
	const credit = recordCreditMicros(record);
	return { jobId: record.jobId, project: record.project, kind: record.kind ?? null, target: record.target, startedAt: record.startedAt ?? null, endedAt: record.endedAt ?? null, dollars: { settledMicros: Number.isSafeInteger(micros) ? micros : null }, ...(credit === null ? {} : { planCredit: { settledMicros: credit } }) };
}

/**
 * This host's run records (`PI_LOGS_DIR/*.json`) that ended after `sinceMs` and at or before `untilMs`, read without
 * holding the event loop (issue #1318: the days past the last 7, for `itemCost` alone): every stat and read is awaited,
 * and each record is kept as `itemRunOf` keeps it. `{ records, complete }`; never throws, a missing directory is no runs,
 * any other fault, and a record from a newer pi-dispatch, reads as `complete: false`.
 */
export async function readLocalItemRuns({ logsDir, sinceMs, untilMs, fs = nodeFs.promises }) {
	let names;
	try {
		names = await fs.readdir(logsDir);
	} catch (error) {
		return { records: [], complete: error?.code === "ENOENT" };
	}
	const records = [];
	let complete = true;
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		try {
			const st = await fs.stat(join(logsDir, name));
			if (!st.isFile() || st.mtimeMs < sinceMs) continue;
			const rec = JSON.parse(await fs.readFile(join(logsDir, name), "utf8"));
			if (!rec || typeof rec !== "object" || typeof rec.jobId !== "string") continue;
			const at = Date.parse(rec.endedAt ?? rec.startedAt ?? "");
			if (!(at > sinceMs && at <= untilMs)) continue;
			if (!recordReadable(rec)) complete = false;
			else {
				const kept = itemRunOf(rec);
				if (kept !== null) records.push(kept);
			}
		} catch (error) {
			if (error?.code !== "ENOENT") complete = false;
		}
	}
	return { records, complete };
}

/**
 * The runs of the days past the last 7, back to `sinceMs`, for `itemCost` alone (issue #1318): `{ records, complete }`,
 * each record as `itemRunOf` keeps it. From the mirror, one read of the index between the two instants; this host's files
 * only when that read was not whole or there is no mirror. A read is whole when it answered in full AND the index holds
 * every run back to `sinceMs` (`readMirrorStart`: its trusted start and its last trim at or before it): a mirror armed
 * since, or refilling after a lost Valkey, holds none of this host's older runs, which its files still do. Never throws:
 * a read that fails or is cut short, a newer release's record, and no mirror at all make `complete` false, and nothing else.
 */
async function readOlderItemRuns({ mirror, readMirror, mirrorStart, redis, indexMax, logsDir, fsp, sinceMs, untilMs, nowMs }) {
	const fromMirror = [];
	let whole = false;
	let complete = mirror === true;
	if (mirror) {
		try {
			const read = await readMirror(redis, { limit: indexMax, sinceMs, untilMs, now: () => nowMs });
			for (const r of Array.isArray(read?.runs) ? read.runs : []) {
				if (recordReadable(r)) {
					const kept = itemRunOf(r);
					if (kept !== null) fromMirror.push(kept);
				} else if (r !== null && typeof r === "object" && !Array.isArray(r)) complete = false;
			}
			if (read?.degraded === "ok" || read?.degraded === "off") {
				const start = await mirrorStart(redis, { nowMs });
				whole = Number.isFinite(start?.startMs) && start.startMs <= sinceMs && (start.horizonMs === null || start.horizonMs <= sinceMs);
			}
		} catch {
			whole = false;
		}
		if (!whole) complete = false;
	}
	if (whole) return { records: fromMirror, complete };
	const local = await readLocalItemRuns({ logsDir, sinceMs, untilMs, fs: fsp });
	return { records: mergeRuns(local.records, fromMirror, { limit: Number.POSITIVE_INFINITY }), complete: complete && local.complete };
}

/**
 * The prepare-time builder the wiring hands `prepareLocalWorkspace` (through `makePrepareWorkspace`), as
 * `(job) => null | { body } | { outcome: "policy", reason }`. Called only for a job the processor confirmed as a
 * portfolio job at pickup, and it confirms again here: the LIVE triggers file must still flag the job's entry
 * (`checkPortfolioFlag`), else nothing is written and null comes back. Null too when this host has no envelope any more:
 * the plan would be refused as `delegation-off`, so there is nothing true to show.
 *
 * Every Valkey read (the reconcile, `alloc:log`, the counters) that fails throws InfraRetry: the job has not reserved
 * anything yet, so it is retried rather than run on a snapshot with holes. The run mirror is a view and never throws; a
 * mirror that could not be read makes `runsComplete` false. A snapshot over 64 KiB is refused as
 * `portfolio-snapshot-oversize`, before any spend, and the log line names the project count.
 *
 * `indexMax` is this host's run index cap (`PI_RUN_MIRROR_MAX_RUNS`, issue #761), the most the mirror read asks for.
 * Every writer trims the shared index to its own cap, this host included, so a read of this many is the whole index
 * unless a peer with a larger cap has written since this host last did; a read cut short says `truncated`, which makes
 * `runsComplete` false rather than leaving a short count unflagged.
 *
 * Issue #1318: `runs7d` and `runsComplete` come from the 7 days' read exactly as before. The days past them, back to
 * `ITEM_COST_DAYS`, are read after it for `itemCost` alone (`readOlderItemRuns`: the mirror between the two instants, and
 * this host's files without holding the event loop where that read was not whole), so a cut or failed longer read makes
 * `itemCost` incomplete and changes nothing else. `retentionDays` is this host's `PI_LOG_RETENTION_DAYS` (0 keeps every
 * record), the history's reach where it is shorter than the window. `closesKnownMs` is how long a close stays known
 * (`ITEM_CLOSES_KNOWN_MS`), a seam for the tests of a future where it is longer. `readOutcomes` is `({ now, windowDays }) =>
 * report` (outcomes.mjs), wired with this host's facts; one that throws leaves `outcomes30d` null and `unread`, and the job
 * runs on without it. A snapshot that is written leaves a copy of its three blocks per
 * project in `alloc:snapshot` (`PORTFOLIO_EVIDENCE_KEY`), what the console's Budget split draws as "what the last snapshot
 * gave". The copy is a view: a write that fails is logged and costs the job nothing. `queueJobId` names the job there.
 */
export function makePortfolioSnapshot({ checkPortfolioFlag, governing, projects = () => [], limits = () => null, allocation, redis, logsDir, mirror = false, readMirror = readMirroredRuns, mirrorStart = readMirrorStart, indexMax = RUNS_INDEX_MAX, retentionDays = 0, closesKnownMs = ITEM_CLOSES_KNOWN_MS, readOutcomes = null, fs = nodeFs, now = () => new Date(), log = () => {} }) {
	return async function portfolioSnapshot(job, { queueJobId = null } = {}) {
		const flagged = await Promise.resolve()
			.then(() => checkPortfolioFlag(job))
			.catch(() => false);
		if (flagged !== true) {
			log("portfolio_snapshot_skipped", { why: "flag-not-live" });
			return null;
		}
		const g = governing?.() ?? null;
		if (!g?.envelope) {
			log("portfolio_snapshot_skipped", { why: "no-envelope" });
			return null;
		}
		const at = now();
		const nowMs = at.getTime();
		const sinceMs = nowMs - RUNS_WINDOW_DAYS * DAY_MS;
		const readSinceMs = nowMs - ITEM_COST_DAYS * DAY_MS;
		const keptDays = Number.isSafeInteger(retentionDays) && retentionDays > 0 ? retentionDays : ITEM_COST_DAYS;
		const reachMs = Math.max(readSinceMs, nowMs - keptDays * DAY_MS);
		let snapshot;
		try {
			const { state } = await allocation.reconcile({ envelope: g.envelope, digest: g.digest, now: at });
			if (!state) throw new Error("the applied state was written by a newer build");
			const last = await allocation.lastAttempt({ kind: "portfolio-job", triggerId: job?.trigger?.id });
			const local = readLocalRuns({ logsDir, sinceMs, fs });
			let mirrored = [];
			let complete = false;
			let newerSkipped = local.newerSkipped ?? 0;
			if (mirror) {
				const read = await readMirror(redis, { limit: indexMax, sinceMs, now: () => nowMs });
				for (const r of Array.isArray(read?.runs) ? read.runs : []) {
					if (recordReadable(r)) mirrored.push(r);
					else if (r !== null && typeof r === "object" && !Array.isArray(r)) newerSkipped++;
				}
				complete = local.complete && (read.degraded === "ok" || read.degraded === "off");
			}
			// A newer release's record left out of the counts leaves them short, which is what `runsComplete` says.
			if (newerSkipped > 0) complete = false;
			const records = mergeRuns(local.records, mirrored, { limit: Number.POSITIVE_INFINITY });
			// Issue #1318: the days past the 7, for itemCost alone, after the 7 days' read and whatever it said.
			const older = await readOlderItemRuns({ mirror, readMirror, mirrorStart, redis, indexMax, logsDir, fsp: fs.promises ?? nodeFs.promises, sinceMs: readSinceMs, untilMs: sinceMs, nowMs });
			const itemRecords = mergeRuns(records.map(itemRunOf).filter((r) => r !== null), older.records, { limit: Number.POSITIVE_INFINITY });
			const outcomes = readOutcomes === null ? null : await Promise.resolve().then(() => readOutcomes({ now: () => nowMs, windowDays: OUTCOMES_30D_DAYS })).catch(() => null);
			snapshot = await buildPortfolioSnapshot({ envelope: g.envelope, digest: g.digest, projects: projects(), limits: limits(), allocation: { state, lastAttempt: last }, redis, runs: { records, complete, itemRecords, itemsComplete: complete && older.complete }, reachMs, closesKnownMs, outcomes, now: at });
		} catch (error) {
			log("portfolio_snapshot_failed", { code: typeof error?.code === "string" ? error.code : "error" });
			throw new InfraRetry("the portfolio snapshot could not be read", { cause: error });
		}
		let body = JSON.stringify(snapshot, null, 2);
		let bytes = Buffer.byteLength(body, "utf8");
		if (bytes > PORTFOLIO_SNAPSHOT_MAX_BYTES) {
			// Issue #1318: the three blocks add up to about 750 bytes a project, and projects.json sets no project count. A
			// snapshot that fits without the outcomes is written without them (`fleet.outcomesOmitted`), else without all three
			// (`fleet.blocksOmitted`), rather than refusing a manager that ran before they existed.
			let without;
			let smaller;
			let smallerBytes;
			for (const leaner of [withoutOutcomes, withoutEvidence]) {
				without = leaner(snapshot);
				smaller = JSON.stringify(without, null, 2);
				smallerBytes = Buffer.byteLength(smaller, "utf8");
				if (smallerBytes <= PORTFOLIO_SNAPSHOT_MAX_BYTES) break;
			}
			if (smallerBytes > PORTFOLIO_SNAPSHOT_MAX_BYTES) {
				log("refused_portfolio_snapshot_oversize", { projects: snapshot.projects.length, bytes: smallerBytes, max: PORTFOLIO_SNAPSHOT_MAX_BYTES });
				return { outcome: "policy", reason: PORTFOLIO_SNAPSHOT_OVERSIZE };
			}
			log("portfolio_snapshot_blocks_dropped", { blocks: without.fleet.blocksOmitted === true ? "all" : "outcomes30d", projects: snapshot.projects.length, bytes, max: PORTFOLIO_SNAPSHOT_MAX_BYTES });
			snapshot = without;
			body = smaller;
			bytes = smallerBytes;
		}
		// Not awaited: the copy is a view, and a Valkey that stopped answering since the reads above (a BullMQ connection queues
		// a command forever) must not hold the job's prepare.
		const copy = JSON.stringify(portfolioEvidenceOf(snapshot, { jobId: queueJobId, triggerId: job?.trigger?.id ?? null }));
		Promise.resolve()
			.then(() => redis.set(PORTFOLIO_EVIDENCE_KEY, copy))
			.catch((error) => log("portfolio_evidence_unwritten", { code: typeof error?.code === "string" ? error.code : "error" }));
		return { body };
	};
}
