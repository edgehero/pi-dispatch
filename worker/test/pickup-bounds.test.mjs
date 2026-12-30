import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFER_WHYS } from "../src/defer-reasons.mjs";
import { dollarLedgers, DOLLAR_KEY_PREFIX } from "../src/dollar-budget.mjs";
import { EXIT_AUTH_CAPABILITY } from "../src/image-preflight.mjs";
import { modelCooldownKey } from "../src/model-cooldowns.mjs";
import { PICKUP_BOUNDS, PICKUP_BOUND_GROUPS, PICKUP_BOUND_PLACES, PICKUP_NOT_BOUNDS, firstPickupBound, pickupBoundIndex } from "../src/pickup-bounds.mjs";
import { parseProjects } from "../src/projects.mjs";
import { REASONS } from "../src/reason-catalog.mjs";
import { modelDollarKeyPrefix, parseScopedLimits, projectScope, scopeDollarKeyPrefix, scopeKeyPrefix } from "../src/scoped-limits.mjs";
import { deferRecordOf, withDeferRecords } from "./helpers/defer-redis.mjs";

// Issue #1325: the order of the bounds as data, held to the worker that asks them. index.mjs imports bullmq, so the running
// half skips below the node floor and hard-fails where CI requires the worker's tests, as scope-mutex does.
let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`pickup bound tests are REQUIRED here but bullmq could not import.\n${importError}`);
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

test("every row is closed: its group, its place, and each wait and refusal by the worker's own names", () => {
	assert.equal(new Set(PICKUP_BOUNDS.map((b) => b.key)).size, PICKUP_BOUNDS.length, "one row per key");
	for (const bound of PICKUP_BOUNDS) {
		assert.match(bound.key, /^[a-z][a-z-]{1,30}$/);
		assert.ok(PICKUP_BOUND_GROUPS.includes(bound.group), `${bound.key}: ${bound.group}`);
		assert.ok(PICKUP_BOUND_PLACES.includes(bound.setIn), `${bound.key}: ${bound.setIn}`);
		for (const why of bound.holds) assert.ok(Object.hasOwn(DEFER_WHYS, why), `${bound.key} holds ${why}`);
		for (const reason of bound.refuses) assert.ok(Object.hasOwn(REASONS, reason), `${bound.key} refuses ${reason}`);
		assert.ok(Object.isFrozen(bound) && Object.isFrozen(bound.holds) && Object.isFrozen(bound.refuses));
	}
	for (const list of [PICKUP_BOUND_GROUPS, PICKUP_BOUND_PLACES]) for (const word of list) assert.ok(PICKUP_BOUNDS.some((b) => b.group === word || b.setIn === word), `${word} is used`);
	assert.equal(pickupBoundIndex("queue-pause"), 0);
	assert.equal(pickupBoundIndex("no-such-bound"), -1);
});

test("every wait the worker can record is one bound's, or named as none with why", () => {
	const held = PICKUP_BOUNDS.flatMap((b) => b.holds);
	assert.equal(new Set(held).size, held.length, "a wait belongs to one row");
	assert.deepEqual([...held, ...Object.keys(PICKUP_NOT_BOUNDS.holds)].sort(), Object.keys(DEFER_WHYS).sort());
	for (const why of [...Object.values(PICKUP_NOT_BOUNDS.holds), ...Object.values(PICKUP_NOT_BOUNDS.refuses)]) assert.ok(typeof why === "string" && why.length > 4);
});

