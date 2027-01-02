import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	ACTIVITY_FILE,
	ACTIVITY_GRACE_MS,
	ACTIVITY_IDLE_ENV,
	ACTIVITY_NET_FLOOR_BYTES,
	ACTIVITY_SAMPLE_MS,
	ACTIVITY_STALL_ENV,
	ACTIVITY_STOP_SETTLE_MS,
	activityFileWriter,
	activitySettleMs,
	createActivityWatch,
	enoughCpuMs,
	enoughNetMinutes,
	readActivityLimits,
	readNetBytes,
} from "../src/activity.mjs";
import { readCgroupCpuUsec } from "../src/cgroup-usage.mjs";
import { decideExit, EXIT_POLICY } from "../src/outcome.mjs";
import { createTranscriptMirror, RECORD_ACTIVITY, transcriptRecordMac, TRANSCRIPT_RECORD_MARKER } from "../src/transcript-mirror.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const MIN = 60_000;

/**
 * A watch on a fake clock with fake readers. `cpu` is the cgroup's total, `own` the runner's own CPU, `net` the bytes on
 * the interfaces; a test moves them and the clock, then calls `tick()` (one sample at the watch's interval).
 */
function harness({ idleMs = 15 * MIN, stallMs = null, sampleMs = ACTIVITY_SAMPLE_MS, cpu = 0, own = 0, net = 0, signature = () => "0:0", hung = null, endCalls = null } = {}) {
	const h = { t: 1_000_000, cpu, own, net, stops: [], counters: [], logs: [] };
	h.watch = createActivityWatch({
		limits: { idleMs, stallMs },
		sampleMs,
		now: () => h.t,
		timers: { setInterval: () => null, clearInterval: () => {} },
		readCpuUsec: () => h.cpu,
		readOwnCpuUsec: () => h.own,
		readNet: () => h.net,
		meterSignature: () => signature(h),
		writeCounters: (c) => h.counters.push({ ...c }),
		...(hung === null ? {} : { hung: hung(h) }),
		...(endCalls === null ? {} : { endCalls }),
		onStop: (reason) => h.stops.push(reason),
		log: (event, fields) => h.logs.push({ event, ...fields }),
	});
	h.watch.start();
	h.tick = (ms = sampleMs) => {
		h.t += ms;
		h.watch.sample();
	};
	/** Advance `total` ms in sample-sized steps, running `during` before each sample. */
	h.run = (total, during = () => {}) => {
		for (let done = 0; done < total; done += sampleMs) {
			during(h);
			h.tick();
		}
	};
	return h;
}

test("the limits are read from the worker's two variables, which then leave the environment", () => {
	const env = { [ACTIVITY_IDLE_ENV]: "900000", [ACTIVITY_STALL_ENV]: "14400000", OTHER: "x" };
	assert.deepEqual(readActivityLimits(env), { idleMs: 900000, stallMs: 14400000 });
	assert.deepEqual(env, { OTHER: "x" });
	assert.deepEqual(readActivityLimits({}), { idleMs: null, stallMs: null });
	assert.deepEqual(readActivityLimits({ [ACTIVITY_IDLE_ENV]: "" }), { idleMs: null, stallMs: null });
});

test("a broken limit is refused as a config error, never guessed around", () => {
	for (const bad of ["-1", "1.5", "15m", "999", "99999999999", " 900000", "0x10"]) {
		assert.throws(() => readActivityLimits({ [ACTIVITY_IDLE_ENV]: bad }), (err) => err?.exitCode === EXIT_POLICY || /invalid PI_JOB_IDLE_MS/.test(err?.message), bad);
	}
});

test("nothing happening for the idle limit stops the job as idle, once", () => {
	const h = harness();
	h.run(15 * MIN - ACTIVITY_SAMPLE_MS);
	assert.deepEqual(h.stops, []);
	h.tick();
	assert.deepEqual(h.stops, ["idle"]);
	h.run(5 * MIN);
	assert.deepEqual(h.stops, ["idle"], "a stop is decided once");
	assert.equal(h.logs.filter((l) => l.event === "activity_stop").length, 1);
});

