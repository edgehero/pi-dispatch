// Issue #1604: a pause window over everything holds the paid work that runs on no repository and no folder: councils, merge
// reviews, question groupings and model pool checks. It takes no slot and no money, its clocks start at the window's end, and
// a model check a person starts inside the window is refused with that reason.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeProcessor } from "../src/index.mjs";
import { runCheckPools } from "../src/model-pool-check-cli.mjs";
import { makePauseMarks, PAUSE_MARK_AFTER_MS, pauseMarkKey } from "../src/pause-marks.mjs";
import { EVERYTHING_PURPOSES, everythingPauseRefusal, heldByEverything, parsePauseWindows, pauseHoldOf, pauseHoldOfEverything } from "../src/pause-windows.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.UTC(2026, 6, 23, 23, 0);
const END = Date.UTC(2026, 6, 24, 6, 0);
const windowsOf = (scope) => parsePauseWindows(JSON.stringify({ windows: [{ scope, from: "22:00", to: "06:00", tz: "UTC" }] }), "p");

/** The gate as start.mjs wires it, over a job as its runtime resolved it. */
async function pickup(data, windows, { markFails = false } = {}) {
	const seen = { moves: [], incr: 0, containers: 0, marks: [], logs: [] };
	const processor = makeProcessor({
		cancelJob: () => {}, stopContainer: () => {},
		redis: { incr: async () => (seen.incr++, 1), decr: async () => 0, expire: async () => {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		pauseHold: (job, at) => (heldByEverything(job) ? pauseHoldOfEverything(windows, at) : pauseHoldOf(windows, job, at)),
		now: () => NOW, recordRun: () => {}, timeoutMs: 100_000,
		deps: {
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }), cleanup: async () => {}, comment: async () => {},
			runContainer: async () => (seen.containers++, { code: 0, aborted: false, turns: 1 }),
			modelPoolCheckRuntime: { resolve: async () => ({ data }) },
			pauseMarks: { mark: async (id, until) => { if (markFails) throw new Error("valkey"); seen.marks.push([id, until]); } },
			log: (event) => seen.logs.push(event),
		},
	});
	const job = { id: "own-1", attemptsMade: 0, name: data.kind, data, moveToDelayed: async (ts) => seen.moves.push(ts) };
	const result = await processor(job, "tok", new AbortController().signal).catch((error) => error.name);
	return { ...seen, result };
}
const own = (purpose) => ({ kind: "local", purpose, provider: "anthropic", model: "m" });

for (const purpose of EVERYTHING_PURPOSES) {
	test(`${purpose}: held to the end of a window over everything, before a slot or a cap, with that end kept`, async () => {
		const got = await pickup(own(purpose), windowsOf("*"));
		assert.deepEqual([got.result, got.moves, got.incr, got.containers, got.marks], ["DelayedError", [END], 0, 0, [["own-1", END]]]);
		const other = await pickup(own(purpose), windowsOf("acme/web"));
		assert.deepEqual([other.moves, other.marks], [[], []], "a window of one repository is not over it");
	});
}

test("the four are the purposes their resolve gives, and ordinary work is judged by its own scope", async () => {
	const files = { council: "council-runtime", "merge-review": "merge-review", "zero-touch-grouping": "question-group-runtime", "model-pool-check": "model-pool-check-runtime" };
	assert.deepEqual(Object.keys(files).sort(), [...EVERYTHING_PURPOSES].sort());
	for (const [purpose, file] of Object.entries(files)) {
		const source = readFileSync(new URL(`../src/${file}.mjs`, import.meta.url), "utf8");
		assert.ok(source.includes(`purpose: "${purpose}"`) || /purpose: (COUNCIL_KIND|MERGE_REVIEW_KIND)/.test(source), `${file} gives ${purpose}`);
	}
	const folder = { kind: "local", folder: "/srv/site", flow: "tidy", task: "t" };
	assert.equal(heldByEverything(folder), false);
	const got = await pickup(folder, windowsOf("*"));
	assert.deepEqual([got.result, got.moves, got.marks], ["DelayedError", [END], []], "held as it always was, with no mark: it has no clock to move");
});

test("a mark that could not be written never stops the wait", async () => {
	const got = await pickup(own("council"), windowsOf("*"), { markFails: true });
	assert.deepEqual([got.result, got.moves], ["DelayedError", [END]]);
	assert.ok(got.logs.includes("pause_mark_failed"));
});

