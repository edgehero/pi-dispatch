/** A Valkey, the queues and the triggers file as task-clock.mjs asks them (issue #1699), in memory, with a clock a test turns. */
import { queuedByOf } from "../../src/trigger-identity.mjs";
import { parseTriggers } from "../../src/triggers.mjs";
import { workDueKey, workDueMember, workFactsKey } from "../../src/work-record.mjs";
import { makeTaskClock } from "../../src/task-clock.mjs";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const T0 = Date.parse("2026-12-30T09:00:00Z");
export const RAW = Object.freeze([
	{ name: "Fix api issues", on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix" } },
	{ name: "Sort new issues", on: { type: "label", any: ["new"] }, run: { kind: "github", flow: "sort" } },
	{ name: "Test main", on: { type: "after_merge", id: "main-api", paths: ["**"] }, run: { kind: "github", repository: "acme/api", flow: "test-main", task: "Test it." } },
]);

export function clockValkey(clock) {
	const strings = new Map(), hashes = new Map(), sets = new Map(), ttl = new Map();
	const alive = (k) => { const s = strings.get(k); if (s !== undefined && s.until !== null && s.until <= clock.now) strings.delete(k); return strings.get(k)?.v ?? null; };
	const hash = (k) => hashes.get(k) ?? hashes.set(k, new Map()).get(k);
	return {
		strings, hashes, sets, ttl, writes: [],
		get: async (k) => alive(k),
		mget: async (...ks) => ks.map(alive),
		set: async (k, v, _px, ms, nx) => { if (nx === "NX" && alive(k) !== null) return null; strings.set(k, { v, until: ms === undefined ? null : clock.now + Number(ms) }); return "OK"; },
		zrange: async (k) => [...(sets.get(k) ?? [])],
		hget: async (k, f) => hash(k).get(f) ?? null, hgetall: async (k) => Object.fromEntries(hash(k)), hexists: async (k, f) => Number(hash(k).has(f)),
		hset: async (k, f, v) => { hash(k).set(f, v); return 1; }, hsetnx: async (k, f, v) => (hash(k).has(f) ? 0 : (hash(k).set(f, v), 1)),
		hdel: async (k, ...fs) => fs.filter((f) => hash(k).delete(f)).length,
		pexpire: async (k, ms) => { ttl.set(k, Number(ms)); return 1; },
		async eval(script, _n, k, ...args) {
			if (script.includes("HGET")) { if (hash(k).get(args[0]) !== args[1]) return 0; hash(k).set(args[0], args[2]); return 1; }
			if ((alive(k) ?? "") !== args[0]) return 0;
			this.writes.push(k); strings.set(k, { v: args[1], until: clock.now + Number(args[2]) }); return 1;
		},
	};
}

/** One deployment: `facts(item, f)` what the looks know, `job(...)` what is on the queue, `minutes(n)` the time going on with a look each minute. */
export function clockWorld({ raw = RAW, asked = async () => false, mainState = async () => null, folderTasks = async () => [], ...more } = {}) {
	const clock = { now: T0 }, redis = clockValkey(clock), jobs = new Map(), lines = [];
	const loaded = parseTriggers(JSON.stringify({ version: 29, triggers: raw }), "triggers.json");
	const states = { asked, mainState, folderTasks };
	const queue = { name: "pi-jobs", getJobs: async ([state]) => [...jobs.values()].filter((j) => j.state === state) };
	const make = () => makeTaskClock({ redis, queues: async () => [queue], entries: () => ({ loaded, raw }), asked: (at) => states.asked(at), mainState: (id) => states.mainState(id), folderTasks: () => states.folderTasks(), now: () => clock.now, log: (event, f) => lines.push({ event, ...f }), ...more });
	const it = make();
	return {
		clock, redis, jobs, lines, loaded, raw, make, it, states,
		facts(item, f) {
			const key = workDueKey(item.slice(0, item.indexOf(":")));
			redis.sets.set(key, new Set([...(redis.sets.get(key) ?? []), workDueMember(item, "api")]));
			redis.strings.set(workFactsKey(item), { v: JSON.stringify({ v: 1, item, type: "issue", project: "api", pr: null, checks: null, itemState: "open", measured: true, runs: 0, since: clock.now, ...f }), until: null });
		},
		job(number, state, { row = 0, id = `gh-${number}-${row}`, why = null, over = {} } = {}) {
			jobs.set(id, { id, state, data: { kind: "github", repo: "acme/api", target: { type: "issue", number }, flow: raw[row].run.flow, trigger: { matched: { type: "label", index: row, label: raw[row].on.any?.[0] } }, queuedBy: queuedByOf(loaded[row]), ...over } });
			redis.hashes.delete(`defer:job:${id}`);
			if (why !== null) redis.hset(`defer:job:${id}`, "why", why);
			return id;
		},
		done(id) { jobs.delete(id); },
		/** Looks now, and then once for each of `n` minutes. */
		async minutes(n) { for (let i = 0; i < n; i++) { await it.look(); clock.now += MIN; } },
		clockOf: (item) => JSON.parse(redis.strings.get(`work:c:${item}`)?.v ?? "null"),
	};
}