test("a step resets both clocks; a tool's output resets only the idle clock", () => {
	const h = harness({ idleMs: 15 * MIN, stallMs: 30 * MIN });
	h.run(14 * MIN);
	h.watch.observe({ type: "tool_execution_start" });
	h.run(14 * MIN);
	assert.deepEqual(h.stops, [], "a step 14 minutes in reset the idle clock");
	// Output every minute keeps the job from being idle, but the agent takes no step: it stalls at 30 minutes after its last step.
	h.run(17 * MIN, (x) => {
		if (x.t % MIN < ACTIVITY_SAMPLE_MS) x.watch.observe({ type: "tool_execution_update" });
	});
	assert.deepEqual(h.stops, ["stalled"]);
});

test("a background build the agent waits on with a silent sleep is activity, not idleness (CPU of other processes)", () => {
	const h = harness();
	// 50% of a core used by other processes, every sample, for an hour: no event at all.
	h.run(60 * MIN, (x) => {
		x.cpu += (ACTIVITY_SAMPLE_MS * 1000) / 2;
	});
	assert.deepEqual(h.stops, []);
	// The build ends; nothing else happens: idle 15 minutes later.
	h.run(15 * MIN);
	assert.deepEqual(h.stops, ["idle"]);
});

test("an explicit stall limit stops a busy loop without a step at the configured limit, not before", () => {
	const h = harness({ stallMs: 240 * MIN });
	h.run(240 * MIN - ACTIVITY_SAMPLE_MS, (x) => {
		x.cpu += ACTIVITY_SAMPLE_MS * 1000;
	});
	assert.deepEqual(h.stops, []);
	h.cpu += ACTIVITY_SAMPLE_MS * 1000;
	h.tick();
	assert.deepEqual(h.stops, ["stalled"]);
});

test("a run that keeps taking steps for eight hours is never stopped", () => {
	const h = harness();
	h.run(8 * 60 * MIN, (x) => {
		if (x.t % (10 * MIN) < ACTIVITY_SAMPLE_MS) x.watch.observe({ type: "turn_start" });
	});
	assert.deepEqual(h.stops, []);
});

test("the runner's own CPU never counts: only what other processes used", () => {
	const h = harness();
	h.run(15 * MIN, (x) => {
		x.cpu += ACTIVITY_SAMPLE_MS * 1000;
		x.own += ACTIVITY_SAMPLE_MS * 1000;
	});
	assert.deepEqual(h.stops, ["idle"]);
});

test("CPU under the floor (an idle file watcher) is not activity", () => {
	const h = harness();
	h.run(15 * MIN, (x) => {
		x.cpu += (ACTIVITY_SAMPLE_MS * 1000) / 100; // 1% of a core
	});
	assert.deepEqual(h.stops, ["idle"]);
});

test("bytes on the network (a CI watch polling a remote) are activity; a quiet connection is not", () => {
	const busy = harness();
	busy.run(30 * MIN, (x) => {
		x.net += ACTIVITY_NET_FLOOR_BYTES;
	});
	assert.deepEqual(busy.stops, []);
	const quiet = harness();
	quiet.run(15 * MIN, (x) => {
		x.net += 100;
	});
	assert.deepEqual(quiet.stops, ["idle"]);
});

test("a change in what the meter counted is a step: an in-process subagent or a child pi process", () => {
	let calls = 0;
	const h = harness({ idleMs: 15 * MIN, stallMs: 30 * MIN, signature: () => `${calls}:0` });
	h.run(60 * MIN, (x) => {
		if (x.t % (10 * MIN) < ACTIVITY_SAMPLE_MS) calls += 1;
	});
	assert.deepEqual(h.stops, []);
});

test("pi's retry back-off suspends both clocks until its delay has passed", () => {
	const h = harness({ idleMs: 15 * MIN, stallMs: null });
	h.watch.observe({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 40 * MIN });
	h.run(40 * MIN);
	assert.deepEqual(h.stops, []);
	h.run(15 * MIN);
	assert.deepEqual(h.stops, ["idle"]);
});

test("a freeze (a sample far later than its interval) shifts the clocks instead of reading as idleness", () => {
	const h = harness();
	h.run(10 * MIN);
	h.tick(30 * MIN); // the container was paused for half an hour
	assert.deepEqual(h.stops, []);
	h.run(4 * MIN);
	assert.deepEqual(h.stops, []);
	h.run(2 * MIN);
	assert.deepEqual(h.stops, ["idle"]);
});

