import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { envelopeDigest, parseEnvelope } from "../src/envelope.mjs";
import {
	ITEM_COST_DAYS,
	ITEM_COST_FIELDS,
	ITEM_COST_MIN_ITEMS,
	ITEM_COST_NULL_WHYS,
	OUTCOMES_30D_FIELDS,
	OUTCOMES_30D_NULL_WHYS,
	PORTFOLIO_EVIDENCE_KEY,
	ROADMAP_BLOCK_MODES,
	ROADMAP_COUNT_FIELDS,
	ROADMAP_NULL_WHYS,
	evidenceOf,
	parsePortfolioEvidence,
	portfolioEvidenceOf,
} from "../src/portfolio-evidence.mjs";
import { ITEM_CLOSES_KNOWN_MS, PORTFOLIO_SNAPSHOT_MAX_BYTES, PORTFOLIO_SNAPSHOT_OVERSIZE, buildPortfolioSnapshot, itemCostOf, itemRunOf, makePortfolioSnapshot, outcomes30dCountsOf, readLocalItemRuns, roadmapCountsOf, runItemOf } from "../src/portfolio-snapshot.mjs";
import { computeOutcomes } from "../src/outcomes.mjs";
import { ROADMAP_MODES } from "../src/roadmap-plan.mjs";
import { roadmapKeys } from "../src/roadmap-store.mjs";
import { workFactsKey } from "../src/work-record.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1318: a project's roadmap and the measured cost of the items it finished, in the portfolio snapshot
// (INT-CONTAINER-JOB-INPUTS). Every subject takes an injected `now`, always.

const USD = 1_000_000;
const DAY = 86_400_000;
const NOW = new Date("2026-10-07T06:00:03.000Z");
const T = NOW.getTime();
const iso = (ms) => new Date(ms).toISOString();
const TITLE = "Fix the login bug before Friday";
const PROJECTS = [
	{ id: "shop", members: ["github:acme/web"], roadmap: { mode: "keep", goals: TITLE } },
	{ id: "platform", members: ["github:acme/infra"] },
];
const ENVELOPE = parseEnvelope(
	JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { shop: "10", platform: "10" }, defaultWeights: { _other: 0 }, delegation: { enabled: true, writers: ["portfolio-job"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }),
	"/e/envelope.json",
	{ projects: PROJECTS, maxCostMicros: 2 * USD },
);
const DIGEST = envelopeDigest(ENVELOPE);
const STATE = { version: 1, planId: null, writer: "default", weights: { _other: 0, platform: 1, shop: 1 }, allocations: { _other: 0, platform: 50 * USD, shop: 50 * USD }, repoWeights: {}, repos: {} };

const web = (n) => `github:acme/web#${n}`;
const infra = (n) => `github:acme/infra#${n}`;

/** Shop's roadmap: two in Now, one in Next, three in Later, one not planned; a wait on Now and one on Not planned. */
const ROADMAP = {
	id: "0123456789abcdef",
	roadmap: {
		lanes: { now: [web(1), web(2)], next: [web(3)], later: [web(4), web(5), web(6)], notPlanned: [{ ref: web(7), why: TITLE }] },
		why: { [web(1)]: TITLE },
		waitsFor: { [web(1)]: { who: "owner", since: "2026-10-01", why: TITLE }, [web(7)]: { who: "owner", since: "2026-10-01" } },
		forecast: {},
	},
	at: iso(T - DAY),
	writer: { kind: "person", by: TITLE },
};
/** The last read: #1 blocked by #9, which is open; #3 by #99, which is not; two open pull requests; Done of 14 days and older. */
const FACTS = {
	at: iso(T - 3600_000),
	cut: false,
	repos: [{ member: "github:acme/web", state: "read", done: "read" }],
	items: [
		{ ref: web(1), member: "github:acme/web", kind: "issue", blockedBy: [web(9)], blocks: [], title: TITLE },
		{ ref: web(3), member: "github:acme/web", kind: "issue", blockedBy: [web(99)], blocks: [] },
		{ ref: web(9), member: "github:acme/web", kind: "issue", blockedBy: [], blocks: [web(1)] },
		{ ref: web(20), member: "github:acme/web", kind: "pr", blockedBy: [], blocks: [] },
		{ ref: web(21), member: "github:acme/web", kind: "pr", blockedBy: [], blocks: [] },
	],
	done: [
		{ ref: web(40), member: "github:acme/web", kind: "issue", createdAt: T - 20 * DAY, closedAt: T - 1 * DAY, reason: "completed" },
		{ ref: web(41), member: "github:acme/web", kind: "pr", createdAt: T - 20 * DAY, closedAt: T - 2 * DAY, reason: "merged" },
		{ ref: web(42), member: "github:acme/web", kind: "issue", createdAt: T - 20 * DAY, closedAt: T - 3 * DAY, reason: "closed" },
		{ ref: web(43), member: "github:acme/web", kind: "issue", createdAt: T - 20 * DAY, closedAt: T - 4 * DAY, reason: "not-planned" },
		{ ref: web(44), member: "github:acme/web", kind: "issue", createdAt: T - 30 * DAY, closedAt: T - 15 * DAY, reason: "completed" },
	],
};

/** A run on `item` (`acme/infra#11`), billed `micros`, started `startDaysAgo` and ended an hour later. */
const run = (project, target, micros, startDaysAgo, extra = {}) => ({ jobId: `j-${target}-${startDaysAgo}`, kind: "github", target, project, outcome: "completed", startedAt: iso(T - startDaysAgo * DAY), endedAt: iso(T - startDaysAgo * DAY + 3600_000), dollars: { reservedMicros: 2 * USD, settledMicros: micros, basis: "metered", modelBasis: null }, flow: TITLE, ...extra });
/**
 * An issue's work record lane facts: closed `closedDaysAgo`, first run `sinceDaysAgo`, by its own pull request merged then
 * (numbered 100,000 past the issue, which no run here is on).
 */
const issueFacts = (item, closedDaysAgo, sinceDaysAgo, extra = {}) => ({ v: 1, item, type: "issue", project: "platform", pr: { number: Number(item.split("#")[1]) + 100_000, state: "merged", draft: false, ours: true, closedAt: T - closedDaysAgo * DAY, movedAt: null }, itemState: "closed", closedAt: T - closedDaysAgo * DAY, since: T - sinceDaysAgo * DAY, spentMicros: 0, title: TITLE, ...extra });
/** A close known for the whole window: what lets a test see `complete` true, which no host gives yet (`ITEM_CLOSES_KNOWN_MS`). */
const KNOWN = ITEM_COST_DAYS * DAY;

/**
 * Platform, which keeps no roadmap: six issues closed as done, each with its runs (#15 twice, #16 with its own pull request's
 * run joined in), one still open and one pull request closed unmerged. Costs 0.1 to 0.7 dollars, days 1 to 10.
 */
