import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ALLOC_PLAN_KEY, governedDollars, neutralState } from "@edgehero/pi-dispatch/allocation";
import { dayKey, monthKey, weekKey } from "@edgehero/pi-dispatch/budget";
import { DOLLAR_KEY_PREFIX, dollarLedgers, dollarWindowCaps, reserveDollars } from "@edgehero/pi-dispatch/dollar-budget";
import { envelopeDigest, parseEnvelope } from "@edgehero/pi-dispatch/envelope";
import { memberScopeOf, parseProjects, projectOf } from "@edgehero/pi-dispatch/projects";
import { estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";
import { dollarCapsFor, modelDollarKeyPrefix, modelDollarRows, parseScopedLimits, projectDollarCapsFor, scopeDollarKeyPrefix } from "@edgehero/pi-dispatch/scoped-limits";
import { leftText, plannedJob, splitInForce } from "../src/dollars-left.mjs";
import { readDollarsLeft } from "../src/read-model.mjs";
import { pickupModelRoles } from "@edgehero/pi-dispatch/model-roles";
import { TRIGGERS_FILE_VERSION } from "@edgehero/pi-dispatch/triggers";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1603: what today has left for a run nobody confirmed yet, by the worker's own rules.

const NOW = new Date("2026-12-24T10:00:00Z");
const root = tempDir("dollars-left-");
let n = 0;
/** A deployment's files, each left out where it is not given, and a Valkey that holds `counters`. */
function deployment({ settings, limits, projects, envelope, plan = null, counters = {} } = {}) {
	const dir = path.join(root, String(++n));
	fs.mkdirSync(dir);
	const file = (name, value) => {
		const at = path.join(dir, name);
		if (value !== undefined) fs.writeFileSync(at, typeof value === "string" ? value : JSON.stringify(value));
		return at;
	};
	const paths = {
		valkeyUrl: "redis://127.0.0.1:1", settingsFile: file("settings.json", settings), scopedLimitsPath: file("scoped-limits.json", limits && (typeof limits === "string" ? limits : { version: 2, limits })),
		projectsFile: projects === undefined ? null : file("projects.json", typeof projects === "string" ? projects : { version: 1, projects }), envelopeFile: envelope === undefined ? null : file("envelope.json", envelope),
	};
	const held = new Map(Object.entries(counters));
	if (plan !== null) held.set(ALLOC_PLAN_KEY, typeof plan === "string" ? plan : JSON.stringify(plan));
	const asked = [];
	const redis = {
		asked,
		get: async (k) => { asked.push(k); return held.get(k) ?? null; },
		mget: async (...k) => { asked.push(...k); return k.map((key) => held.get(key) ?? null); },
		incrby: async (k, v) => { held.set(k, String(Number(held.get(k) ?? 0) + v)); return Number(held.get(k)); },
		decrby: async (k, v) => { held.set(k, String(Number(held.get(k) ?? 0) - v)); return Number(held.get(k)); },
		expire: async () => 1,
	};
	return { paths, redis, held };
}
const JOB = { kind: "github", repo: "acme/web", target: "acme/web#1", flow: "fix", provider: "openai", model: "gpt-9", models: ["openai/gpt-9"], maxCostUsd: "2.00" };
const jobs = (...data) => data.map((d) => ({ data: d, reserve: estimateReserve(d) }));
const left = (d, list = jobs(JOB), over = {}) => readDollarsLeft({ jobs: list, paths: d.paths, redis: d.redis, now: NOW, ...over });
const DAY = dayKey(NOW, DOLLAR_KEY_PREFIX);

test("a run that just fills the limit fits, and one micro-dollar more does not", async () => {
	const settings = { dailyCostUsd: "25.00" };
	const fits = await left(deployment({ settings, counters: { [DAY]: "23000000" } }));
	assert.deepEqual(fits, { kind: "deployment", model: null, window: "day", capMicros: 25_000_000, usedMicros: 23_000_000, addMicros: 2_000_000, fits: true });
	assert.equal(leftText(fits), "Now $23.00 of today's $25.00 for the whole deployment is used or held, so it fits.");
	const not = await left(deployment({ settings, counters: { [DAY]: "23000001" } }));
	assert.equal(not.fits, false);
	assert.match(leftText(not), /so it does not fit: the worker would refuse it\.$/);
	assert.equal((await left(deployment({ settings }))).usedMicros, 0, "a window nothing was held in yet");
});

test("the tightest of every limit that applies is the one said, each by its kind", async () => {
	const limits = [{ scope: "github:acme/web", weekUsd: "10.00" }, { scope: "project:shop", monthUsd: "30.00" }, { scope: "model:openai/gpt-9", dayUsd: "8.00" }, { scope: "model:openai/other", dayUsd: "1.00" }, { scope: "github:acme/api", dayUsd: "1.00" }];
	const projects = [{ id: "shop", members: ["github:acme/web"] }];
	const keys = { deployment: DAY, repository: weekKey(NOW, scopeDollarKeyPrefix("github:acme/web")), project: monthKey(NOW, scopeDollarKeyPrefix("project:shop")), model: dayKey(NOW, modelDollarKeyPrefix("openai/gpt-9")) };
	const said = { deployment: /today's \$25\.00 for the whole deployment/, repository: /this week's \$10\.00 for its repository/, project: /this month's \$30\.00 for its project/, model: /today's \$8\.00 for the model openai\/gpt-9/ };
	const room = { deployment: 25, repository: 10, project: 30, model: 8 };
	for (const kind of Object.keys(keys)) {
		const got = await left(deployment({ settings: { dailyCostUsd: "25.00" }, limits, projects, counters: { [keys[kind]]: String((room[kind] - 3) * 1e6) } }));
		assert.equal(got.kind, kind);
		assert.match(leftText(got), said[kind]);
		assert.doesNotMatch(JSON.stringify(got), /acme|shop/, "no scope rides along");
	}
	const folder = { kind: "local", folder: "/srv/notes", flow: "tidy", maxCostUsd: "2.00" };
	const got = await left(deployment({ limits: [{ scope: "/srv/notes", dayUsd: "3.00" }] }), jobs(folder));
	assert.match(leftText(got), /for its folder/);
	assert.doesNotMatch(JSON.stringify(got), /srv/);
});

test("a planner's job is matched by the forge it names beside it, a folder's by its folder, a trigger's by its schedule", async () => {
	const { kind: _kind, ...bare } = JOB;
	assert.deepEqual(plannedJob({ job: bare, forge: "gitlab" }), { ...bare, kind: "gitlab" });
	assert.deepEqual(plannedJob({ kind: "local", job: { folder: "/srv/notes" } }), { folder: "/srv/notes", kind: "local" });
	assert.deepEqual(plannedJob({ schedule: { data: { kind: "github", repo: "acme/web" } } }), { kind: "github", repo: "acme/web" });
	assert.equal(plannedJob({ schedule: {} }), null);
	assert.equal(plannedJob(), null);
	const got = await left(deployment({ limits: [{ scope: "github:acme/web", dayUsd: "3.00" }] }), [{ data: plannedJob({ job: bare, forge: "github" }), reserve: estimateReserve(bare) }]);
	assert.equal(got.kind, "repository");
});

test("a run that holds no dollars, and a deployment with no dollar limit, say nothing and ask Valkey nothing", async () => {
	const limited = deployment({ settings: { dailyCostUsd: "25.00" } }), open = deployment();
	assert.equal(await left(limited, jobs({ ...JOB, maxCostUsd: "0" })), null);
	assert.equal(await left(limited, [{ data: JOB, reserve: { unknown: true } }, { data: JOB, reserve: null }]), null);
	assert.equal(await left(open), null);
	assert.deepEqual([limited.redis.asked, open.redis.asked], [[], []]);
	assert.equal(leftText(null), null);
});

test("several runs are held together, each in its own limits", async () => {
	const limits = [{ scope: "github:acme/web", dayUsd: "5.00" }];
	const d = deployment({ settings: { dailyCostUsd: "25.00" }, limits });
	const api = { ...JOB, repo: "acme/api" };
	const two = await left(d, jobs(JOB, JOB, api));
	assert.deepEqual([two.kind, two.addMicros, two.fits], ["repository", 4_000_000, true]);
	assert.match(leftText(two, 3), /so they fit together\.$/);
	const three = await left(d, jobs(JOB, JOB, JOB, api));
	assert.equal(three.fits, false);
	// The tightest once they are all held: the deployment has less room before them, and the repository after them.
	const after = await left(deployment({ settings: { dailyCostUsd: "10.00" }, limits: [{ scope: "github:acme/web", dayUsd: "8.00" }], counters: { [DAY]: "3000000" } }), jobs(JOB, api, api));
	assert.deepEqual([after.kind, after.addMicros], ["deployment", 6_000_000]);
	const alone = await left(deployment({ settings: { dailyCostUsd: "10.00" }, limits: [{ scope: "github:acme/web", dayUsd: "8.00" }], counters: { [DAY]: "1000000" } }), jobs(JOB, api));
	assert.equal(alone.kind, "deployment");
	assert.match(leftText(three, 4), /they do not all fit: the worker would refuse what is over\.$/);
});

test("a model only the pickup picks, and an act with no job of its own, say what is not looked at", async () => {
	const limits = [{ scope: "model:openai/gpt-9", dayUsd: "1.00" }], settings = { dailyCostUsd: "25.00" };
	const pool = { ...JOB, provider: undefined, model: undefined, models: undefined, modelSelection: { strategy: "random", candidates: ["openai/gpt-9", "anthropic/claude"] } };
	for (const data of [pool, { ...JOB, fallbackModels: ["anthropic/claude"] }]) {
		const got = await left(deployment({ settings, limits }), jobs(data));
		assert.deepEqual([got.kind, got.later, got.fits], ["deployment", true, true]);
		assert.match(leftText(got), /The model it picks may have a limit of its own\.$/);
	}
	// A list the deployment sets is the job's where it names none, and a model on a plan with no extra usage bills no limit.
	const unlisted = { ...JOB, models: undefined };
	assert.equal((await left(deployment({ settings, limits }), jobs(unlisted))).kind, "model", "no list: any model may be called");
	assert.equal((await left(deployment({ settings, limits }), jobs(unlisted), { env: { PI_ALLOWED_MODELS: "openai/other" } })).kind, "deployment");
	assert.equal((await left(deployment({ settings, limits }), jobs(JOB), { notional: new Set(["openai"]) })).kind, "deployment");
	assert.equal((await left(deployment({ settings }), jobs(pool))).later, undefined, "no model has a limit");
	const drawn = await left(deployment({ settings, limits }), [{ data: pool, reserve: estimateReserve(pool, { drawn: { provider: "openai", model: "gpt-9" } }) }]);
	assert.deepEqual([drawn.kind, drawn.fits], ["model", false], "a run that keeps its drawn model is judged by it");
	const alone = await left(deployment({ settings, limits }), [{ data: null, reserve: { dollarsMicros: 500_000 } }]);
	assert.deepEqual([alone.kind, alone.partial], ["deployment", true]);
	assert.match(leftText(alone), /is not looked at here\.$/);
});

test("what cannot be read is never said to fit", async () => {
	const settings = { dailyCostUsd: "25.00" };
	const broken = { get: async () => { throw new Error("ECONNREFUSED"); }, mget: async () => [] };
	const awake = setTimeout(() => {}, 5_000);
	for (const [d, over, why] of [
		[deployment({ settings }), { redis: broken }, "valkey"], [deployment({ settings }), { redis: { get: () => new Promise(() => {}) }, timeoutMs: 20 }, "valkey"],
		[deployment({ settings: "{" }), {}, "settings"], [deployment({ settings }), { env: { PI_WEEKLY_COST_USD: "lots" } }, "settings"],
		[deployment({ settings, limits: "{" }), {}, "limits"], [deployment({ settings, projects: "{" }), {}, "projects"], [deployment({ settings, envelope: "{" }), {}, "envelope"],
		[deployment({ settings, counters: { [DAY]: "-5" } }), {}, "counter"], [deployment({ settings, counters: { [DAY]: "x" } }), {}, "counter"],
		[deployment({ settings, plan: { version: 1 } }), {}, "split"],
	]) {
		const got = await left(d, undefined, over);
		assert.deepEqual(got, { unread: why });
		assert.equal(leftText(got), "What the dollar limits have left now is not known: it could not be read.");
	}
	clearTimeout(awake);
	// Without a client of its caller's it opens its own, and one that refuses answers.
	const d = deployment({ settings });
	assert.deepEqual(await readDollarsLeft({ jobs: jobs(JOB), paths: d.paths, now: NOW, redisFn: () => { throw new Error("no"); } }), { unread: "valkey" });
});

const ENVELOPE = { version: 1, window: "day", totalUsd: "20.00", floorsUsd: { shop: "0" }, defaultWeights: { shop: 1, _other: 1 } };
const PROJECTS = [{ id: "shop", members: ["github:acme/web"] }];
const envelopeOf = (raw = ENVELOPE) => parseEnvelope(JSON.stringify(raw), "envelope.json", { projects: parseProjects(JSON.stringify({ version: 1, projects: PROJECTS }), "p"), limits: [], maxCostMicros: 3_000_000 });

test("a budget split holds a project to its share, and one made for another envelope is not known", async () => {
	const envelope = envelopeOf(), digest = envelopeDigest(envelope), state = neutralState(envelope, digest, NOW);
	const share = state.allocations.shop;
	const shop = await left(deployment({ settings: { maxCostUsd: "3.00" }, projects: PROJECTS, envelope: ENVELOPE, plan: state }));
	assert.deepEqual([shop.kind, shop.capMicros], ["project", share]);
	const other = await left(deployment({ settings: { maxCostUsd: "3.00" }, projects: PROJECTS, envelope: ENVELOPE }), jobs({ ...JOB, repo: "acme/api" }));
	assert.deepEqual([other.kind, other.capMicros], ["other", state.allocations._other], "no split yet: the envelope's own weights");
	assert.match(leftText(other), /for work in no project of the budget split/);
	assert.deepEqual(await left(deployment({ settings: { maxCostUsd: "3.00" }, projects: PROJECTS, envelope: ENVELOPE, plan: { ...state, envelopeDigest: "0".repeat(64) } })), { unread: "split" });
	const plan = { ...state, planId: "p1", allocations: { shop: 1, _other: 2 } };
	const on = { ...envelope, delegation: { ...envelope.delegation, enabled: true } }, off = { ...envelope, delegation: { ...envelope.delegation, enabled: false } };
	const of = (e, s) => splitInForce({ envelope: e, digest, state: s, now: NOW }).allocations.shop;
	assert.equal(of(on, { ...plan, validUntil: "2026-12-25T00:00:00Z" }), 1);
	assert.equal(of(on, { ...plan, validUntil: "2026-12-24T10:00:00Z" }), share, "a plan that ran out");
	assert.equal(of(off, plan), share, "delegation is off");
});

test("the answer is the worker's own: over many deployments, what fits here is what its reservation takes", async () => {
	let seed = 7;
	const pick = (list) => list[((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % list.length];
	const envelope = envelopeOf(), digest = envelopeDigest(envelope);
	const usd = () => pick([undefined, undefined, undefined, "4.00", "9.00", "40.00"]);
	let refused = 0, taken = 0;
	for (let i = 0; i < 400; i++) {
		const rows = [["github:acme/web"], ["project:shop"], ["model:openai/gpt-9"], ["model:openai/other"]].map(([scope]) => Object.fromEntries(Object.entries({ scope, dayUsd: usd(), weekUsd: usd(), monthUsd: usd() }).filter(([, v]) => v !== undefined))).filter((r) => Object.keys(r).length > 1);
		const settings = Object.fromEntries(Object.entries({ maxCostUsd: "3.00", dailyCostUsd: usd(), weeklyCostUsd: usd(), monthlyCostUsd: usd() }).filter(([, v]) => v !== undefined));
		const job = { ...JOB, repo: pick(["acme/web", "acme/api"]), maxCostUsd: pick(["2.00", "3.00"]), models: pick([["openai/gpt-9"], undefined]) };
		const governed = pick([true, false]);
		const roles = pick([null, { default: { helper: "openai/other" } }]);
		const step = await pickupModelRoles(job, { settings: { provider: "openai", model: "gpt-9" }, allowedModels: null, readRoles: () => roles ?? {}, project: null });
		const d = deployment({ settings, limits: rows, projects: PROJECTS, ...(governed ? { envelope: ENVELOPE } : {}) });
		const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: rows }), "l"), project = projectOf(job, PROJECTS);
		// As the worker's pickup builds them (index.mjs `readDollars`, processor.mjs).
		const operator = { dollarCaps: dollarWindowCaps(settings), scopedDollars: dollarCapsFor(job, limits), projectDollars: projectDollarCapsFor(limits, project) };
		const held = governed ? governedDollars({ envelope, state: neutralState(envelope, digest, NOW), member: project === null ? null : { id: project, member: memberScopeOf(job) }, operator }) : operator;
		const ledgers = dollarLedgers(held.dollarCaps, { scope: held.scopedDollars, project: held.projectDollars, other: held.otherDollars ?? null, models: modelDollarRows(limits, step.job.models ?? null) });
		for (const l of ledgers) for (const keyOf of [dayKey, weekKey, monthKey]) if (pick([true, false])) d.held.set(keyOf(NOW, l.keyPrefix), pick(["1000000", "2000000", "6000000", "7000000"]));
		if (roles !== null) roleMap(d, roles);
		const got = await left(d, jobs(job));
		const worker = await reserveDollars(d.redis, { ledgers, amountMicros: Number(job.maxCostUsd) * 1e6, now: NOW });
		assert.equal(got === null || got.fits, worker.allowed, JSON.stringify({ rows, settings, job, got, worker }));
		if (worker.allowed) taken += 1; else refused += 1;
	}
	assert.ok(refused > 50 && taken > 50, `both answers were met (${taken} taken, ${refused} refused)`);
});