test("an unreadable cgroup reads as cpu:false and never as activity", () => {
	const h = harness();
	h.watch.stop();
	const w = createActivityWatch({
		limits: { idleMs: MIN, stallMs: null },
		sampleMs: 1000,
		now: () => h.t,
		timers: { setInterval: () => null, clearInterval: () => {} },
		readCpuUsec: () => null,
		readOwnCpuUsec: () => 0,
		readNet: () => {
			throw new Error("no /proc");
		},
		onStop: (reason) => h.stops.push(reason),
	});
	w.start();
	for (let i = 0; i < 60; i++) {
		h.t += 1000;
		w.sample();
	}
	assert.deepEqual(h.stops, ["idle"]);
	assert.deepEqual({ cpu: w.fields().cpu, net: w.fields().net }, { cpu: false, net: false });
});

test("after a stop, every new turn is aborted again, as the turn budget does", () => {
	const h = harness();
	h.run(15 * MIN);
	assert.deepEqual(h.stops, ["idle"]);
	h.watch.observe({ type: "turn_start" });
	h.watch.observe({ type: "message_update" });
	h.watch.observe({ type: "turn_start" });
	assert.deepEqual(h.stops, ["idle", "idle", "idle"]);
});

test("the counters only grow, change only on a sample that saw something, and carry no time", () => {
	const h = harness();
	assert.deepEqual(h.counters, [{ steps: 1, active: 1 }], "the baseline is written at start");
	h.tick();
	assert.equal(h.counters.length, 1, "a sample that saw nothing writes nothing");
	h.watch.observe({ type: "tool_execution_update" });
	h.tick();
	h.watch.observe({ type: "turn_end" });
	h.tick();
	assert.deepEqual(h.counters, [
		{ steps: 1, active: 1 },
		{ steps: 1, active: 2, by: ["output"] },
		{ steps: 2, active: 3 },
	]);
});

test("the exit line's field: whole seconds since the last step and activity, and which probes read", () => {
	const h = harness();
	h.watch.observe({ type: "turn_start" });
	h.run(2 * MIN);
	h.watch.observe({ type: "tool_execution_update" });
	h.run(MIN);
	assert.deepEqual(h.watch.fields(), { sinceStepS: 180, sinceActivityS: 60, sinceRestartS: 60, cpu: true, net: true });
});

test("the sample interval follows a short limit, never below a quarter second", () => {
	const watch = (limits) => createActivityWatch({ limits, timers: { setInterval: () => null, clearInterval: () => {} } });
	assert.equal(watch({ idleMs: 15 * MIN, stallMs: 240 * MIN }).interval, ACTIVITY_SAMPLE_MS);
	assert.equal(watch({ idleMs: 4000, stallMs: null }).interval, 1000);
	assert.equal(watch({ idleMs: null, stallMs: 1000 }).interval, 250);
});

test("the settle bound is a minute, or the shortest limit when shorter, never under five seconds", () => {
	assert.equal(activitySettleMs({ idleMs: 15 * MIN, stallMs: 240 * MIN }), ACTIVITY_STOP_SETTLE_MS);
	assert.equal(activitySettleMs({ idleMs: 3000, stallMs: null }), 5000);
	assert.equal(activitySettleMs({ idleMs: null, stallMs: 20_000 }), 20_000);
});

test("decideExit names an activity stop as a policy exit, after the spend stops and before the aborted message", () => {
	const aborted = { role: "assistant", stopReason: "aborted", content: [] };
	assert.deepEqual(decideExit({ budgetAborted: false, tokenAborted: false, activityStop: "idle", terminal: aborted }), { code: EXIT_POLICY, reason: "idle" });
	assert.deepEqual(decideExit({ budgetAborted: false, tokenAborted: false, activityStop: "stalled", terminal: aborted }), { code: EXIT_POLICY, reason: "stalled" });
	assert.equal(decideExit({ budgetAborted: true, budgetTurns: 31, tokenAborted: false, activityStop: "idle", terminal: aborted }).reason, "turn_budget");
	assert.equal(decideExit({ budgetAborted: false, meterStop: "cost-cap", tokenAborted: false, activityStop: "idle", terminal: aborted }).reason, "cost-cap");
	assert.notEqual(decideExit({ budgetAborted: false, tokenAborted: false, activityStop: "anything", terminal: aborted }).reason, "anything");
});