const PLATFORM_RUNS = [
	run("platform", "acme/infra#11", 100_000, 2),
	run("platform", "acme/infra#12", 200_000, 6),
	run("platform", "acme/infra#13", 300_000, 8),
	run("platform", "acme/infra#14", 400_000, 20),
	run("platform", "acme/infra#15", 250_000, 9),
	run("platform", "acme/infra#15", 250_000, 7),
	run("platform", "acme/infra#16", 600_000, 12),
	run("platform", "acme/infra#30", 100_000, 8),
	run("platform", "acme/infra#17", 900_000, 3),
	run("platform", "acme/infra#31", 900_000, 3),
];
const PLATFORM_WORK = {
	[infra(11)]: issueFacts(infra(11), 2 - 1 / 24 - 1 / 48, 2),
	[infra(12)]: issueFacts(infra(12), 4, 6),
	[infra(13)]: issueFacts(infra(13), 4.5, 8),
	[infra(14)]: issueFacts(infra(14), 10, 20),
	[infra(15)]: issueFacts(infra(15), 4, 9),
	[infra(16)]: issueFacts(infra(16), 6, 12, { pr: { number: 30, state: "merged", draft: false, ours: true, closedAt: T - 6 * DAY, movedAt: null } }),
	[infra(17)]: issueFacts(infra(17), 0, 3, { itemState: "open", closedAt: null, pr: null }),
	[infra(31)]: { v: 1, item: infra(31), type: "pull_request", project: "platform", pr: { number: 31, state: "closed", closedAt: T - DAY }, itemState: "closed", closedAt: T - DAY, since: T - 3 * DAY },
};
const PLATFORM_COST = { items: 6, medianMicros: 300_000, p80Micros: 500_000, medianDays: 4, p80Days: 6, complete: true };

/** Valkey as the snapshot reads it: counters, the roadmap's keys and the work records' facts, by MGET. */
function fakeRedis(values = {}, { failOn = null } = {}) {
	const calls = [];
	const written = {};
	return {
		calls,
		written,
		async mget(...keys) {
			calls.push(keys);
			if (failOn && keys.some((k) => failOn.test(k))) throw Object.assign(new Error("down"), { code: "ECONNREFUSED" });
			return keys.map((k) => (values[k] === undefined ? null : typeof values[k] === "string" ? values[k] : JSON.stringify(values[k])));
		},
		async set(key, value) {
			written[key] = value;
			return "OK";
		},
	};
}
const VALKEY = { [roadmapKeys("shop").roadmap]: ROADMAP, [roadmapKeys("shop").items]: FACTS, ...Object.fromEntries(Object.entries(PLATFORM_WORK).map(([item, f]) => [workFactsKey(item), f])) };

/** An outcome record of shop's: one run on pull request `n`, merged at its own head, as outcome-record.mjs writes one. */
const outcome = (runId, n, over = {}) => ({ v: 1, runId, repo: "github:acme/web", kind: "github", branch: "issue", endedAt: iso(T - 5 * DAY), before: "a".repeat(40), head: "b".repeat(40), change: "pushed", pullRequest: n, openedAt: iso(T - 5 * DAY), checks: null, afterChecks: null, checksEditable: null, review: null, delivery: "merged", mergedAt: iso(T - 4 * DAY), mergeSeenAt: iso(T - 4 * DAY), mergeCommit: "c".repeat(40), mergedBy: "other", firstPass: true, after: "stable", revertedAt: null, requests: 1, looks: [{ step: "delivery-1d", at: iso(T - 4 * DAY), read: true }], ...over });
const outcomeRun = (runId, project, micros) => ({ jobId: runId, kind: "github", target: "acme/web#1", project, outcome: "completed", exitCode: 0, startedAt: iso(T - 5 * DAY - 3600_000), endedAt: iso(T - 5 * DAY), jobCreatedAt: iso(T - 5 * DAY - 3700_000), dollars: { settledMicros: micros } });
const SHOP_OUTCOMES = [outcome("s1", 11), outcome("s2", 12, { after: "reverted", revertedAt: iso(T - 3 * DAY) }), outcome("s3", null, { change: "none", head: "a".repeat(40), openedAt: null, delivery: "none", mergedAt: null, mergeSeenAt: null, mergeCommit: null, mergedBy: null, firstPass: null, after: null, looks: [] })];
const SHOP_OUTCOME_RUNS = [outcomeRun("s1", "shop", 400_000), outcomeRun("s2", "shop", 800_000), outcomeRun("s3", "shop", 100_000)];
const reportOf = (over = {}, extra = {}) => ({ ...computeOutcomes({ outcomes: SHOP_OUTCOMES, records: SHOP_OUTCOME_RUNS, nowMs: T, windowDays: 30, coverage: { fromMs: T - 60 * DAY, touchFromMs: T - 60 * DAY, reasons: [] }, ...over }), state: "ready", ...extra });
const OUTCOMES = reportOf();
const build = (over = {}) => buildPortfolioSnapshot({ envelope: ENVELOPE, digest: DIGEST, projects: PROJECTS, allocation: { state: STATE, lastAttempt: null }, redis: fakeRedis(VALKEY), runs: { records: PLATFORM_RUNS, complete: true }, closesKnownMs: KNOWN, now: NOW, ...over });
const row = (snap, id) => snap.projects.find((p) => p.id === id);

test("a project's roadmap block counts its lanes, waits, blocked items, open pull requests and Done of 14 days (#1318)", async () => {
	const snap = await build();
	assert.deepEqual(row(snap, "shop").roadmap, { mode: "keep", now: 2, next: 1, later: 3, notPlanned: 1, waiting: 1, blocked: 1, openPullRequests: 2, done14d: 3 });
	assert.equal(Object.hasOwn(row(snap, "shop"), "roadmapWhy"), false, "a why only beside a null");
	assert.deepEqual(Object.keys(row(snap, "shop").roadmap), ["mode", ...ROADMAP_COUNT_FIELDS], "the fields in the order the spec names them");
});

test("a null roadmap says why: off, none, unread, and not-a-project for _other (#1318)", async () => {
	const snap = await build();
	assert.deepEqual([row(snap, "platform").roadmap, row(snap, "platform").roadmapWhy], [null, "off"], "projects.json keeps none");
	assert.deepEqual([row(snap, "_other").roadmap, row(snap, "_other").roadmapWhy, row(snap, "_other").itemCost, row(snap, "_other").itemCostWhy], [null, "not-a-project", null, "not-a-project"]);
	const off = await build({ projects: [{ ...PROJECTS[0], roadmap: { mode: "off" } }, PROJECTS[1]] });
	assert.equal(row(off, "shop").roadmapWhy, "off", "a roadmap switched off is none, whatever the store still holds");
	const none = await build({ redis: fakeRedis({ ...VALKEY, [roadmapKeys("shop").roadmap]: undefined }) });
	assert.deepEqual([row(none, "shop").roadmap, row(none, "shop").roadmapWhy], [null, "none"], "on, and its first update has not run");
	for (const bad of ["{not json", JSON.stringify({ id: "x", roadmap: { lanes: "now" } }), JSON.stringify([1])]) {
		const snap2 = await build({ redis: fakeRedis({ ...VALKEY, [roadmapKeys("shop").roadmap]: bad }) });
		assert.deepEqual([row(snap2, "shop").roadmap, row(snap2, "shop").roadmapWhy], [null, "unread"], bad);
	}
	assert.deepEqual(roadmapCountsOf({ settings: { mode: "advise" }, record: null, facts: null, nowMs: T }), { why: "none" });
	assert.deepEqual(roadmapCountsOf({ settings: { mode: "off" }, record: ROADMAP, facts: FACTS, nowMs: T }), { why: "off" });
	assert.deepEqual(roadmapCountsOf({ settings: null, record: ROADMAP, facts: FACTS, nowMs: T }), { why: "off" });
	for (const mode of ROADMAP_MODES) assert.equal(ROADMAP_BLOCK_MODES.includes(mode), mode !== "off", mode);
});