const roleMap = (d, modelRoles) => {
	d.paths.triggersPath = path.join(path.dirname(d.paths.settingsFile), "triggers.json");
	fs.writeFileSync(d.paths.triggersPath, typeof modelRoles === "string" ? modelRoles : JSON.stringify({ version: TRIGGERS_FILE_VERSION, modelRoles, triggers: [] }));
	return d;
};

test("a role's model is held with the job's own, as the worker holds it, and what cannot be told is said to be open", async () => {
	const limits = [{ scope: "model:anthropic/claude-haiku-5-5", dayUsd: "1.00" }], settings = { dailyCostUsd: "25.00" };
	const by = (roles, job = JOB) => left(roleMap(deployment({ settings, limits }), roles), jobs(job));
	assert.equal((await by({})).kind, "deployment");
	const got = await by({ default: { helper: "anthropic/claude-haiku-5-5" } });
	assert.deepEqual([got.kind, got.model, got.fits], ["model", "anthropic/claude-haiku-5-5", false]);
	assert.equal((await by({ shop: { helper: "anthropic/claude-haiku-5-5" } })).kind, "deployment", "another project's role");
	// Which of a role's candidates a job takes turns on what its machine holds, and a role nobody declared starts nothing.
	for (const [roles, job] of [[{ default: { helper: { candidates: ["anthropic/claude-haiku-5-5", "openai/other"] } } }, JOB], [{ default: { helper: "openai/other" } }, { ...JOB, provider: undefined, model: "role:gone", models: undefined }]]) {
		const open = await by(roles, job);
		assert.deepEqual([open.kind, open.later, open.fits], ["deployment", true, true]);
		assert.match(leftText(open), /The model it picks may have a limit of its own\.$/);
	}
	assert.deepEqual(await left(roleMap(deployment({ settings, limits }), "{"), jobs(JOB)), { unread: "roles" });
	assert.equal((await left(roleMap(deployment({ settings }), "{"), jobs(JOB))).kind, "deployment", "no model has a limit: the roles are not asked");
});

test("several runs of which one's hold is not known are never said to fit, and are said not to where the others already do not", async () => {
	const d = () => deployment({ settings: { dailyCostUsd: "5.00" } });
	const open = { data: JOB, reserve: { unknown: true } };
	const some = await left(d(), [...jobs(JOB, JOB), open]);
	assert.equal(leftText(some, 3), "Now $0.00 of today's $5.00 for the whole deployment is used or held. Whether they fit together is not known, since what 1 of them holds is not.");
	assert.match(leftText(await left(d(), [...jobs(JOB, JOB, JOB), open]), 4), /do not all fit/);
	assert.match(leftText(await left(d(), jobs(JOB, { ...JOB, maxCostUsd: "0" })), 2), /so they fit together/, "a run that holds nothing is a known nothing");
});

test("an act with no job of its own is held to a budget split's whole", async () => {
	const got = await left(deployment({ settings: { maxCostUsd: "3.00" }, projects: PROJECTS, envelope: ENVELOPE, counters: { [DAY]: "19600000" } }), [{ data: null, reserve: { dollarsMicros: 500_000 } }]);
	assert.deepEqual([got.kind, got.capMicros, got.fits, got.partial], ["deployment", 20_000_000, false, true]);
});