test("the counters file is written atomically beside the session file and never through a link", () => {
	const dir = tempDir("activity-");
	const session = join(dir, "current.jsonl");
	fs.writeFileSync(session, "");
	const write = activityFileWriter(session);
	write({ steps: 3, active: 7 });
	assert.deepEqual(JSON.parse(fs.readFileSync(join(dir, ACTIVITY_FILE), "utf8")), { v: 1, steps: 3, active: 7 });
	write({ steps: 3, active: 7, by: ["cpu", "network"] });
	assert.deepEqual(JSON.parse(fs.readFileSync(join(dir, ACTIVITY_FILE), "utf8")), { v: 1, steps: 3, active: 7, by: ["cpu", "network"] });
	write({ steps: 3, active: 7 });
	// A link planted where the temp file goes is not followed: the write fails quietly and the outside file is untouched.
	const outside = join(dir, "outside.txt");
	fs.writeFileSync(outside, "keep");
	fs.symlinkSync(outside, join(dir, `.${ACTIVITY_FILE}.tmp`));
	write({ steps: 4, active: 8 });
	assert.equal(fs.readFileSync(outside, "utf8"), "keep");
	assert.deepEqual(JSON.parse(fs.readFileSync(join(dir, ACTIVITY_FILE), "utf8")), { v: 1, steps: 3, active: 7 });
	// No session file, no writer.
	assert.doesNotThrow(() => activityFileWriter(undefined)({ steps: 1, active: 1 }));
});

test("on a copying venue the counters ride the transcript mirror as a signed `a` record after the baseline", () => {
	const dir = tempDir("activity-mirror-");
	const file = join(dir, "current.jsonl");
	fs.writeFileSync(file, "");
	const out = [];
	const mirror = createTranscriptMirror({ file, key: "k".repeat(64), runId: "run-1", write: (text) => out.push(text), timers: { setInterval: () => null, clearInterval: () => {} } });
	mirror.activity({ steps: 1, active: 1 });
	assert.equal(out.length, 0, "nothing before start");
	mirror.start();
	mirror.activity({ steps: 2, active: 5 });
	mirror.activity({ steps: 2, active: 6, by: ["network"] });
	assert.equal(out.length, 3);
	assert.deepEqual(JSON.parse(Buffer.from(out[2].trim().split(" ").at(-1), "base64").toString("utf8")), { v: 1, steps: 2, active: 6, by: ["network"] });
	const [seq, type, end, mac, payload] = out[1].slice(TRANSCRIPT_RECORD_MARKER.length).trim().split(" ");
	assert.deepEqual([seq, type, end], ["2", RECORD_ACTIVITY, "0"]);
	const bytes = Buffer.from(payload, "base64");
	assert.deepEqual(JSON.parse(bytes.toString("utf8")), { v: 1, steps: 2, active: 5 });
	assert.equal(mac, transcriptRecordMac("k".repeat(64), "run-1", 2, RECORD_ACTIVITY, 0, bytes));
});

test("the network reader sums every interface but loopback, and says null when there is none", () => {
	const dev = (rows) => ({ readFileSync: () => `Inter-|   Receive\n face |bytes\n${rows.join("\n")}\n` });
	const row = (name, rx, tx) => `  ${name}: ${rx} 1 0 0 0 0 0 0 ${tx} 1 0 0 0 0 0 0`;
	assert.equal(readNetBytes({ fs: dev([row("lo", 999, 999), row("eth0", 100, 50), row("eth1", 1, 2)]) }), 153);
	assert.equal(readNetBytes({ fs: dev([row("lo", 999, 999)]) }), null);
	assert.equal(readNetBytes({ fs: { readFileSync: () => { throw new Error("ENOENT"); } } }), null);
});

test("the CPU reader takes usage_usec from the job's own v2 cgroup, and null when there is none", () => {
	const files = {
		"/sys/fs/cgroup/cgroup.controllers": "cpu memory",
		"/proc/self/cgroup": "0::/\n",
		"/sys/fs/cgroup/cpu.stat": "usage_usec 123456\nuser_usec 100000\nsystem_usec 23456\n",
	};
	const fake = (map) => ({ readFileSync: (p) => (p in map ? map[p] : (() => { throw new Error("ENOENT"); })()), existsSync: (p) => p in map });
	assert.equal(readCgroupCpuUsec({ fs: fake(files) }), 123456);
	assert.equal(readCgroupCpuUsec({ fs: fake({}) }), null);
	assert.equal(readCgroupCpuUsec({ fs: fake({ ...files, "/proc/self/cgroup": "0::/../escape\n" }) }), null);
});