test("the mark is the last window's end, and outlives both clocks", async () => {
	const kept = new Map();
	const marks = makePauseMarks({ now: () => NOW, redis: { set: async (key, value, px, ms) => kept.set(key, { value, px, ms }), get: async (key) => kept.get(key)?.value ?? null } });
	assert.equal(await marks.heldUntil("own-1"), null);
	await marks.mark("own-1", END);
	assert.deepEqual(kept.get(pauseMarkKey("own-1")), { value: String(END), px: "PX", ms: END - NOW + PAUSE_MARK_AFTER_MS });
	assert.equal(await marks.heldUntil("own-1"), END);
	// The window was taken away while it waited: it goes on now, so its clock starts now and not at the old end.
	await marks.started("own-1"); assert.equal(await marks.heldUntil("own-1"), NOW);
	await marks.started("never-held"); assert.equal(await marks.heldUntil("never-held"), null);
	await marks.mark("own-1", NOW - 5); await marks.started("own-1"); assert.equal(await marks.heldUntil("own-1"), NOW - 5, "one that ended by itself keeps its end");
	for (const [id, until] of [["a b", END], ["own-2", Number.NaN], [null, END]]) await marks.mark(id, until);
	assert.equal(kept.size, 1, "nothing is written for what is no job or no time");
	kept.set(pauseMarkKey("own-3"), { value: "soon" });
	assert.equal(await marks.heldUntil("own-3"), null);
});

test("a merge review's deadline goes back to its delay, and no list says it waits in a pause window", async () => {
	const later = NOW + 3_600_000;
	const moves = [];
	const evals = [];
	const processor = makeProcessor({
		cancelJob: () => {}, stopContainer: () => {}, redis: { eval: async (...a) => evals.push(a), incr: async () => 1 },
		getSettings: () => ({}), now: () => NOW, recordRun: () => {}, timeoutMs: 1000,
		deps: { log: () => {}, mergeGate: { reviewDeadline: async () => ({ outcome: null, lookAgainAt: later }), giveUp: async () => assert.fail("nothing failed") } },
	});
	const job = { id: "gate-1", attemptsMade: 0, opts: { attempts: 1 }, name: "merge-gate", data: { kind: "merge-gate", mergeGate: { step: "check-deadline", subject: { runId: "gh-1" } } }, moveToDelayed: async (...a) => moves.push(a) };
	await assert.rejects(processor(job, "tok", new AbortController().signal), (error) => error.name === "DelayedError");
	assert.deepEqual(moves, [[later, "tok"]]);
	assert.equal(evals.length, 0, "it counts and holds nothing");
});

test("a check a person starts inside the window is refused with the window's end; one outside, or with no file, goes on", async () => {
	assert.match(everythingPauseRefusal(windowsOf("*"), NOW), /^A pause window over everything is on until 2026-07-24 06:00 UTC, and it holds model checks too$/);
	assert.equal(everythingPauseRefusal(windowsOf("acme/web"), NOW), null);
	assert.equal(everythingPauseRefusal(windowsOf("*"), END), null);
	assert.equal(everythingPauseRefusal(null, NOW), null);
	const root = tempDir("pd-pause-check-");
	writeFileSync(join(root, "triggers.json"), JSON.stringify({ triggers: [] }));
	writeFileSync(join(root, "pause.json"), JSON.stringify({ windows: [{ scope: "*", from: "22:00", to: "06:00", tz: "UTC" }] }));
	const run = async (at) => {
		let out = "";
		const env = { PI_TRIGGERS_FILE: join(root, "triggers.json"), PI_PAUSE_WINDOWS_FILE: join(root, "pause.json") };
		const code = await runCheckPools(["--check-pools", "--cap-usd", "0.05"], {}, { cwd: root, now: () => at, write: (s) => (out += s), writeErr: (s) => (out += s), deps: { deploymentEnv: () => ({ env }), makeQueue: () => assert.fail("nothing is queued") } });
		return [code, out];
	};
	const [code, out] = await run(NOW);
	assert.equal(code, 2);
	assert.match(out, /A pause window over everything is on until 2026-07-24 06:00 UTC, .* Nothing was queued\./);
	assert.equal((await run(END))[0], 0);
});

test("the worker is wired so: the gate asks the windows over everything for the four, and both clocks read the same marks", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /pauseHold: \(job, now\) => \(heldByEverything\(job\) \? pauseHoldOfEverything\(pauseWindows\.current, now\) : pauseHoldOf\(pauseWindows\.current, job, now\)\),/);
	assert.match(start, /const pauseMarks = makePauseMarks\(\{ redis, now \}\);/);
	assert.match(start, /reviewHeldUntil: reviewStart\.heldUntil,/);
	assert.equal([...start.matchAll(/\n\t+pauseMarks,\n/g)].length, 2, "the council's clock and the pickup");
});