test("with no read of its items yet, a roadmap's blocked, open pull requests and Done are null, never zero (#1318)", async () => {
	const snap = await build({ redis: fakeRedis({ ...VALKEY, [roadmapKeys("shop").items]: undefined }) });
	assert.deepEqual(row(snap, "shop").roadmap, { mode: "keep", now: 2, next: 1, later: 3, notPlanned: 1, waiting: 1, blocked: null, openPullRequests: null, done14d: null });
});

test("itemCost of a project with no roadmap: its issues closed as done, their runs' billed dollars and days, median and 80th percentile (#1318)", async () => {
	const snap = await build();
	assert.deepEqual(row(snap, "platform").itemCost, PLATFORM_COST);
	assert.deepEqual(Object.keys(row(snap, "platform").itemCost), [...ITEM_COST_FIELDS, "complete"]);
	assert.equal(Object.hasOwn(row(snap, "platform"), "itemCostWhy"), false);
});

test("itemCost: a job's pull request joined to its issue is part of that item, never one of its own (#1318)", () => {
	// #30 merged, and its work record says so: joined to #16 (whose record names it), its run is #16's and it is no item.
	const work = new Map(Object.entries({ ...PLATFORM_WORK, [infra(30)]: { v: 1, item: infra(30), type: "pull_request", project: "platform", pr: { number: 30, state: "merged", closedAt: T - 6 * DAY }, itemState: "closed", closedAt: T - 6 * DAY, since: T - 8 * DAY } }));
	const args = { runs: PLATFORM_RUNS, work, sinceMs: T - ITEM_COST_DAYS * DAY, reachMs: T - ITEM_COST_DAYS * DAY, nowMs: T, runsComplete: true, closesKnownMs: KNOWN };
	assert.deepEqual(itemCostOf(args).block, PLATFORM_COST);
	// Not joined (its issue's record names another pull request), #30 is a merged pull request of its own: seven items.
	const unjoined = new Map(work);
	unjoined.set(infra(16), { ...work.get(infra(16)), pr: { ...work.get(infra(16)).pr, number: 516 } });
	assert.deepEqual(itemCostOf({ ...args, work: unjoined }).block, { items: 7, medianMicros: 300_000, p80Micros: 500_000, medianDays: 4, p80Days: 6, complete: true });
});

test("an issue its work record says closed counts as done only where its own pull request merged or the roadmap says done (#1318)", () => {
	const work = new Map(Object.entries(PLATFORM_WORK));
	const args = { runs: PLATFORM_RUNS, work, sinceMs: T - ITEM_COST_DAYS * DAY, reachMs: T - ITEM_COST_DAYS * DAY, nowMs: T, runsComplete: true, closesKnownMs: KNOWN };
	assert.equal(itemCostOf(args).block.items, 6);
	// #11 closed with no pull request, or with one closed unmerged: how it closed is not known (it may be not planned).
	for (const pr of [null, { number: 511, state: "closed", closedAt: T - DAY }, { number: 511, state: "open" }]) {
		const unknown = new Map(work);
		unknown.set(infra(11), { ...work.get(infra(11)), pr });
		assert.equal(itemCostOf({ ...args, work: unknown }).block.items, 5, JSON.stringify(pr));
		// The roadmap's Done saying it was done counts it again; saying it closed with no reason the forge kept, too.
		for (const reason of ["completed", "closed"]) {
			const done = new Map([[infra(11), { ref: infra(11), closedAt: T - DAY, createdAt: T - 3 * DAY, reason }]]);
			assert.equal(itemCostOf({ ...args, work: unknown, done }).block.items, 6, reason);
		}
	}
});

test("itemCost leaves out what did not close as done: open, not planned by the roadmap, a pull request closed unmerged, closed or run outside 90 days (#1318)", () => {
	const work = new Map(Object.entries(PLATFORM_WORK));
	const args = { runs: PLATFORM_RUNS, work, sinceMs: T - ITEM_COST_DAYS * DAY, reachMs: T - ITEM_COST_DAYS * DAY, nowMs: T, runsComplete: true, closesKnownMs: KNOWN };
	assert.equal(itemCostOf(args).block.items, 6, "#17 is open, #31 closed unmerged");
	// The roadmap's own word on how it closed wins over the work record's closed.
	const notPlanned = new Map([[infra(11), { ref: infra(11), closedAt: T - DAY, createdAt: T - 3 * DAY, reason: "not-planned" }]]);
	assert.equal(itemCostOf({ ...args, done: notPlanned }).block.items, 5);
	const old = new Map(work);
	old.set(infra(12), { ...work.get(infra(12)), closedAt: T - 91 * DAY });
	assert.equal(itemCostOf({ ...args, work: old }).block.items, 5, "closed before the window");
	assert.deepEqual(itemCostOf({ ...args, work: old, done: notPlanned }), { why: "too-few-items" });
	// A run older than the window is not this window's: #14's only run, moved to 95 days ago, leaves it without one.
	const before = PLATFORM_RUNS.map((r) => (r.target === "acme/infra#14" ? { ...r, startedAt: iso(T - 95 * DAY), endedAt: iso(T - 95 * DAY + 3600_000) } : r));
	assert.equal(itemCostOf({ ...args, runs: before }).block.items, 5);
});

test("at least five items: four is null with too-few-items, five gives numbers (#1318)", () => {
	assert.equal(ITEM_COST_MIN_ITEMS, 5);
	const work = new Map(Object.entries(PLATFORM_WORK));
	const args = { work, sinceMs: T - ITEM_COST_DAYS * DAY, reachMs: T - ITEM_COST_DAYS * DAY, nowMs: T, runsComplete: true, closesKnownMs: KNOWN };
	const five = PLATFORM_RUNS.filter((r) => r.target !== "acme/infra#11");
	assert.equal(itemCostOf({ ...args, runs: five }).block.items, 5);
	const four = five.filter((r) => r.target !== "acme/infra#12");
	assert.deepEqual(itemCostOf({ ...args, runs: four }), { why: "too-few-items" });
});

test("itemCost.complete is false when the runs were not read whole, when an item's first run is past the history's reach, or a newer work record hid a close (#1318)", async () => {
	assert.equal(row(await build({ runs: { records: PLATFORM_RUNS, complete: true, itemsComplete: false } }), "platform").itemCost.complete, false, "the 90 days were not read whole");
	assert.equal(row(await build({ runs: { records: PLATFORM_RUNS, complete: false } }), "platform").itemCost.complete, false, "itemsComplete defaults to runsComplete");
	// The window read whole: whole. An item whose work record knew a first run before the reach: not.
	assert.equal(row(await build({ reachMs: T - 90 * DAY }), "platform").itemCost.complete, true);
	const early = { ...VALKEY, [workFactsKey(infra(14))]: issueFacts(infra(14), 10, 95) };
	assert.equal(row(await build({ redis: fakeRedis(early) }), "platform").itemCost.complete, false, "its work record knew a first run 95 days ago, past the 90 days read");
	const newer = { ...VALKEY, [workFactsKey(infra(17))]: { v: 2, item: infra(17), type: "issue", itemState: "closed", closedAt: T - DAY } };
	const hidden = row(await build({ redis: fakeRedis(newer) }), "platform").itemCost;
	assert.deepEqual([hidden.items, hidden.complete], [6, false], "a record this release cannot read is no item, and says the count may be short");
});