test("issue #1567: while a question waits nothing is judged, and the wait is not idleness afterwards", () => {
	const h = harness({ stallMs: 30 * MIN });
	h.run(10 * MIN);
	h.watch.hold();
	h.run(60 * MIN);
	assert.deepEqual(h.stops, []);
	h.watch.release();
	h.run(15 * MIN - ACTIVITY_SAMPLE_MS);
	assert.deepEqual(h.stops, [], "a whole limit from the answer");
	h.run(2 * ACTIVITY_SAMPLE_MS);
	assert.deepEqual(h.stops, ["idle"]);
	const plain = harness();
	plain.run(10 * MIN);
	plain.watch.release();
	plain.run(5 * MIN);
	assert.deepEqual(plain.stops, ["idle"], "a release of nothing resets nothing");
});

// Issue #1634. The minutes after the job's last step at which a leftover headless Chrome moved 4 KiB or more in a sample,
// measured with the job image and nothing else running (the busiest of the leftover cases on each architecture).
const CHROME_ARM64 = [0.1, 0.8, 1.1, 1.3, 2.3, 2.8, 5.9, 11.4, 19.9, 33];
const CHROME_AMD64 = [0.5, 1.0, 1.2, 2.7, 4.5, 6.2, 13.5];
/** Bursts at `minutes` after the start, `bytes` each, laid into the samples they fall in. */
const bursts = (minutes, bytes = 16_000) => {
	const start = 1_000_000;
	return (x) => {
		for (const m of minutes) if (start + m * MIN >= x.t && start + m * MIN < x.t + ACTIVITY_SAMPLE_MS) x.net += bytes;
	};
};
const stoppedAt = (h) => (h.t - 1_000_000) / MIN;
/** Runs until the watch stops the job, or `max` ms; the minute it stopped at, else null. */
const untilStop = (h, max, during) => {
	for (let done = 0; done < max && h.stops.length === 0; done += ACTIVITY_SAMPLE_MS) h.run(ACTIVITY_SAMPLE_MS, during);
	return h.stops.length > 0 ? stoppedAt(h) : null;
};

test("issue #1634: a leftover browser's bursts of traffic do not restart the limit", () => {
	for (const [name, minutes] of [["arm64", CHROME_ARM64], ["amd64", CHROME_AMD64]]) {
		for (const limit of [3, 5, 10, 15, 20, 30, 60]) {
			const h = harness({ idleMs: limit * MIN });
			const at = untilStop(h, 180 * MIN, bursts(minutes));
			assert.deepEqual(h.stops, ["idle"], `${name} ${limit}`);
			// Under a short limit its crowded first minutes may earn a restart; from 15 on it ends at the limit.
			assert.ok(at >= limit && at <= (limit <= 10 ? 17 : limit + 1.5), `${name}, a limit of ${limit}: stopped at ${at}`);
		}
	}
});

test("issue #1634: one burst or one CPU peak in every limit's length does not hold a frozen job", () => {
	const net = harness({ idleMs: 20 * MIN });
	assert.equal(untilStop(net, 12 * 60 * MIN, bursts(Array.from({ length: 48 }, (_, i) => 15 + i * 15))), 20);
	const cpu = harness({ idleMs: 20 * MIN });
	// 2 seconds of CPU every ten minutes: over the sample's floor, far under 24 seconds in the window.
	assert.equal(untilStop(cpu, 12 * 60 * MIN, (x) => {
		if (x.t % (10 * MIN) < ACTIVITY_SAMPLE_MS) x.cpu += 2_000_000;
	}), 20);
	// A burst in the limit's last minute holds the stop off until it is a minute and a half old, and no longer.
	const late = harness({ idleMs: 20 * MIN });
	assert.equal(untilStop(late, 60 * MIN, bursts([19.5])), 21.25);
});