test("every refusal the two files name before a container is a bound's, or named as none with why", () => {
	const processor = source("processor.mjs");
	const attempt = processor.slice(processor.indexOf("async function runAttempt("), processor.indexOf("containerAsked = true;"));
	assert.ok(attempt.length > 50_000, "the part before the container was found");
	const named = new Set();
	for (const [text, shape] of [[attempt, /\breason: "([a-z0-9-]+)"/g], [source("index.mjs"), /\b(?:reason: |reason = |refuseWait\()"([a-z0-9-]+)"/g]]) {
		for (const [, reason] of text.matchAll(shape)) if (Object.hasOwn(REASONS, reason)) named.add(reason);
	}
	// What ends an attempt after its container was asked for, or asks it again: no gate before the spend.
	for (const after of ["container-never-started", "container-infra-exit"]) named.delete(after);
	const known = new Set([...PICKUP_BOUNDS.flatMap((b) => b.refuses), ...Object.keys(PICKUP_NOT_BOUNDS.refuses)]);
	assert.ok(named.size > 40, `${named.size} reasons found`);
	assert.deepEqual([...named].filter((reason) => !known.has(reason)).sort(), [], "a new refusal needs a row, or a line in PICKUP_NOT_BOUNDS");
	for (const reason of Object.keys(PICKUP_NOT_BOUNDS.refuses)) {
		assert.ok(Object.hasOwn(REASONS, reason), reason);
		assert.ok(!PICKUP_BOUNDS.some((b) => b.refuses.includes(reason)), `${reason} is a bound and is named as none`);
	}
});

test("every reason of the families other modules answer with is a bound's, or named as none with why", () => {
	// These reach the result through a variable, so the scan above cannot see them: the subscription check, the MCP and image
	// preflights, the merge policy, the dated request's gate, the venue's own checks, the resolver and the folder's.
	const families = /^(?:auth|subscription|mcp|merge-policy|job-image|deferred-start|openshell|secret|local-folder)-/;
	const named = new Set([...PICKUP_BOUNDS.flatMap((b) => b.refuses), ...Object.keys(PICKUP_NOT_BOUNDS.refuses)]);
	const reasons = Object.keys(REASONS).filter((reason) => families.test(reason));
	assert.ok(reasons.length > 100, `${reasons.length} reasons`);
	assert.deepEqual(reasons.filter((reason) => !named.has(reason)), []);
});

test("the dollar rows stand in the order one reservation walks its ledgers", () => {
	const cap = { caps: { day: 1 } };
	const order = dollarLedgers({ day: 1 }, { scope: { keyPrefix: "scope", ...cap }, project: { keyPrefix: "project", ...cap }, other: { keyPrefix: "other", ...cap }, models: [{ keyPrefix: "model", ...cap }] }).map((l) => l.keyPrefix);
	assert.deepEqual(order, [DOLLAR_KEY_PREFIX, "scope", "project", "other", "model"]);
	const rows = PICKUP_BOUNDS.filter((b) => b.key.startsWith("dollars-")).map((b) => b.key);
	assert.deepEqual(rows, ["dollars-deployment", "dollars-scope", "dollars-project", "dollars-other", "dollars-model"]);
});

// ── The order, by running the worker ─────────────────────────────────────────────────────────────────────────────────
//
// One job with every bound of its case in the way. Each run must be stopped by the one the table says is first; that one is
// opened and the job comes back, until it runs. Then every two bounds of a case alone, since a chain hides a pair whose
// order only shows with nothing else in the way. A gate moved in index.mjs or processor.mjs stops a job out of turn, and
// the failure names both. The gates are the worker's own (`makeProcessor` with the real `runJob`); only the facts they ask
// for are the test's.

const NOW = Date.UTC(2026, 11, 15, 12, 0);
const PRIMARY = "anthropic/claude-sonnet-5-5";
const FALLBACK = "openrouter/qwen3-coder";
const PROJECTS = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web", "/srv/site"] }] }), "projects.json");
const FULL = 1_000_000_000;

/** The world of one case: each fact is in the way while its key is in `blocked`. */
function world({ blocked, kind, budget, fixed, planRefuses = false }) {
	const on = (key) => blocked.has(key);
	const local = kind === "local";
	const scopeRow = local ? "/srv/site" : "acme/web";
	const limits = () => parseScopedLimits(JSON.stringify({
		version: 3,
		limits: [
			{ scope: scopeRow, day: 5, concurrent: 1, ...(fixed ? { dayUsd: "20.00" } : {}) },
			{ scope: "project:web", day: 5, concurrent: 1, ...(fixed ? { dayUsd: "20.00" } : {}) },
			...(fixed || on("model-window") ? [PRIMARY, FALLBACK].map((ref) => ({ scope: `model:${ref}`, dayUsd: "20.00" })) : []),
		],
	}), "scoped-limits.json");

	const counters = (key) => {
		const full = (is, value = FULL) => (is ? value : 0);
		if (key.startsWith("budget:t:")) return full(on("tokens-day"));
		if (key.startsWith(scopeKeyPrefix(scopeRow))) return full(on("jobs-scope"));
		if (key.startsWith(scopeKeyPrefix(projectScope("web")))) return full(on("jobs-project"));
		if (key.startsWith(scopeDollarKeyPrefix(scopeRow))) return full(on("dollars-scope"));
		if (key.startsWith(scopeDollarKeyPrefix(projectScope("web")))) return full(on("dollars-project"));
		if ([PRIMARY, FALLBACK].some((ref) => key.startsWith(modelDollarKeyPrefix(ref)))) return full(on("model-window") || on("dollars-model"));
		if (key.startsWith("budget:usd:")) return full(on("dollars-deployment"));
		if (key.startsWith("budget:")) return full(on("jobs-deployment"));
		return 0;
	};
	const cooling = new Set([PRIMARY, FALLBACK].map(modelCooldownKey));
	const redis = withDeferRecords({
		get: async (key) => cooling.has(key) ? (on("model-cooldown") ? JSON.stringify({ kind: "rate-limited", until: NOW + 3_600_000 }) : null) : key.startsWith("budget:") ? String(counters(key)) : null,
		set: async () => "OK",
		incr: async (key) => counters(key) + 1,
		incrby: async (key, n) => counters(key) + Number(n),
		decr: async () => 0,
		decrby: async () => 0,
		expire: async () => 1,
	});
	// The grant is confirmed twice, before its slot and again before the run: withdrawn between the two is this row's refusal.
	let grantReads = 0;
	const slots = { tryAcquire: (key) => !(key === scopeRow ? on(local ? "folder" : "repository-slots") : key === "project:web" ? on("project-slots") : key.startsWith("cron-forge:") ? on("schedule") : key === "/inode" ? on("folder") : false), release: () => {} };
	const logs = [];
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: () => on("settings")
			? { invalid: "not JSON" }
			: { provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 30, concurrency: 3, softHoldPct: null, dailyCap: 10, weeklyCap: null, monthlyCap: null, dailyTokenCap: 1000, maxCostUsd: on("job-cap") ? null : "2.00", dailyCostUsd: "25.00" },
		readModelRoles: () => ({}),
		scopedLimits: limits,
		projects: () => PROJECTS,
		triggersNewer: () => on("newer-release"),
		pauseHold: () => (on("pause-window") ? { until: NOW + 3_600_000, window: null } : null),
		inFlight: slots,
		...(budget
			? { hostBudget: { ready: Promise.resolve(), neverFits: () => (on("job-size") ? "host" : null), current: () => ({ memMiB: 4096, cpuCenti: 200 }), shareOf: () => null, gate: () => (on("host-room") ? { admitted: false, why: "memory", rank: 0 } : { admitted: true }), enter: () => "t-1", leave: () => {}, release: () => {}, orphan: () => {}, suspend: () => {}, forget: () => {} } }
			: { hostBound: { slots: { tryAcquire: () => !on("host-slots"), release: () => {} }, limit: () => 1 } }),
		findLocks: () => ({ locks: ["deploy"] }),
		lockStore: { take: async () => (on("locks") ? { granted: false, lock: "deploy", holder: { jobId: "gh-other" }, place: 1, now: NOW, since: NOW } : { granted: true, holds: [] }), leave: async () => {} },
		modelEndpoints: () => [{ id: "gpu", host: "10.0.0.2", port: 8000, slots: 1 }],
		endpointSetFor: () => [{ id: "gpu", host: "10.0.0.2", port: 8000, slots: 1 }],
		endpointSlots: { tryAcquire: (key) => !(key === "gpu" ? on("model-endpoint") : on("private-endpoint-slots")), release: () => {} },
		privateEndpoints: () => [{ id: "board", host: "10.0.0.9", port: 80, slots: 1 }],
		allocation: { current: () => null, fleetGoverned: async () => on("envelope") },
		waitState: { release: async () => {}, satisfiedBy: async () => null, heldForMs: async () => null, claim: async () => ({ ok: true }), hold: async () => {}, markSatisfied: async () => {}, startNowOf: async () => null, datedHolder: async () => null },
		hostName: "mini1",
		now: () => NOW,
		recordRun: () => {},
		timeoutMs: 100_000,
		deps: {
			canaryBusy: async () => on("canary"),
			localWorkspaceIdentity: () => ({ key: "/inode" }),
			subscriptionRuntime: { check: async () => (on("subscription") && planRefuses ? { ok: false, managed: true, reason: "auth-reauth-required" } : on("subscription") ? { ok: false, managed: true, wait: "subscription-quota", until: NOW + 60_000, connection: "max", status: { state: "exhausted", until: null } } : { ok: true, managed: false }), prepare: async () => ({ ok: true, snapshots: [] }), validate: async () => ({ ok: true }), observe: async () => null, settleTrial: async () => {}, releaseUnstartedTrial: async () => {} },
			checkFailoverCandidate: async () => null,
			questionRuntime: { giveBack: async () => {}, before: async () => (on("question") ? { refused: "question-superseded", record: null } : {}) },
			approvalRuntime: { before: async () => (on("approval") ? { ok: false, refused: "approval-pending" } : { ok: true }), finish: async () => ({ ok: true }) },
			checkOnceSpent: async () => (on("one-shot") ? { refused: true } : { ok: true }),
			checkSwitchedOff: async () => (on("automation-off") ? { refused: true } : { ok: true }),
			checkOnlyWhenOff: async () => (on("health-target") ? { refused: true, source: "h", target: "main-green" } : { ok: true }),
			checkPrivateEndpoints: async () => (grantReads++ > 0 && on("private-endpoint") ? { refused: "private-endpoint-withdrawn" } : { ok: true, ids: ["board"] }),
			blessedBackends: on("venue") ? ["podman"] : ["local"],
			machineLabels: async () => ({ labels: on("labels") ? [] : ["gpu"], archUnknown: false }),
			...(on("agent") ? { agents: { pi: { declares: {} } } } : {}),
			observationPreflight: async () => (on("venue-floor") ? { refused: true, observations: [], message: "not observed" } : { ok: true }),
			imagePreflight: async () => (on("image") ? { missing: "pi-job" } : { ok: true, image: "pi-job", capabilities: [EXIT_AUTH_CAPABILITY] }),
			checkModelsKnown: () => (on("model-allowed") ? { unknown: { provider: "anthropic", id: "claude-none" }, why: "not-in-catalog" } : { ok: true }),
			checkProviderCredential: () => ({ ok: !on("model-key") }),
			egressPreflight: async () => (on("egress") ? { proxyStopped: "pi-egress" } : { ok: true }),
			resolveSecrets: async () => (on("secrets") ? { profileUnknown: "vault" } : { ok: true, secrets: { TOKEN: "x" } }),
			mintToken: async () => "tok",
			isDefaultBranchProtected: async () => !on("branch-protection"),
			prepareWorkspace: async () => ({ workspace: "/w", workspaceDir: "/w", jobDir: "/j" }),
			stageModelRoleInputs: async () => {},
			runContainer: async () => ({ code: 0, aborted: false, turns: 1 }),
			cleanup: async () => {},
			comment: async () => {},
			log: (event, fields) => logs.push({ event, fields }),
		},
	});
	const cron = kind === "cron";
	const data = {
		...(local ? { kind: "local", folder: "/srv/site", flow: "tidy", task: "t" } : { kind: "github", repo: "acme/web", target: { type: "issue", number: 41 }, flow: "fix" }),
		...(cron ? { cron: true, trigger: { id: "nightly", deliveryId: "d-1" } } : { trigger: { deliveryId: "d-1", sender: { id: 1 }, matched: { index: 0, type: "label", once: true } } }),
		...(fixed ? {} : { provider: "anthropic", model: "claude-sonnet-5-5", models: [PRIMARY, FALLBACK], fallbackModels: [FALLBACK] }),
		// A pool beside fixed models is the pickup's first model refusal.
		...(on("model-choice") ? { modelSelection: { strategy: "random", candidates: [PRIMARY, FALLBACK] } } : {}),
		...(on("wait-for") ? { waitFor: [{ after: new Date(NOW + 3_600_000).toISOString() }] } : {}),
		...(local || cron ? {} : { questionContinuation: { id: "a".repeat(64), generation: 1 }, gates: ["merge"] }),
		privateEndpoints: ["board"],
		backend: "local",
		requires: ["gpu"],
		secrets: { TOKEN: "ref" },
	};
	const job = { id: "gh-1", name: data.kind, attemptsMade: 0, timestamp: NOW, queueName: "pi-jobs", data, moveToDelayed: async () => {}, updateData: async (next) => { job.data = next; } };
	return { processor, job, redis, logs };
}