test("a roadmap's Done gives an item's close where no work record does; its first run is the first run read, and the count says it may be short (#1318)", () => {
	const runs = [11, 12, 13, 14, 15].map((n, i) => run("shop", `acme/web#${n}`, (i + 1) * 100_000, 5));
	const done = new Map([11, 12, 13, 14, 15].map((n) => [web(n), { ref: web(n), createdAt: T - 60 * DAY, closedAt: T - 3 * DAY, reason: n === 15 ? "merged" : "completed" }]));
	const args = { runs, done, work: new Map(), sinceMs: T - ITEM_COST_DAYS * DAY, reachMs: T - ITEM_COST_DAYS * DAY, nowMs: T, runsComplete: true, closesKnownMs: KNOWN };
	// Days from the first run read (5 days ago), never from when the forge made the item (60 days ago).
	assert.deepEqual(itemCostOf(args).block, { items: 5, medianMicros: 300_000, p80Micros: 400_000, medianDays: 2, p80Days: 2, complete: false });
	// With a work record for each, its first run is known, and so is whether the count is whole.
	const work = new Map([11, 12, 13, 14, 15].map((n) => [web(n), issueFacts(web(n), 3, 5)]));
	assert.equal(itemCostOf({ ...args, work }).block.complete, true);
});

test("itemCost.complete is false where the window is cut: the history's reach under 90 days, or a close known for less, which is every host's today (#1318)", async () => {
	const args = { runs: PLATFORM_RUNS, work: new Map(Object.entries(PLATFORM_WORK)), sinceMs: T - ITEM_COST_DAYS * DAY, reachMs: T - ITEM_COST_DAYS * DAY, nowMs: T, runsComplete: true, closesKnownMs: KNOWN };
	assert.equal(itemCostOf(args).block.complete, true);
	assert.equal(itemCostOf({ ...args, reachMs: T - 30 * DAY }).block.complete, false, "a 30-day retention cuts the 90 days");
	assert.equal(itemCostOf({ ...args, closesKnownMs: KNOWN - 1 }).block.complete, false, "a close known for less than 90 days cuts them");
	assert.equal(itemCostOf({ runs: PLATFORM_RUNS, work: args.work, sinceMs: args.sinceMs, reachMs: args.reachMs, nowMs: T, runsComplete: true }).block.complete, false, "the default");
	assert.equal(ITEM_CLOSES_KNOWN_MS, 35 * DAY, "a work record's 35 days, past the roadmap's 14 of Done");
	assert.ok(ITEM_CLOSES_KNOWN_MS < ITEM_COST_DAYS * DAY);
	// Through the builder, with every run read whole: retention 0 and 30 are each cut by the closes, and 30 by itself too.
	for (const [retentionDays, closesKnownMs, complete] of [[0, undefined, false], [30, undefined, false], [30, KNOWN, false], [0, KNOWN, true], [90, KNOWN, true]]) {
		const made = makePortfolioSnapshot({ checkPortfolioFlag: async () => true, governing: () => ({ envelope: ENVELOPE, digest: DIGEST }), projects: () => PROJECTS, allocation: { reconcile: async () => ({ state: STATE }), lastAttempt: async () => null }, redis: fakeRedis(VALKEY), mirror: true, readMirror: async () => ({ runs: PLATFORM_RUNS, degraded: "ok" }), mirrorStart: async () => ({ startMs: T - 100 * DAY, horizonMs: null }), retentionDays, ...(closesKnownMs === undefined ? {} : { closesKnownMs }), logsDir: tempDir("pi-dispatch-evidence-empty-"), now: () => NOW });
		const cost = row(JSON.parse((await made({ trigger: { id: "pm-weekly" } })).body), "platform").itemCost;
		assert.deepEqual([cost.items, cost.complete], [6, complete], `retention ${retentionDays}, closes known ${closesKnownMs ?? "as kept"}`);
	}
});

test("runItemOf: a forge run's target under its kind, a council's item as it is, nothing for a folder, a cron run or a watch (#1318)", () => {
	assert.equal(runItemOf({ kind: "github", target: "Acme/Web#12" }), "github:acme/web#12");
	assert.equal(runItemOf({ kind: "gitlab", target: "acme/web!3" }), "gitlab:acme/web!3");
	assert.equal(runItemOf({ kind: null, target: "github:acme/web#12" }), "github:acme/web#12");
	for (const r of [{ kind: "local", target: "local:shop" }, { kind: "github", target: "acme/web" }, { kind: null, target: "watch:disk" }, { kind: null, target: "acme/web#12" }, { kind: "github", target: null }]) assert.equal(runItemOf(r), null, JSON.stringify(r));
});

test("a Valkey fault in the roadmap's or the work records' reads makes the blocks null and unread; the counters and the job go on (#1318)", async () => {
	const redis = fakeRedis({ ...VALKEY }, { failOn: /^(roadmap|work):/ });
	const snap = await build({ redis });
	assert.deepEqual([row(snap, "shop").roadmap, row(snap, "shop").roadmapWhy, row(snap, "shop").itemCost, row(snap, "shop").itemCostWhy], [null, "unread", null, "unread"]);
	assert.deepEqual([row(snap, "platform").roadmapWhy, row(snap, "platform").itemCostWhy], ["off", "unread"], "off is projects.json's to say");
	assert.equal(snap.fleet.runsComplete, true);
	const made = makePortfolioSnapshot({ checkPortfolioFlag: async () => true, governing: () => ({ envelope: ENVELOPE, digest: DIGEST }), projects: () => PROJECTS, allocation: { reconcile: async () => ({ state: STATE }), lastAttempt: async () => null }, redis, logsDir: tempDir("pi-dispatch-evidence-empty-"), now: () => NOW });
	assert.equal(typeof (await made({ trigger: { id: "pm-weekly" } })).body, "string", "the job still gets its snapshot");
});

test("outcomes30d counts what a project's runs delivered, as the outcome report counts it, and a project with none has zeros (#1318)", async () => {
	const snap = await build({ outcomes: OUTCOMES });
	const block = row(snap, "shop").outcomes30d;
	assert.deepEqual(block, { pullRequests: 2, merged: 2, closedUnmerged: 0, open: 0, firstPass: 2, reverted: 1, noChange: 1, mergedNoTouch: 2, costPerMergedMicros: 600_000, complete: true });
	assert.deepEqual(Object.keys(block), [...OUTCOMES_30D_FIELDS, "complete"]);
	// Added up another way: the two merged runs' settled dollars over two pull requests.
	assert.equal(block.costPerMergedMicros * block.merged, SHOP_OUTCOME_RUNS.filter((r) => r.jobId !== "s3").reduce((n, r) => n + r.dollars.settledMicros, 0));
	assert.equal(Object.hasOwn(row(snap, "shop"), "outcomes30dWhy"), false, "a why only beside a null");
	assert.deepEqual(row(snap, "platform").outcomes30d, { pullRequests: 0, merged: 0, closedUnmerged: 0, open: 0, firstPass: 0, reverted: 0, noChange: 0, mergedNoTouch: 0, costPerMergedMicros: null, complete: true });
	assert.deepEqual([row(snap, "_other").outcomes30d, row(snap, "_other").outcomes30dWhy], [null, "not-a-project"]);
	assert.equal(snap.version, 1, "additive: the shape's version stays");
	const { outcomes30d: _o, outcomes30dWhy: _w, ...rest } = row(snap, "shop");
	assert.deepEqual(rest, (({ outcomes30d: _a, outcomes30dWhy: _b, ...r }) => r)(row(await build(), "shop")), "every other field as an older manager reads it");
});