test("issue #1634: how much is enough, at its edge", () => {
	assert.deepEqual([5, 15, 20, 60].map((m) => enoughNetMinutes(m * MIN)), [2, 6, 7, 19]);
	assert.deepEqual([3, 5, 10, 15, 20, 60].map((m) => enoughCpuMs(m * MIN)), [7_200, 12_000, 15_000, 18_000, 24_000, 72_000]);
	// Network: the seventh busy minute restarts the limit, the sixth does not.
	for (const [count, stop] of [[6, 20], [7, 27]]) {
		const h = harness({ idleMs: 20 * MIN });
		assert.equal(Math.round(untilStop(h, 60 * MIN, bursts(Array.from({ length: count }, (_, i) => i + 0.9)))), stop, `${count} busy minutes`);
	}
	// Many samples inside one minute are one busy minute.
	const crowd = harness({ idleMs: 20 * MIN });
	assert.equal(untilStop(crowd, 60 * MIN, bursts(Array.from({ length: 12 }, (_, i) => 0.05 + i * 0.25))), 20);
	// CPU: 23 s of it in peaks is not enough, 25 s is.
	for (const [ms, kept] of [[23_000, false], [25_000, true]]) {
		const h = harness({ idleMs: 20 * MIN });
		const at = untilStop(h, 60 * MIN, (x) => {
			const minute = (x.t - 1_000_000) / MIN;
			if (minute >= 1 && minute < 11 && Number.isInteger(minute)) x.cpu += (ms / 10) * 1000;
		});
		assert.equal(at > 21, kept, `${ms} ms of CPU: ${at}`);
	}
});

test("issue #1634: a command that checks a remote every one or two minutes is still waited on", () => {
	// Two minutes of sleep and ten seconds to ask, too; and whether it asks first or sleeps first.
	for (const every of [0.05, 1, 2, 2 + 1 / 30, 2 + 1 / 6]) {
		for (const first of [0.05, every]) {
			for (const limit of [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 20, 30, 60]) {
				const h = harness({ idleMs: limit * MIN });
				const minutes = Array.from({ length: Math.ceil(300 / every) }, (_, i) => first + i * every);
				assert.equal(untilStop(h, 290 * MIN, bursts(minutes, 6000)), null, `every ${every} min from ${first}, a limit of ${limit}`);
			}
		}
	}
	// Once it ends the job has the whole limit again.
	const h = harness({ idleMs: 20 * MIN });
	assert.equal(Math.round(untilStop(h, 120 * MIN, bursts(Array.from({ length: 40 }, (_, i) => i + 1)))), 60);
});

test("issue #1634: a build that starts just before the limit goes on, at a tenth of a core too", () => {
	for (const share of [0.06, 0.1, 1]) {
		const h = harness({ idleMs: 20 * MIN });
		assert.equal(untilStop(h, 90 * MIN, (x) => {
			if (x.t >= 1_000_000 + 19.5 * MIN) x.cpu += ACTIVITY_SAMPLE_MS * 1000 * share;
		}), null, `${share} of a core`);
	}
	assert.equal(ACTIVITY_GRACE_MS, 90_000);
});

test("issue #1634: what happened before the last step or output counts for nothing after it", () => {
	for (const type of ["tool_execution_end", "tool_execution_update"]) {
		const h = harness({ idleMs: 20 * MIN });
		h.run(10 * MIN, (x) => {
			x.cpu += ACTIVITY_SAMPLE_MS * 1000;
			x.net += 1_000_000;
		});
		h.watch.observe({ type });
		// One burst and one peak at 5 minutes: with the build before the event counted in, they would restart the limit.
		h.run(5 * MIN);
		h.cpu += 2_000_000;
		h.net += 16_000;
		assert.equal(untilStop(h, 60 * MIN, () => {}), 30, type);
	}
});

test("issue #1634: a frozen container's time moves the window along", () => {
	const h = harness({ idleMs: 20 * MIN });
	const every = (x) => {
		x.net += 6000;
	};
	h.run(6 * MIN, every);
	h.tick(120 * MIN);
	h.net += 6000;
	h.tick();
	// The six busy minutes before the freeze still count, so this seventh one restarted the limit.
	const from = stoppedAt(h);
	assert.equal(untilStop(h, 60 * MIN, () => {}) - from, 20);
});

test("issue #1634: `by` says what keeps a job without a step going", () => {
	const last = (h) => h.counters.at(-1).by;
	const h = harness({ idleMs: 20 * MIN });
	assert.equal(last(h), undefined, "a step needs no reason");
	h.run(3 * MIN, (x) => {
		x.net += 6000;
	});
	assert.deepEqual(last(h), ["network"], "seen, not yet enough");
	h.run(10 * MIN, (x) => {
		x.cpu += ACTIVITY_SAMPLE_MS * 1000;
	});
	assert.deepEqual(last(h), ["cpu"], "enough CPU, and too little traffic");
	h.run(10 * MIN, (x) => {
		x.cpu += ACTIVITY_SAMPLE_MS * 1000;
		x.net += 6000;
	});
	assert.deepEqual(last(h), ["cpu", "network"]);
	h.watch.observe({ type: "tool_execution_update" });
	h.tick();
	assert.deepEqual(last(h), ["output", "cpu", "network"]);
	h.watch.observe({ type: "turn_start" });
	h.tick();
	assert.equal(last(h), undefined);
	assert.ok(h.counters.every((c) => JSON.stringify({ v: 1, ...c }).length <= 256), "an older worker reads at most 256 bytes");
});