/** What stopped the job, as the table names it: the wait it recorded, its refusal, or null when it ran. */
async function spokenBy(w, blocked) {
	let result;
	try {
		result = await w.processor(w.job, "tok", new AbortController().signal);
	} catch (error) {
		assert.equal(error?.name, "DelayedError", `${error?.stack}`);
		const why = deferRecordOf(w.redis, w.job.id)?.why;
		return PICKUP_BOUNDS.find((b) => b.holds.includes(why))?.key ?? `wait ${why}`;
	}
	if (result.outcome === "completed") return null;
	if (result.reason === "dollar-cap") {
		const ledger = w.logs.findLast((l) => l.event === "over_dollar_budget").fields.ledger;
		return `dollars-${ledger}`;
	}
	// `model-window` and the like are read off the one row that names the reason; a reason two rows name is one this run has.
	return PICKUP_BOUNDS.find((b) => b.refuses.includes(result.reason) && blocked.has(b.key))?.key ?? `refusal ${result.reason}`;
}

const HEAD = ["newer-release", "canary", "pause-window"];
const TAIL = ["automation-off", "health-target", "private-endpoint", "venue", "labels", "agent", "venue-floor", "image", "model-allowed", "envelope", "model-key", "egress", "secrets"];
const CASES = {
	"a label job with fallback models, on a machine with a job budget": { kind: "forge", budget: true, fixed: false, keys: [...HEAD, "job-size", "wait-for", "locks", "repository-slots", "project-slots", "settings", "model-choice", "subscription", "model-cooldown", "model-window", "model-endpoint", "private-endpoint-slots", "host-room", "question", "approval", "one-shot", ...TAIL, "branch-protection", "tokens-day", "jobs-scope", "jobs-project", "jobs-deployment"] },
	"a label job on one model, on a machine with a slot count alone": { kind: "forge", budget: false, fixed: true, keys: [...HEAD, "wait-for", "host-slots", "locks", "repository-slots", "project-slots", "settings", "subscription", "model-endpoint", "private-endpoint-slots", "question", "approval", "one-shot", ...TAIL, "branch-protection", "tokens-day", "jobs-scope", "jobs-project", "jobs-deployment", "job-cap", "dollars-deployment", "dollars-scope", "dollars-project", "dollars-model"] },
	"a schedule in a folder": { kind: "local", budget: false, fixed: true, keys: [...HEAD, "wait-for", "host-slots", "locks", "folder", "project-slots", "settings", "subscription", "model-endpoint", "private-endpoint-slots", "one-shot", ...TAIL, "tokens-day", "jobs-scope", "jobs-project", "jobs-deployment", "job-cap", "dollars-deployment", "dollars-scope", "dollars-project", "dollars-model"] },
	"a schedule on a repository": { kind: "cron", budget: false, fixed: true, keys: [...HEAD, "wait-for", "host-slots", "locks", "schedule", "repository-slots", "project-slots", "settings", "subscription", "model-endpoint", "private-endpoint-slots", ...TAIL, "branch-protection", "tokens-day", "jobs-scope", "jobs-project", "jobs-deployment", "job-cap", "dollars-deployment", "dollars-scope", "dollars-project", "dollars-model"] },
};

