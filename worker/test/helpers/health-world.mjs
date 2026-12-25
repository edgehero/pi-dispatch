/**
 * A health source from its measurement to its issue on a real Valkey (issue #1316): the measurer, the watch store and
 * runtime, the publisher and the repair record as start.mjs puts them together, with a clock, a forge of one Map and
 * measured answers the test sets. A database of its own on the test Valkey (`db`, one a test file, since files run side by side), whose keys this deletes at the end of its test.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRedisClient } from "../../src/connection.mjs";
import { makeHealthIssues } from "../../src/health-issue.mjs";
import { makeHealthMeasurer } from "../../src/health-measurer.mjs";
import { makeHealthRepair, makeHealthRepairStore } from "../../src/health-repair.mjs";
import { makeHealthStore } from "../../src/health-state.mjs";
import { makeWatchClosePolicy, makeWatchIssuePublisher } from "../../src/watch-issue.mjs";
import { makeWatchRuntime } from "../../src/watch-runtime.mjs";
import { makeWatchStore } from "../../src/watch-store.mjs";
import { tempDir } from "./temp-dir.mjs";

export const MIN = 60_000;
export const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the health tests REQUIRE VALKEY_TEST_URL");
export const skip = url ? false : "needs VALKEY_TEST_URL";

export const targetOf = (patch = {}) => ({ id: "sec", measure: "open-items", repo: "github:acme/web", label: "security", max: 0, ...patch });
export const sourceOf = (targets = [targetOf()], patch = {}) => ({ project: "web", health: { intervalMinutes: 30, targets }, ...patch });
export const ruleOf = (issue = {}, on = {}) => ({ on: { type: "watch", id: "web-rule", source: "web-health", fingerprint: ["target"], window: "1m", cooldown: "30m", maxPerDay: 50, ...on }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/web", closeAfter: "2h", ...issue } } });
export const repairOf = (run = {}) => ({ on: { type: "label", any: ["pi-fix"] }, run: { kind: "github", flow: "fix", healthRepair: { project: "web" }, ...run } });

// Databases 6 and 10, one for each file that builds this world: no test empties them and other files' keys stand in them, so a world
// takes away its own keys and no other (database 9, which this took before, is panel-audit-wiring's alone).
const OWN = Object.freeze(["health:*", "watch:*"]);

export async function healthWorld(t, { sources = { "web-health": sourceOf() }, triggers = [ruleOf()], probes = {}, runProbe = async () => ({ value: 100 }), db = 6 } = {}) {
	const redis = makeRedisClient(url, {});
	await redis.select(db);
	const ownKeys = async () => (await Promise.all(OWN.map((pattern) => redis.keys(pattern)))).flat();
	const wipe = async () => { const keys = await ownKeys(); if (keys.length > 0) await redis.del(...keys); };
	await wipe();
	const path = join(tempDir("pd-1316-world-"), "triggers.json");
	const world = { redis, path, clock: Date.UTC(2026, 11, 1), answer: () => ({ value: 0 }), reads: 0, forge: new Map(), wrote: [], logs: [], queue: [], items: { items: [], repos: [{ member: "github:acme/web", state: "read" }] }, busy: new Set(), capped: false };
	const now = () => world.clock;
	const log = (event, fields) => world.logs.push({ event, ...fields });
	world.write = (nextSources, nextTriggers) => writeFileSync(path, JSON.stringify({ version: 24, watchSources: nextSources, triggers: nextTriggers }));
	world.write(sources, triggers);
	world.projects = [{ id: "web", members: ["github:acme/web"] }];
	const store = makeHealthStore(redis);
	const watchStore = makeWatchStore(redis, { now });
	const adapter = {
		async findIssue({ marker }) { const at = [...world.forge].find(([, issue]) => issue.body.includes(marker)); return at === undefined ? null : { id: at[0] }; },
		async createIssue({ title, body }) { const id = world.forge.size + 1; world.forge.set(id, { title, body, state: "open" }); world.wrote.push("create"); return { id }; },
		async updateIssue({ id, title, body, state }) { const it = world.forge.get(Number(id)); Object.assign(it, { ...(title && { title }), ...(body && { body }), ...(state && { state }) }); world.wrote.push("update"); },
		async closeIssue({ id }) { world.forge.get(Number(id)).state = "closed"; world.wrote.push("close"); await world.onClose?.(); },
	};
	const publisher = makeWatchIssuePublisher({ redis, adapter, now, health: makeHealthIssues({ triggersPath: path, store, now }), ...makeWatchClosePolicy({ triggersPath: path }), reportClose: async (outcome) => { world.closes = [...(world.closes ?? []), outcome]; } });
	const runtime = makeWatchRuntime({ store: watchStore, triggersPath: path, now, log, publishIssue: publisher, enqueue: async (fields) => world.queue.push(fields) });
	const repairStore = makeHealthRepairStore(redis);
	const repair = makeHealthRepair({ redis, store: repairStore, healthStates: (source) => store.read(source), triggersPath: path, readItems: async (members) => { world.itemReads = [...(world.itemReads ?? []), members]; if (world.items === null) throw new Error("no answer"); return world.items; }, busyRefs: async () => { world.busyReads = (world.busyReads ?? 0) + 1; if (world.busy === null) throw new Error("no queue"); return world.busy; }, dayCapReached: async () => world.capped, runIdOf: (job) => job.id, now, log });
	const readTarget = async (target) => { world.reads += 1; const got = await world.answer(target); if (got instanceof Error) throw got; return got; };
	world.measurer = (options = {}) => makeHealthMeasurer({ redis, store, watchStore, triggersPath: path, projects: () => world.projects, enqueue: async (fields) => { world.queue.push(fields); }, requestFor: async () => async () => assert.fail("the test answers its own reads"), probes, runProbe, repair, now, log, readTarget, ...options });
	const first = world.measurer();
	Object.assign(world, { ownKeys, store, watchStore, adapter, publisher, runtime, repair, repairStore });
	/** The queue's jobs that are due, as a worker takes them. */
	world.work = async () => {
		const due = world.queue.filter((f) => f.dueAt <= world.clock);
		world.queue = world.queue.filter((f) => f.dueAt > world.clock);
		for (const f of due) {
			try {
				world.lastResult = await runtime.resolve({ kind: "watch", watch: { findingId: f.id, ruleId: f.ruleId, phase: f.phase ?? "dispatch" } }, `run-${f.id.slice(0, 8)}`);
			} catch (error) {
				// A forge that refused: the job fails, and a test that did not ask for it does too.
				if (!world.mayFail) throw error;
			}
		}
	};
	/** Lets `minutes` pass, `step` at a time: a look, the due jobs and the publisher's sweep each. */
	world.pass = async (minutes, { measure = true, sweep = true, step = 2 } = {}) => {
		for (let i = 0; i < minutes; i += step) {
			world.clock += step * MIN;
			if (measure) await first.tick();
			await world.work();
			if (sweep) await runtime.drain();
		}
	};
	world.state = async (id = "sec", source = "web-health") => (await store.read(source)).get(id) ?? null;
	/** What said it can run a probe is no longer alive: its marks ran out, which Valkey counts by its own clock. */
	world.marks = () => redis.keys("health:able:*");
	world.hostsGone = async () => { const keys = await world.marks(); if (keys.length > 0) await redis.del(...keys); };
	world.issue = (n = 1) => world.forge.get(n) ?? null;
	t.after(async () => { first.close(); await wipe(); redis.disconnect(); });
	return world;
}