test("issue #1634: after a pause it is earned anew: a small peak or burst after real work buys no second limit", () => {
	// Real work that ends leaves the whole limit of silence, a check every two minutes too.
	for (const limit of [3, 5, 15, 20, 60]) {
		const h = harness({ idleMs: limit * MIN });
		assert.equal(Math.round(untilStop(h, 180 * MIN, bursts(Array.from({ length: 20 }, (_, i) => (i + 1) * 2)))), 40 + limit, `a limit of ${limit}`);
	}
	// Work in bursts with longer gaps goes on where it is enough: ten seconds of CPU every five minutes.
	const gaps = harness({ idleMs: 20 * MIN });
	assert.equal(untilStop(gaps, 12 * 60 * MIN, (x) => {
		if ((x.t - 1_000_000) % (5 * MIN) === 0) x.cpu += 10_000_000;
	}), null);
	const cpu = harness({ idleMs: 20 * MIN });
	const build = (x) => {
		const minute = (x.t - 1_000_000) / MIN;
		if (minute < 10) x.cpu += ACTIVITY_SAMPLE_MS * 1000;
		else if (minute === 25) x.cpu += 1_000_000;
	};
	const ended = untilStop(cpu, 90 * MIN, build);
	assert.ok(ended >= 29.5 && ended <= 30, `a build until minute 10 and a peak at 25: stopped at ${ended}`);
	const net = harness({ idleMs: 20 * MIN });
	const at = untilStop(net, 90 * MIN, bursts([...Array.from({ length: 9 }, (_, i) => i + 0.1), 20]));
	assert.ok(at >= 28 && at <= 28.5, `nine minutes of traffic and a burst at 20: stopped at ${at}`);
});

test("issue #1634: a peak in every minute does not put the stop off for ever", () => {
	for (const [limit, stop] of [[5, 10.5], [20, 29.5]]) {
		const h = harness({ idleMs: limit * MIN });
		// 0.8 s in a minute: over a sample's floor, and 1.3% of a core.
		assert.equal(untilStop(h, 12 * 60 * MIN, (x) => {
			if (x.t % MIN < ACTIVITY_SAMPLE_MS) x.cpu += 800_000;
		}), stop, `a limit of ${limit}`);
	}
	// The slowest work that counts, begun in the limit's last minute, has the time to show enough.
	for (const limit of [3, 5, 15, 20, 60]) {
		const h = harness({ idleMs: limit * MIN });
		assert.equal(untilStop(h, limit * 5 * MIN, (x) => {
			if (x.t >= 1_000_000 + (limit - 0.5) * MIN) x.cpu += ACTIVITY_SAMPLE_MS * 1000 * 0.05;
		}), null, `a limit of ${limit}`);
	}
});

test("issue #1634: without an idle limit any background activity is what keeps it going", () => {
	const h = harness({ idleMs: null, stallMs: 240 * MIN });
	h.net += 6000;
	h.tick();
	assert.deepEqual(h.counters.at(-1).by, ["network"]);
	h.run(60 * MIN);
	h.cpu += 2_000_000;
	h.tick();
	assert.deepEqual(h.counters.at(-1).by, ["cpu", "network"], "with no limit there is no window it could fall out of");
	assert.deepEqual(h.stops, []);
});

test("issue #1634: peaks older than one limit are not added up, however long something else keeps the job going", () => {
	const h = harness({ idleMs: 20 * MIN });
	h.run(5 * 60 * MIN, (x) => {
		if (x.t % MIN < ACTIVITY_SAMPLE_MS) x.net += 6000;
		if (x.t % (10 * MIN) < ACTIVITY_SAMPLE_MS) x.cpu += 2_000_000;
	});
	assert.deepEqual(h.stops, []);
	assert.ok(h.counters.slice(20).every((c) => !c.by.includes("cpu")), "30 peaks of 2 s are a minute of CPU, and never more than 6 s in one limit");
});