test("outcomes30d is null with its why when nothing could be read, never zeros (#1318)", async () => {
	for (const [report, why] of [[null, "unread"], [reportOf({}, { state: "unavailable" }), "unread"], [reportOf({}, { state: "not-started" }), "not-started"], [reportOf({}, { state: "off" }), "off"], [reportOf({ windowDays: 7 }), "unread"]]) {
		const snap = await build({ outcomes: report });
		assert.deepEqual([row(snap, "shop").outcomes30d, row(snap, "shop").outcomes30dWhy], [null, why], why);
	}
	// A reader that throws costs the job nothing.
	const made = makePortfolioSnapshot({ checkPortfolioFlag: async () => true, governing: () => ({ envelope: ENVELOPE, digest: DIGEST }), projects: () => PROJECTS, allocation: { reconcile: async () => ({ state: STATE }), lastAttempt: async () => null }, redis: fakeRedis(VALKEY), readOutcomes: () => { throw new Error("down"); }, logsDir: tempDir("pi-dispatch-evidence-empty-"), now: () => NOW });
	assert.equal(row(JSON.parse((await made({ trigger: { id: "pm-weekly" } })).body), "shop").outcomes30dWhy, "unread");
});

test("outcomes30d.complete is false for a cut read on every project, and for a cost nobody knows on its own project alone (#1318)", () => {
	const cut = reportOf({ coverage: { fromMs: T - 10 * DAY, touchFromMs: T - 60 * DAY, reasons: [] } });
	assert.deepEqual(["shop", "platform"].map((id) => outcomes30dCountsOf(cut, id).block.complete), [false, false], "the window is cut for both");
	const unpriced = reportOf({ records: SHOP_OUTCOME_RUNS.map((r) => (r.jobId === "s1" ? { ...r, dollars: undefined } : r)) });
	assert.ok(unpriced.coverage.reasons.includes("costs-unknown"));
	assert.deepEqual([outcomes30dCountsOf(unpriced, "shop").block.complete, outcomes30dCountsOf(unpriced, "shop").block.costPerMergedMicros], [false, 800_000], "the cost of the one that is known, and it says so");
	assert.equal(outcomes30dCountsOf(unpriced, "platform").block.complete, true, "another project's missing cost makes no zero of this one's short");
	// A run whose record is gone is in no project: it may be any project's.
	const gone = reportOf({ records: SHOP_OUTCOME_RUNS.filter((r) => r.jobId !== "s1") });
	assert.deepEqual(["shop", "platform"].map((id) => outcomes30dCountsOf(gone, id).block.complete), [false, false]);
	assert.equal(outcomes30dCountsOf(gone, "shop").block.merged, 1, "the one that is left, and it says that more may be its own");
});

test("a stored copy a worker without the outcome block wrote reads back without one, and a planted value reads as unread (#1318)", () => {
	const old = parsePortfolioEvidence(JSON.stringify({ v: 1, at: iso(T), projects: { shop: { roadmap: null, roadmapWhy: "off", itemCost: null, itemCostWhy: "too-few-items" } } }));
	assert.equal(Object.hasOwn(old.projects.shop, "outcomes30d"), false);
	const planted = parsePortfolioEvidence(JSON.stringify({ v: 1, projects: { shop: { outcomes30d: { ...WIDEST, merged: TITLE } }, web: { outcomes30d: { ...WIDEST, title: TITLE } } } }));
	assert.deepEqual([planted.projects.shop.outcomes30d, planted.projects.shop.outcomes30dWhy], [null, "unread"]);
	assert.deepEqual(planted.projects.web.outcomes30d, WIDEST);
});

test("no title, text, path or reference reaches the blocks: counts, a mode, a boolean and why words only (#1318)", async () => {
	const snap = await build({ outcomes: OUTCOMES });
	assert.equal(row(snap, "shop").outcomes30d.merged, 2, "the block is there to be looked through");
	const body = JSON.stringify(snap);
	for (const needle of [TITLE, "Fix the login", "acme/web#", "acme/infra#", "owner", "2026-10-01"]) assert.ok(!body.includes(needle), needle);
	for (const p of snap.projects) {
		for (const block of [p.roadmap, p.itemCost, p.outcomes30d].filter(Boolean)) {
			for (const [k, v] of Object.entries(block)) assert.ok(Number.isSafeInteger(v) || v === null || typeof v === "boolean" || (k === "mode" && ROADMAP_BLOCK_MODES.includes(v)), `${p.id}.${k}`);
		}
		if (p.roadmap === null) assert.ok(ROADMAP_NULL_WHYS.includes(p.roadmapWhy));
		if (p.itemCost === null) assert.ok(ITEM_COST_NULL_WHYS.includes(p.itemCostWhy));
		if (p.outcomes30d === null) assert.ok(OUTCOMES_30D_NULL_WHYS.includes(p.outcomes30dWhy));
	}
});

test("the copy for Budget split holds each project's two blocks as the snapshot gave them, and reads back rebuilt (#1318)", async () => {
	const redis = fakeRedis(VALKEY);
	const made = makePortfolioSnapshot({ checkPortfolioFlag: async () => true, governing: () => ({ envelope: ENVELOPE, digest: DIGEST }), projects: () => PROJECTS, allocation: { reconcile: async () => ({ state: STATE }), lastAttempt: async () => null }, redis, mirror: true, readMirror: async () => ({ runs: PLATFORM_RUNS, degraded: "ok" }), logsDir: tempDir("pi-dispatch-evidence-empty-"), now: () => NOW });
	const { body } = await made({ trigger: { id: "pm-weekly" } }, { queueJobId: "repeat:pm-weekly:1" });
	await new Promise((resolve) => setImmediate(resolve));
	const snap = JSON.parse(body);
	const copy = parsePortfolioEvidence(redis.written[PORTFOLIO_EVIDENCE_KEY]);
	assert.deepEqual(copy, { at: snap.generatedAt, jobId: "repeat:pm-weekly:1", triggerId: "pm-weekly", projects: Object.fromEntries(snap.projects.map((p) => [p.id, evidenceOf(p)])) });
	assert.deepEqual(copy.projects.platform.itemCost, { ...PLATFORM_COST, complete: false }, "a close is known 35 days, so the 90 days are cut");
	assert.equal(PORTFOLIO_EVIDENCE_KEY, "alloc:snapshot");
	// What the copy holds is rebuilt: a field it does not know, a text, a newer version.
	const planted = JSON.parse(redis.written[PORTFOLIO_EVIDENCE_KEY]);
	planted.projects.shop.roadmap.title = TITLE;
	planted.projects.shop.reason = TITLE;
	planted.projects.platform.itemCost.medianMicros = TITLE;
	const reread = parsePortfolioEvidence(JSON.stringify(planted));
	assert.ok(!JSON.stringify(reread).includes(TITLE));
	assert.deepEqual([reread.projects.platform.itemCost, reread.projects.platform.itemCostWhy], [null, "unread"]);
	assert.deepEqual(parsePortfolioEvidence(JSON.stringify({ ...planted, v: 2 })), { newer: true });
	assert.deepEqual(parsePortfolioEvidence("{"), { corrupt: true });
	assert.equal(parsePortfolioEvidence(null), null);
});