/** How each bound of this world stops a job: a wait where its row records one, unless the world above makes it refuse. */
const REFUSES_HERE = new Set(["job-size", "private-endpoint", "venue-floor", "egress", "secrets", "model-choice"]);
const stateIn = (blocked) => (key) => {
	const bound = PICKUP_BOUNDS[pickupBoundIndex(key)];
	return !blocked.has(key) ? null : bound.holds.length === 0 || REFUSES_HERE.has(key) ? "refuses" : "holds";
};

for (const [name, { keys, ...shape }] of Object.entries(CASES)) {
	test(`the worker asks in the table's order: ${name}`, { skip }, async () => {
		assert.ok(keys.every((key) => pickupBoundIndex(key) !== -1), "every key of the case is a row");
		const blocked = new Set(keys);
		const spoke = [];
		while (blocked.size > 0) {
			const expected = firstPickupBound(stateIn(blocked));
			const got = await spokenBy(world({ ...shape, blocked }), blocked);
			assert.equal(got, expected, `with ${blocked.size} bounds in the way the worker names ${got}, and the table says ${expected}; before it: ${spoke.join(", ")}`);
			spoke.push(got);
			blocked.delete(expected);
		}
		assert.equal(await spokenBy(world({ ...shape, blocked }), blocked), null, "with nothing in the way the job runs");
	});

	test(`and so for any two of them: ${name}`, { skip }, async () => {
		for (const [i, one] of keys.entries()) {
			for (const other of keys.slice(i)) {
				const blocked = new Set([one, other]);
				assert.equal(await spokenBy(world({ ...shape, blocked }), blocked), firstPickupBound(stateIn(blocked)), `${one} and ${other}`);
			}
		}
	});
}

test("a plan that refuses is said after a full machine and after a busy private endpoint, as a refused model choice is", { skip }, async () => {
	const shape = { kind: "forge", budget: true, fixed: true, planRefuses: true };
	const states = { subscription: "refuses", "host-room": "holds", "private-endpoint-slots": "holds", "branch-protection": "refuses" };
	for (const other of Object.keys(states)) {
		const blocked = new Set(["subscription", other]);
		const expected = firstPickupBound((key) => (blocked.has(key) ? states[key] : null));
		assert.equal(await spokenBy(world({ ...shape, blocked }), blocked), expected, `a refused plan and ${other}`);
		assert.equal(expected, ["host-room", "private-endpoint-slots"].includes(other) ? other : "subscription");
	}
});

test("each row was made to speak by the running worker, but the two nothing here can run", { skip }, () => {
	const ran = new Set(Object.values(CASES).flatMap((c) => c.keys));
	// A paused queue hands out no job at all (BullMQ's own), and the ledger for work outside the envelope's projects is held by
	// the reservation's own order above.
	assert.deepEqual(PICKUP_BOUNDS.map((b) => b.key).filter((key) => !ran.has(key)), ["queue-pause", "dollars-other"]);
});