test("issue #1634: a retry's wait is not idleness for a job with a few signs of life either", () => {
	const h = harness({ idleMs: 20 * MIN });
	h.watch.observe({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 40 * MIN });
	assert.equal(untilStop(h, 120 * MIN, bursts([39])), 60);
});

test("issue #1634: a freeze does not make `by` forget what restarted the limit before it", () => {
	const h = harness({ idleMs: 20 * MIN });
	h.run(10 * MIN, (x) => {
		x.net += 6000;
	});
	h.tick(120 * MIN);
	h.cpu += 2_000_000;
	h.tick();
	assert.deepEqual(h.counters.at(-1).by, ["network"]);
});

test("issue #1850: what the job waited on is read before the stop, kept, and on the stop's log line", () => {
	const seen = [], value = { tools: ["bash"], openS: 900, programs: [["cat", "pipe"]] };
	const h = harness({ hung: (self) => ({ observe: (event) => seen.push(event.type), read: () => (assert.deepEqual(self.stops, [], "read before anything is stopped"), value) }) });
	h.watch.observe({ type: "tool_execution_start", toolCallId: "a", toolName: "bash" });
	assert.equal(h.watch.state.hung, null);
	h.run(16 * MIN);
	assert.deepEqual(h.stops, ["idle"]);
	assert.deepEqual(seen, ["tool_execution_start"]);
	assert.equal(h.watch.state.hung, value);
	assert.equal(h.logs.find((line) => line.event === "activity_stop").hung, value);
	const broken = harness({ hung: () => ({ observe() {}, read: () => { throw new Error("no"); } }) });
	broken.run(16 * MIN);
	assert.deepEqual([broken.stops, broken.watch.state.hung, "hung" in broken.logs.find((line) => line.event === "activity_stop")], [["idle"], null, false], "a reading that fails stops the job all the same");
});

test("issue #1850: the idle limit ends an open call first and the job goes on; the second time it ends the job", () => {
	const value = { tools: ["bash"], openS: 900, programs: [["cat", "pipe"]] }, ended = [];
	const h = harness({ hung: () => ({ observe() {}, read: () => value }), endCalls: (reading) => ended.push(reading) });
	h.run(15 * MIN);
	assert.deepEqual([h.stops, ended, h.watch.state.ended, h.watch.state.hung], [[], [value], value, null]);
	assert.deepEqual(h.logs.filter((line) => line.event !== "activity_watch"), [{ event: "activity_call_ended", calls: 1, hung: value }]);
	const written = h.counters.length;
	h.tick();
	assert.ok(h.counters.length > written, "the worker's backstop sees it at once, as a step");
	h.run(14 * MIN);
	assert.deepEqual(h.stops, [], "a whole limit of its own");
	h.run(2 * MIN);
	assert.deepEqual([h.stops, ended.length, h.watch.state.hung], [["idle"], 1, value]);
});

test("issue #1850: with no call to end, at the stall limit, or where ending fails, the limit ends the job as before", () => {
	const none = harness({ hung: () => ({ observe() {}, read: () => ({ tools: [], openS: 0, programs: [] }) }), endCalls: () => 0 });
	none.run(15 * MIN);
	const broken = harness({ hung: () => ({ observe() {}, read: () => ({ tools: ["bash"], openS: 1, programs: [] }) }), endCalls: () => { throw new Error("no"); } });
	broken.run(15 * MIN);
	for (const h of [none, broken]) assert.deepEqual([h.stops, h.watch.state.ended], [["idle"], null]);
	let asked = 0;
	const stalled = harness({ idleMs: null, stallMs: 15 * MIN, hung: () => ({ observe() {}, read: () => ({ tools: ["bash"], openS: 1, programs: [] }) }), endCalls: () => { asked += 1; return 1; } });
	stalled.run(15 * MIN);
	assert.deepEqual([stalled.stops, asked], [["stalled"], 0]);
});

test("issue #1850: a wait for a person ends no call", () => {
	let asked = 0;
	const h = harness({ hung: () => ({ observe() {}, read: () => ({ tools: ["await_human_input"], openS: 1, programs: [] }) }), endCalls: () => { asked += 1; return 1; } });
	h.watch.hold();
	h.run(60 * MIN);
	h.watch.release();
	h.run(14 * MIN);
	assert.deepEqual([h.stops, asked], [[], 0]);
});