test("a copy that cannot be written is logged and costs the job nothing (#1318)", async () => {
	const logs = [];
	const redis = { ...fakeRedis(VALKEY), set: async () => Promise.reject(Object.assign(new Error("down"), { code: "ECONNRESET" })) };
	const made = makePortfolioSnapshot({ checkPortfolioFlag: async () => true, governing: () => ({ envelope: ENVELOPE, digest: DIGEST }), projects: () => PROJECTS, allocation: { reconcile: async () => ({ state: STATE }), lastAttempt: async () => null }, redis, logsDir: tempDir("pi-dispatch-evidence-empty-"), now: () => NOW, log: (event, fields) => logs.push({ event, ...fields }) });
	assert.equal(typeof (await made({ trigger: { id: "pm-weekly" } })).body, "string");
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(logs.find((l) => l.event === "portfolio_evidence_unwritten"), { event: "portfolio_evidence_unwritten", code: "ECONNRESET" });
});

// THE SIZE BOUND. projects.json sets no project count, and a plan names at most 256 projects (priorities.mjs `LIST_MAX`), which
// a snapshot passed 64 KiB at before the blocks existed (a one-member project's row is about 370 bytes: 176 fit). So the bound
// is held two ways: the blocks at their widest fit `BLOCKS_FIT` projects of one member each, and a snapshot that fit before
// them is still written, without them, past that.
const BLOCKS_FIT = 81;
const FIT_BEFORE = 176;
/** How many fit with all three blocks at their widest; past it the outcomes are left out and the other two stay. */
const ALL_FIT = 57;
/** An outcome block as wide as thirty days of a busy project make one. */
const WIDEST = { pullRequests: 9999, merged: 9999, closedUnmerged: 9999, open: 9999, firstPass: 9999, reverted: 9999, noChange: 9999, mergedNoTouch: 9999, costPerMergedMicros: 999_999_999, complete: false };
const widestReport = (projects) => ({ state: "ready", windowDays: 30, coverage: { reasons: ["window-cut"] }, groups: { project: projects.map((p) => ({ key: p.id, ...WIDEST, partial: true })) } });

/** `n` projects of one member each, the envelope over them, and Valkey holding each a roadmap of the widest counts. */
function many(n) {
	const floors = { _other: 0 };
	const weights = { _other: 1 };
	const projects = [];
	const values = {};
	const runs = [];
	for (let i = 0; i < n; i++) {
		const id = `p${String(i).padStart(3, "0")}`;
		floors[id] = 0;
		weights[id] = 1;
		projects.push({ id, members: [`github:acme/r${i}`], roadmap: { mode: "drive" } });
		const refs = (from, count) => Array.from({ length: count }, (_, k) => `github:acme/r${i}#${from + k}`);
		values[roadmapKeys(id).roadmap] = { id: "0123456789abcdef", roadmap: { lanes: { now: refs(1, 10), next: refs(100, 200), later: refs(400, 200), notPlanned: refs(700, 200).map((ref) => ({ ref, why: TITLE })) }, waitsFor: Object.fromEntries(refs(100, 200).map((ref) => [ref, { who: "owner", since: "2026-10-01" }])) } };
		values[roadmapKeys(id).items] = { items: refs(100, 200).map((ref) => ({ ref, kind: "pr", blockedBy: [`github:acme/r${i}#101`] })), done: refs(2000, 50).map((ref) => ({ ref, closedAt: T - DAY, reason: "completed" })) };
		for (let k = 0; k < 5; k++) {
			const item = `github:acme/r${i}#${3000 + k}`;
			runs.push({ ...run(id, `acme/r${i}#${3000 + k}`, 999_999_999 - k, 89), jobId: `j${i}-${k}` });
			values[workFactsKey(item)] = { ...issueFacts(item, 0.1, 89), project: id };
		}
	}
	const envelope = { version: 1, window: "week", totalMicros: 100 * USD, floors, defaultWeights: weights, delegation: { enabled: true, writers: ["portfolio-job"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } };
	return { envelope, projects, values, runs };
}

/** The builder over `many(n)`, its runs from the mirror. */
function makeMany(n, logs) {
	const { envelope, projects, values, runs } = many(n);
	return makePortfolioSnapshot({ checkPortfolioFlag: async () => true, governing: () => ({ envelope, digest: "0123456789abcdef" }), projects: () => projects, allocation: { reconcile: async () => ({ state: { ...STATE, weights: envelope.defaultWeights, allocations: {} } }), lastAttempt: async () => null }, redis: fakeRedis(values), mirror: true, readMirror: async () => ({ runs, degraded: "ok" }), readOutcomes: async () => widestReport(projects), logsDir: tempDir("pi-dispatch-evidence-empty-"), now: () => NOW, log: (event, fields) => logs.push({ event, ...fields }) });
}

test(`the blocks at their widest fit ${BLOCKS_FIT} projects of one member each under 64 KiB, and not one more (#1318)`, async () => {
	const logs = [];
	const { body } = await makeMany(BLOCKS_FIT, logs)({ trigger: { id: "pm-weekly" } });
	assert.ok(Buffer.byteLength(body) <= PORTFOLIO_SNAPSHOT_MAX_BYTES, `${Buffer.byteLength(body)} bytes`);
	const snap = JSON.parse(body);
	assert.equal(snap.fleet.blocksOmitted, undefined);
	assert.deepEqual(row(snap, "p000").roadmap, { mode: "drive", now: 10, next: 200, later: 200, notPlanned: 200, waiting: 200, blocked: 200, openPullRequests: 200, done14d: 50 });
	assert.equal(row(snap, "p000").itemCost.items, 5);
	assert.ok(row(snap, "p000").itemCost.medianMicros >= 999_999_990, "nine-digit amounts, about a thousand dollars an item");
	assert.equal(snap.fleet.outcomesOmitted, true, "the third block is what is left out first");
	assert.equal(Object.hasOwn(row(snap, "p000"), "outcomes30d"), false);
	assert.deepEqual(logs.filter((l) => l.event === "portfolio_snapshot_blocks_dropped").map((l) => l.blocks), ["outcomes30d"]);
	// One more passes 64 KiB with them, and is written without them.
	const more = JSON.parse((await makeMany(BLOCKS_FIT + 1, logs)({ trigger: { id: "pm-weekly" } })).body);
	assert.equal(more.fleet.blocksOmitted, true);
});

test(`with the outcomes at their widest too, ${ALL_FIT} projects fit, and not one more (#1318)`, async () => {
	const logs = [];
	const { body } = await makeMany(ALL_FIT, logs)({ trigger: { id: "pm-weekly" } });
	assert.ok(Buffer.byteLength(body) <= PORTFOLIO_SNAPSHOT_MAX_BYTES, `${Buffer.byteLength(body)} bytes`);
	const snap = JSON.parse(body);
	assert.deepEqual(row(snap, "p000").outcomes30d, WIDEST);
	assert.deepEqual([snap.fleet.outcomesOmitted, logs.length], [undefined, 0]);
	const more = JSON.parse((await makeMany(ALL_FIT + 1, logs)({ trigger: { id: "pm-weekly" } })).body);
	assert.deepEqual([more.fleet.outcomesOmitted, more.fleet.blocksOmitted], [true, undefined]);
	assert.equal(row(more, "p000").itemCost.items, 5, "the other two stay");
});

test(`past that, a snapshot that fit before the blocks is written without them, so ${FIT_BEFORE} projects still get one; past that it is refused as before (#1318)`, async () => {
	const logs = [];
	const { body } = await makeMany(FIT_BEFORE, logs)({ trigger: { id: "pm-weekly" } });
	assert.ok(Buffer.byteLength(body) <= PORTFOLIO_SNAPSHOT_MAX_BYTES, `${Buffer.byteLength(body)} bytes`);
	const snap = JSON.parse(body);
	assert.equal(snap.fleet.blocksOmitted, true);
	for (const p of snap.projects) assert.deepEqual(["roadmap", "roadmapWhy", "itemCost", "itemCostWhy", "outcomes30d", "outcomes30dWhy"].filter((k) => Object.hasOwn(p, k)), [], p.id);
	assert.deepEqual(Object.keys(row(snap, "p000")), ["id", "floorMicros", "weight", "allocationMicros", "spentMicros", "members", "runs7d"], "the row a snapshot held before #1318");
	const dropped = logs.find((l) => l.event === "portfolio_snapshot_blocks_dropped");
	assert.equal(dropped.projects, FIT_BEFORE + 1);
	assert.ok(dropped.bytes > PORTFOLIO_SNAPSHOT_MAX_BYTES);
	const refused = [];
	assert.deepEqual(await makeMany(FIT_BEFORE + 10, refused)({ trigger: { id: "pm-weekly" } }), { outcome: "policy", reason: PORTFOLIO_SNAPSHOT_OVERSIZE });
	assert.ok(refused.some((l) => l.event === "refused_portfolio_snapshot_oversize"));
});

test("the copy of a snapshot written without its blocks says oversize for each project (#1318)", () => {
	const copy = portfolioEvidenceOf({ generatedAt: iso(T), projects: [{ id: "_other" }, { id: "shop" }], fleet: { runsComplete: true, blocksOmitted: true } });
	assert.deepEqual(copy.projects, { _other: evidenceOf({ roadmapWhy: "not-a-project", itemCostWhy: "not-a-project", outcomes30d: null, outcomes30dWhy: "not-a-project" }), shop: { roadmap: null, roadmapWhy: "oversize", itemCost: null, itemCostWhy: "oversize", outcomes30d: null, outcomes30dWhy: "oversize" } });
	const third = portfolioEvidenceOf({ generatedAt: iso(T), projects: [{ id: "shop", roadmap: null, roadmapWhy: "off", itemCost: null, itemCostWhy: "too-few-items" }], fleet: { runsComplete: true, outcomesOmitted: true } });
	assert.deepEqual(third.projects.shop, { roadmap: null, roadmapWhy: "off", itemCost: null, itemCostWhy: "too-few-items", outcomes30d: null, outcomes30dWhy: "oversize" }, "the outcomes alone were left out");
});

test("past 1,000 keys the evidence is read in MGETs of at most 1,000, each value on its own key's item (#1318)", async () => {
	const runs = [];
	const values = {};
	for (let n = 1; n <= 1100; n++) {
		runs.push({ ...run("platform", `acme/infra#${n}`, n * 1000, 3), jobId: `big-${n}` });
		values[workFactsKey(infra(n))] = issueFacts(infra(n), n <= 1050 ? 1 : 0, 3, n > 1050 ? { itemState: "open", closedAt: null, pr: null } : {});
	}
	const redis = fakeRedis(values);
	const snap = await build({ redis, runs: { records: runs, complete: true } });
	assert.ok(redis.calls.every((keys) => keys.length <= 1000), "no MGET past 1,000 keys");
	assert.ok(redis.calls.filter((keys) => keys.some((k) => k.startsWith("work:"))).length >= 2, "the work records took more than one");
	// 1,050 closed, each cost n thousand micro-dollars: one put on another's facts would move the count or the median.
	assert.deepEqual(row(snap, "platform").itemCost, { items: 1050, medianMicros: 525_000, p80Micros: 840_000, medianDays: 2, p80Days: 2, complete: true });
	// A read that answered for fewer keys than it asked is not read at all.
	const short = { ...fakeRedis(values), async mget(...keys) { return keys.slice(1).map((k) => (values[k] === undefined ? null : JSON.stringify(values[k]))); } };
	const unread = row(await build({ redis: { ...short, mget: async (...keys) => (keys[0].startsWith("budget:") ? keys.map(() => null) : short.mget(...keys)) }, runs: { records: runs, complete: true } }), "platform");
	assert.deepEqual([unread.itemCost, unread.itemCostWhy], [null, "unread"]);
});

/** The builder over the fixtures, its mirror answering the 7 days' read (no `untilMs`) and the older one apart. */
function madeWith({ seven = { runs: PLATFORM_RUNS.filter((r) => Date.parse(r.endedAt) > T - 7 * DAY), degraded: "ok" }, older = { runs: PLATFORM_RUNS.filter((r) => Date.parse(r.endedAt) <= T - 7 * DAY), degraded: "ok" }, start = { startMs: T - 100 * DAY, horizonMs: null }, logsDir = tempDir("pi-dispatch-evidence-empty-"), asked = [] } = {}) {
	const readMirror = async (_redis, opts) => {
		asked.push(opts);
		if (opts.untilMs === undefined || opts.untilMs === null) return seven;
		if (older instanceof Error) throw older;
		return older;
	};
	return makePortfolioSnapshot({ checkPortfolioFlag: async () => true, governing: () => ({ envelope: ENVELOPE, digest: DIGEST }), projects: () => PROJECTS, allocation: { reconcile: async () => ({ state: STATE }), lastAttempt: async () => null }, redis: fakeRedis(VALKEY), mirror: true, readMirror, mirrorStart: async () => start, closesKnownMs: KNOWN, logsDir, now: () => NOW });
}
const snapOf = async (made) => JSON.parse((await made({ trigger: { id: "pm-weekly" } })).body);

test("runs7d and runsComplete come from the 7 days' read as before; the days past them are read apart, for itemCost alone (#1318)", async () => {
	const asked = [];
	const snap = await snapOf(madeWith({ asked }));
	assert.deepEqual(asked.map((o) => [o.sinceMs, o.untilMs]), [[T - 7 * DAY, undefined], [T - 90 * DAY, T - 7 * DAY]], "the 7 days, then the 83 before them and no run twice");
	assert.equal(snap.fleet.runsComplete, true);
	assert.deepEqual(row(snap, "platform").itemCost, PLATFORM_COST, "runs from both reads");
	assert.deepEqual(row(snap, "platform").runs7d, { completed: 5, policy: 0, failed: 0, byReason: {} });
	// The older read failing, cut short or holding a newer release's record: runsComplete and runs7d as they were, the item cost incomplete.
	for (const older of [new Error("mirror timeout"), { runs: PLATFORM_RUNS.filter((r) => Date.parse(r.endedAt) <= T - 7 * DAY), degraded: "truncated" }, { runs: [...PLATFORM_RUNS.filter((r) => Date.parse(r.endedAt) <= T - 7 * DAY), { jobId: "newer", project: "platform", outcome: "completed", endedAt: iso(T - 30 * DAY), v: 2 }], degraded: "ok" }, { runs: [], degraded: "unreachable (down)" }]) {
		const cut = await snapOf(madeWith({ older }));
		assert.equal(cut.fleet.runsComplete, true, String(older?.message ?? older.degraded));
		assert.deepEqual(row(cut, "platform").runs7d, row(snap, "platform").runs7d);
		assert.equal(row(cut, "platform").itemCost?.complete ?? row(cut, "platform").itemCostWhy, older instanceof Error || older.runs.length === 0 ? "too-few-items" : false, String(older?.message ?? older.degraded));
	}
	// The 7 days' read cut short is runsComplete false, as it always was.
	assert.equal((await snapOf(madeWith({ seven: { runs: PLATFORM_RUNS.filter((r) => Date.parse(r.endedAt) > T - 7 * DAY), degraded: "truncated" } }))).fleet.runsComplete, false);
});

test("this host's files past the 7 days are read only when the mirror's read of them was not whole, without holding the event loop (#1318)", async () => {
	const dir = tempDir("pi-dispatch-evidence-logs-");
	const old = run("platform", "acme/infra#14", 400_000, 20);
	writeFileSync(join(dir, "old.json"), JSON.stringify({ ...old, jobId: "local-old" }));
	utimesSync(join(dir, "old.json"), new Date(T - 20 * DAY), new Date(T - 20 * DAY));
	const without14 = PLATFORM_RUNS.filter((r) => Date.parse(r.endedAt) <= T - 7 * DAY && r.target !== "acme/infra#14");
	// Whole: the mirror holds this host's runs too, and the file is not read (#14 has no run, so five items).
	assert.equal(row(await snapOf(madeWith({ logsDir: dir, older: { runs: without14, degraded: "ok" } })), "platform").itemCost.items, 5);
	// Cut short: the file is read, #14 is back.
	assert.deepEqual(row(await snapOf(madeWith({ logsDir: dir, older: { runs: without14, degraded: "truncated" } })), "platform").itemCost, { ...PLATFORM_COST, complete: false });
	// readLocalItemRuns itself: (since, until], kept small, a newer record makes it incomplete.
	writeFileSync(join(dir, "recent.json"), JSON.stringify({ ...run("platform", "acme/infra#11", 1, 2), jobId: "local-recent" }));
	writeFileSync(join(dir, "folder.json"), JSON.stringify({ jobId: "local-folder", kind: "local", target: "local:shop", project: "platform", endedAt: iso(T - 10 * DAY) }));
	for (const name of ["folder.json", "recent.json"]) utimesSync(join(dir, name), NOW, NOW);
	const read = await readLocalItemRuns({ logsDir: dir, sinceMs: T - 90 * DAY, untilMs: T - 7 * DAY });
	assert.deepEqual(read, { records: [itemRunOf({ ...old, jobId: "local-old" })], complete: true });
	assert.deepEqual(read.records[0], { jobId: "local-old", project: "platform", kind: "github", target: "acme/infra#14", startedAt: old.startedAt, endedAt: old.endedAt, dollars: { settledMicros: 400_000 } }, "no flow, no title, nothing the count does not read");
	writeFileSync(join(dir, "newer.json"), JSON.stringify({ ...old, jobId: "local-newer", v: 2 }));
	assert.equal((await readLocalItemRuns({ logsDir: dir, sinceMs: T - 90 * DAY, untilMs: T - 7 * DAY })).complete, false);
	assert.deepEqual(await readLocalItemRuns({ logsDir: join(dir, "nope"), sinceMs: 0, untilMs: T }), { records: [], complete: true });
});

test("a mirror read of the older days is whole only where the mirror holds every run back to them: armed since, refilled, trimmed or with no start, the files are read (#1318)", async () => {
	// Five closed items whose runs are only on this host's disk, 20 to 60 days ago; the mirror's read of those days answers
	// in full and holds none of them.
	const dir = tempDir("pi-dispatch-evidence-logs-");
	for (const [n, days] of [[11, 20], [12, 30], [13, 40], [14, 50], [15, 60]]) {
		const r = { ...run("platform", `acme/infra#${n}`, n * 1000, days), jobId: `disk-${n}` };
		writeFileSync(join(dir, `disk-${n}.json`), JSON.stringify(r));
		utimesSync(join(dir, `disk-${n}.json`), new Date(T - days * DAY), new Date(T - days * DAY));
	}
	const work = Object.fromEntries([[11, 20], [12, 30], [13, 40], [14, 50], [15, 60]].map(([n, days]) => [workFactsKey(infra(n)), issueFacts(infra(n), days - 1, days)]));
	const made = (start) =>
		makePortfolioSnapshot({ checkPortfolioFlag: async () => true, governing: () => ({ envelope: ENVELOPE, digest: DIGEST }), projects: () => PROJECTS, allocation: { reconcile: async () => ({ state: STATE }), lastAttempt: async () => null }, redis: fakeRedis(work), mirror: true, readMirror: async () => ({ runs: [], degraded: "off" }), mirrorStart: async () => start, closesKnownMs: KNOWN, logsDir: dir, now: () => NOW });
	const cost = async (start) => row(await snapOf(made(start)), "platform");
	for (const start of [{ startMs: T - 10 * DAY, horizonMs: null }, { startMs: null, horizonMs: null }, { startMs: T - 100 * DAY, horizonMs: T - 30 * DAY }, null]) {
		const got = await cost(start);
		assert.deepEqual([got.itemCost?.items, got.itemCost?.complete], [5, false], JSON.stringify(start));
	}
	// A mirror that holds every run back past the 90 days: whole, and the files are not read (it holds no such run).
	assert.deepEqual([(await cost({ startMs: T - 100 * DAY, horizonMs: T - 95 * DAY })).itemCostWhy], ["too-few-items"]);
});

test("#1606 an item that a plan's credit paid any run of is no item of $0: it is left out of what one costs, and counted", () => {
	const args = { runs: PLATFORM_RUNS, work: new Map(Object.entries(PLATFORM_WORK)), sinceMs: T - ITEM_COST_DAYS * DAY, reachMs: T - ITEM_COST_DAYS * DAY, nowMs: T, runsComplete: true, closesKnownMs: KNOWN };
	const whole = itemCostOf(args).block, target = PLATFORM_RUNS.find((r) => itemCostOf({ ...args, runs: PLATFORM_RUNS.filter((x) => x.target !== r.target) }).block?.items === whole.items - 1).target;
	const onCredit = (r) => ({ ...r, dollars: null, planCredit: { login: "claude-a", settledMicros: 400_000 } });
	const runs = PLATFORM_RUNS.map((r) => (r.target === target ? onCredit(r) : r)), got = itemCostOf({ ...args, runs }).block;
	assert.deepEqual(got, { ...itemCostOf({ ...args, runs: PLATFORM_RUNS.filter((r) => r.target !== target) }).block, creditItems: 1 });
	// What is kept of a run of the days past the last seven says it too, or that item came back as one of $0.
	const kept = (list) => list.map((r) => itemRunOf({ ...r, project: "platform" }));
	assert.deepEqual(itemCostOf({ ...args, runs: kept(runs) }).block, got);
	assert.equal(Object.hasOwn(kept(PLATFORM_RUNS)[0], "planCredit"), false);
	assert.deepEqual(itemCostOf({ ...args, runs: PLATFORM_RUNS.map(onCredit) }), { why: "too-few-items" }, "and never one that says $0.00");
	const blocks = evidenceOf({ itemCost: got, outcomes30d: { ...WIDEST, creditPerMergedMicros: 7 } });
	assert.deepEqual([blocks.itemCost, blocks.outcomes30d], [got, { ...WIDEST, creditPerMergedMicros: 7 }], "both go along to the page that reads the last snapshot");
	assert.equal(Object.hasOwn(evidenceOf({ outcomes30d: { ...WIDEST, creditPerMergedMicros: "7" } }).outcomes30d, "creditPerMergedMicros"), false);
});
