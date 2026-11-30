import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { GRANTS_TARGET } from "../src/egress-proxy-state.mjs";
import { REATTACH_FAILURES, grantText, reattachProxy } from "../src/endpoint-grants.mjs";

// Issue #1147 (REQ-EGRESS-ALLOWLIST, DES-PRIVATE-ENDPOINT-GRANTS): a running job's egress is checked every 30 seconds, as
// a resident's is since #1136, through ONE reattach both share: the proxy put back on the job's network when a recreate
// left it off, its grant written again where it now sits, and on a grant that does not hold the proxy taken off again, so
// the job never reaches more than it was given. Every runtime call goes through a fake spawn; the grant's read back runs
// the SHIPPED helper against a real folder.

let mod;
let importError;
try {
	mod = await import("../src/run-container.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`run-container tests are REQUIRED here but pi-ai could not import.\n${importError}`);
const skip = mod ? false : `pi-ai not installed (node ${process.version} < 22.19.0); CI runs these`;

const PROXY = "pi-dispatch-egress-proxy";
const NETWORK = "pi-job-j1-net";
const HELPER = new URL("../../deploy/egress-endpoint-grant", import.meta.url);
const T0 = Date.UTC(2026, 10, 30, 12);

/**
 * A fake runtime: `inspect` answers the proxy's networks (`state.attached` at `state.address`, or an exit `inspectCode`),
 * `network connect` attaches it (or exits `connectCode`), the helper's read back runs the shipped script against `dir`
 * (`helper: false` answers ERR to every line), and `hold` keeps the next inspect unanswered until `release()`. `steps`
 * records every argv.
 */
function runtime({ dir, attached = true, address = "192.168.148.2", connectCode = 0, inspectCode = 0, helper = true, disconnectCode = 0 }) {
	const steps = [];
	const state = { attached, address, connectCode, inspectCode, helper, held: null, disconnectCode };
	const spawnFn = (bin, args) => {
		steps.push([bin, ...args]);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stdout.setEncoding = () => {};
		child.stderr = new EventEmitter();
		child.kill = () => {};
		const answer = (code, stdout = "") =>
			queueMicrotask(() => {
				if (stdout) child.stdout.emit("data", stdout);
				child.emit("close", code);
			});
		child.stdin = {
			on: () => {},
			write: () => {},
			end: (input = "") => {
				if (!(args[0] === "exec" && args.includes("--user"))) return;
				if (!state.helper) return answer(0, String(input).split("\n").filter(Boolean).map(() => "ERR").join("\n") + "\n");
				const script = readFileSync(HELPER, "utf8").replace(`grants=${GRANTS_TARGET}`, `grants=${dir}`);
				const res = spawnSync("bash", ["-c", script], { input, encoding: "utf8" });
				answer(res.status ?? 1, res.stdout);
			},
		};
		if (args[0] === "exec") return child;
		if (args[0] === "inspect") {
			const reply = () => answer(state.inspectCode, state.inspectCode === 0 ? JSON.stringify(state.attached ? { [NETWORK]: { IPAddress: state.address, IPPrefixLen: 24 } } : { bridge: { IPAddress: "172.17.0.2", IPPrefixLen: 16 } }) : "");
			if (state.hold) {
				state.hold = false;
				state.held = reply;
			} else reply();
		} else if (args[0] === "network" && args[1] === "connect") {
			if (state.connectCode === 0) state.attached = true;
			answer(state.connectCode);
		} else if (args[0] === "network" && args[1] === "disconnect") {
			if (state.disconnectCode === 0) state.attached = false;
			answer(state.disconnectCode);
		} else if (args[0] === "info") {
			// Docker Engine, which the detach gate lets through with no keeper read.
			answer(0, JSON.stringify({ ServerVersion: "27.4.0", OperatingSystem: "Ubuntu", SecurityOptions: [] }));
		} else answer(0);
		return child;
	};
	return { spawnFn, steps, state, release: () => state.held?.() };
}

/** Interval timers fired by hand. A cleared one keeps its callback, so a tick a timer already queued can still be fired. */
function handTimers() {
	const t = { set: 0, cleared: 0, fns: [] };
	t.setInterval = (fn, ms) => (t.set++, t.ms = ms, t.fns.push(fn), { unref() {} });
	t.clearInterval = () => {
		t.cleared++;
	};
	t.tick = () => Promise.all(t.fns.map((fn) => fn()));
	return t;
}

function watch({ rt, dir, ids = ["bench-device"], grantsDir = dir, clock = { t: T0 }, detach }) {
	const logs = [];
	const timers = handTimers();
	const w = mod.watchJobEgress({ spawnFn: rt.spawnFn, bin: "docker", proxy: PROXY, network: NETWORK, grantsDir, ids, log: (event, fields) => logs.push([event, fields]), timers, now: () => clock.t, ...(detach ? { detach } : {}) });
	return { w, logs, timers, clock };
}
const verbs = (steps) => steps.map((s) => s.slice(1, 3).join(" "));

test("the shared reattach answers only its own failure words, which the record's closed list is", () => {
	assert.deepEqual([...REATTACH_FAILURES].sort(), ["connect", "grant-folder-unreadable", "grant-unreadable", "grant-unwritable", "proxy-address-unread", "proxy-unread", "stale-grant-unremovable"]);
	assert.equal(typeof reattachProxy, "function");
});

test("every 30 seconds: a proxy still on the job's network at its granted address asks nothing more", { skip }, async () => {
	const dir = tempDir("job-egress-");
	writeFileSync(join(dir, "192.168.148.2"), grantText(NETWORK, ["bench-device"]));
	const rt = runtime({ dir });
	const { w, logs, timers } = watch({ rt, dir });
	assert.equal(timers.ms, 30_000);
	await timers.tick();
	assert.deepEqual(verbs(rt.steps), ["inspect --format={{json .NetworkSettings.Networks}}"]);
	assert.deepEqual(logs, []);
	assert.equal(await w.stop(), null, "nothing happened, so the record carries nothing");
});

test("a proxy recreated off the job's network is connected again and its grant written and read back, and the record counts it", { skip }, async () => {
	const dir = tempDir("job-egress-");
	writeFileSync(join(dir, "192.168.148.2"), grantText(NETWORK, ["bench-device"]));
	const rt = runtime({ dir, attached: false });
	const { w, logs, timers } = watch({ rt, dir });
	await timers.tick();
	assert.deepEqual(verbs(rt.steps), ["inspect --format={{json .NetworkSettings.Networks}}", "network connect", "inspect --format={{json .NetworkSettings.Networks}}", "exec -i"]);
	assert.deepEqual(rt.steps[1], ["docker", "network", "connect", NETWORK, PROXY]);
	assert.equal(readFileSync(join(dir, "192.168.148.2"), "utf8"), grantText(NETWORK, ["bench-device"]));
	assert.deepEqual(logs, [["job_egress_reattached", { network: NETWORK, addresses: 1 }]]);
	await timers.tick();
	assert.deepEqual(await w.stop(), { reattached: 1 });
});

test("a proxy back at another address: the grant at the address it left is removed, and the new one written there and read back", { skip }, async () => {
	const dir = tempDir("job-egress-");
	writeFileSync(join(dir, "192.168.148.2"), grantText(NETWORK, ["bench-device"]));
	const rt = runtime({ dir, address: "192.168.148.3" });
	const { w, timers } = watch({ rt, dir });
	await timers.tick();
	assert.deepEqual(readdirSync(dir), ["192.168.148.3"]);
	assert.equal(readFileSync(join(dir, "192.168.148.3"), "utf8"), grantText(NETWORK, ["bench-device"]));
	assert.ok(rt.steps.some((s) => s[1] === "exec" && s.includes("--user")), "read back through the helper");
	assert.ok(!rt.steps.some((s) => s[2] === "connect"), "still attached: nothing is connected again");
	assert.deepEqual(await w.stop(), { reattached: 1 });
});

test("a connect that fails is logged and recorded with its instant, retried at the next check, and cleared once the proxy is back", { skip }, async () => {
	const dir = tempDir("job-egress-");
	const rt = runtime({ dir, attached: false, connectCode: 1 });
	const clock = { t: T0 };
	const { w, logs, timers } = watch({ rt, dir, clock });
	await timers.tick();
	clock.t = T0 + 30_000;
	await timers.tick();
	assert.deepEqual(logs, [["job_egress_lost", { network: NETWORK, why: "connect" }], ["job_egress_lost", { network: NETWORK, why: "connect" }]]);
	assert.equal(rt.steps.filter((s) => s[2] === "connect").length, 2, "retried");
	assert.deepEqual(await w.stop(), { reattached: 0, lost: { at: T0, why: "connect" } }, "the first instant the proxy was found gone");
	const again = runtime({ dir, attached: false, connectCode: 1 });
	const later = watch({ rt: again, dir, clock: { t: T0 } });
	await later.timers.tick();
	again.state.connectCode = 0;
	await later.timers.tick();
	assert.deepEqual(await later.w.stop(), { reattached: 1 }, "put back: the loss is over");
});

test("a grant that does not read back after the reconnect takes the proxy off the network again: the job never gets more than its grant", { skip }, async () => {
	const dir = tempDir("job-egress-");
	const rt = runtime({ dir, attached: false, helper: false });
	const { w, logs, timers } = watch({ rt, dir });
	await timers.tick();
	assert.deepEqual(rt.steps.at(-1), ["docker", "network", "disconnect", "-f", NETWORK, PROXY]);
	assert.equal(rt.steps.at(-2)[1], "info", "through the detach gate, which reads the runtime first");
	assert.equal(rt.state.attached, false);
	assert.deepEqual(readdirSync(dir), [], "the grant it wrote removed");
	assert.deepEqual(logs, [["job_egress_lost", { network: NETWORK, why: "grant-unreadable" }]]);
	assert.deepEqual(await w.stop(), { reattached: 0, lost: { at: T0, why: "grant-unreadable" } });
});

test("a job granted nothing: put back with no grant written, and a stale grant at its new address cleared; no grant folder: put back alone", { skip }, async () => {
	const dir = tempDir("job-egress-");
	writeFileSync(join(dir, "192.168.148.3"), grantText("pi-job-gone-net", ["lab"]));
	const rt = runtime({ dir, attached: false, address: "192.168.148.3" });
	const { w, timers } = watch({ rt, dir, ids: [] });
	await timers.tick();
	assert.deepEqual(readdirSync(dir), [], "another network's grant at the address it took is gone");
	assert.ok(!rt.steps.some((s) => s[1] === "exec"), "nothing to read back");
	assert.deepEqual(await w.stop(), { reattached: 1 });
	const bare = runtime({ dir: null, attached: false });
	const none = watch({ rt: bare, dir: null, grantsDir: null, ids: [] });
	await none.timers.tick();
	assert.deepEqual(verbs(bare.steps), ["inspect --format={{json .NetworkSettings.Networks}}", "network connect"]);
	await none.timers.tick();
	assert.deepEqual(await none.w.stop(), { reattached: 1 });
});

test("a job that ends mid-check: stop waits for the check in flight, and no check runs after it", { skip }, async () => {
	const dir = tempDir("job-egress-");
	writeFileSync(join(dir, "192.168.148.2"), grantText(NETWORK, ["bench-device"]));
	const rt = runtime({ dir, attached: false });
	rt.state.hold = true;
	const { w, timers } = watch({ rt, dir });
	const ticking = timers.tick();
	await new Promise((resolve) => setImmediate(resolve));
	const fired = timers.fns.length;
	let stopped = false;
	const stopping = w.stop().then((facts) => ((stopped = true), facts));
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(stopped, false, "the check's inspect has not answered: the stop waits");
	rt.release();
	assert.deepEqual(await stopping, { reattached: 1 }, "the check finished before the stop answered");
	await ticking;
	assert.equal(timers.cleared, 1);
	const after = rt.steps.length;
	assert.equal(fired, 1, "the cleared timer keeps its callback, so the tick below is fired for real");
	rt.state.attached = false;
	await timers.tick();
	assert.equal(rt.steps.length, after, "nothing runs once stopped");
});

const HOST = { ANTHROPIC_API_KEY: "sk-test-1147" };
const JOB = { kind: "local", provider: "anthropic", model: "m", maxTurns: 5 };
const BENCH = { id: "bench-device", host: "10.0.5.20", port: 22, slots: 1 };
const CID = "e".repeat(64);

/** A docker for a whole armed run whose container keeps running until `finish()`, and whose inspect can be held. */
function docker({ dir }) {
	const steps = [];
	const state = { attached: false, hold: false, held: null, finish: null };
	const files = {};
	const fs = {
		readFileSync: (p) => {
			if (files[p] === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
			return files[p];
		},
		rmSync: (p) => {
			delete files[p];
		},
	};
	const spawnFn = (cmd, args) => {
		steps.push(`${args[0]} ${args[1] ?? ""}`.trim());
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stdout.setEncoding = () => {};
		child.stderr = new EventEmitter();
		child.kill = () => {};
		const answer = (code, stdout = "") =>
			queueMicrotask(() => {
				if (stdout) child.stdout.emit("data", stdout);
				child.emit("close", code);
			});
		child.stdin = {
			write: () => {},
			on: () => {},
			end: (input = "") => {
				if (args[0] === "exec") answer(0, String(input).split("\n").filter(Boolean).map(() => "OK").join("\n") + "\n");
			},
		};
		if (args[0] === "exec") return child;
		if (args[0] === "run") {
			const cidFile = args.find((a) => a.startsWith("--cidfile="))?.slice("--cidfile=".length);
			if (cidFile) files[cidFile] = CID;
			state.finish = () => child.emit("close", 0);
			return child;
		}
		if (args[0] === "inspect") {
			const reply = () => answer(0, JSON.stringify(state.attached ? { [NETWORK]: { IPAddress: "192.168.148.2", IPPrefixLen: 24 } } : { bridge: { IPAddress: "172.17.0.2", IPPrefixLen: 16 } }));
			if (state.hold) {
				state.hold = false;
				state.held = reply;
			} else reply();
			return child;
		}
		if (args[0] === "network" && args[1] === "connect") state.attached = true;
		if (args[0] === "network" && args[1] === "disconnect") state.attached = false;
		if (args[0] === "ps") answer(0, `${CID} exited\n`);
		else if (args[0] === "info") answer(0, JSON.stringify({ ServerVersion: "27.4.0", OperatingSystem: "Ubuntu", SecurityOptions: [] }));
		else answer(0);
		return child;
	};
	return { spawnFn, steps, state, fs, release: () => state.held?.() };
}

const instantCheck = () => {
	let t = 0;
	return { now: () => t, delay: async (ms) => (t += ms) };
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("runContainer: the check starts with the run, puts back a proxy recreated mid-run, and the answer carries it for the record", { skip }, async () => {
	const dir = tempDir("job-egress-run-");
	const rec = docker({ dir });
	const timers = handTimers();
	const logs = [];
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: rec.spawnFn, fs: rec.fs, egress: true, grantsDir: dir, detachedCheck: instantCheck(), egressCheck: { timers, now: () => T0 }, log: (e, f) => logs.push([e, f]) });
	const running = run({ job: JOB, prepared: { workspace: "/host/folder", jobDir: "/host/jobs/j1" }, name: "pi-job-j1", signal: new AbortController().signal, privateEndpoints: [BENCH] });
	while (rec.state.finish === null) await settle();
	assert.equal(timers.set, 1, "armed once the container runs");
	rec.state.attached = false;
	await timers.tick();
	assert.equal(readFileSync(join(dir, "192.168.148.2"), "utf8"), grantText(NETWORK, ["bench-device"]));
	rec.state.finish();
	const result = await running;
	assert.deepEqual(result.egressProxy, { reattached: 1 });
	assert.deepEqual(logs.find(([e]) => e === "job_egress_reattached")?.[1], { network: NETWORK, addresses: 1 });
	assert.equal(timers.cleared, 1);
	assert.deepEqual(readdirSync(dir), [], "the grant the check wrote goes with the job's");
	assert.equal(rec.steps.at(-1), "network rm");
});

test("runContainer: a run that ends while a check is in flight waits for it before the grant and the network go, and a run untouched carries nothing", { skip }, async () => {
	const dir = tempDir("job-egress-run-");
	const rec = docker({ dir });
	const timers = handTimers();
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: rec.spawnFn, fs: rec.fs, egress: true, grantsDir: dir, detachedCheck: instantCheck(), egressCheck: { timers, now: () => T0 } });
	const running = run({ job: JOB, prepared: { workspace: "/host/folder", jobDir: "/host/jobs/j1" }, name: "pi-job-j1", signal: new AbortController().signal, privateEndpoints: [BENCH] });
	while (rec.state.finish === null) await settle();
	rec.state.attached = false;
	rec.state.hold = true;
	const ticking = timers.tick();
	await settle();
	rec.state.finish();
	for (let i = 0; i < 20; i++) await settle();
	assert.ok(!rec.steps.includes("network rm"), "the teardown waits for the check");
	const before = rec.steps.length;
	rec.release();
	const result = await running;
	await ticking;
	const after = rec.steps.slice(before);
	assert.ok(after.indexOf("network connect") < after.indexOf("network disconnect") && after.indexOf("network disconnect") < after.indexOf("network rm"), after.join(", "));
	assert.deepEqual(result.egressProxy, { reattached: 1 });
	assert.deepEqual(readdirSync(dir), []);
	const untouched = docker({ dir });
	const quiet = handTimers();
	const plain = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: untouched.spawnFn, fs: untouched.fs, egress: true, grantsDir: dir, detachedCheck: instantCheck(), egressCheck: { timers: quiet, now: () => T0 } });
	const ran = plain({ job: JOB, prepared: { workspace: "/host/folder", jobDir: "/host/jobs/j1" }, name: "pi-job-j1", signal: new AbortController().signal });
	while (untouched.state.finish === null) await settle();
	await quiet.tick();
	untouched.state.finish();
	assert.equal(Object.hasOwn(await ran, "egressProxy"), false);
	const off = docker({ dir });
	const none = handTimers();
	const unarmed = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: off.spawnFn, fs: off.fs, egress: false, detachedCheck: instantCheck(), egressCheck: { timers: none, now: () => T0 } });
	const free = unarmed({ job: JOB, prepared: { workspace: "/host/folder", jobDir: "/host/jobs/j1" }, name: "pi-job-j1", signal: new AbortController().signal });
	while (off.state.finish === null) await settle();
	off.state.finish();
	await free;
	assert.equal(none.set, 0, "no network of its own, no check");
});

test("an inspect that does not answer says only that the proxy could not be read, never that it left, and a later good check clears it", { skip }, async () => {
	const dir = tempDir("job-egress-");
	writeFileSync(join(dir, "192.168.148.2"), grantText(NETWORK, ["bench-device"]));
	const rt = runtime({ dir, inspectCode: 1 });
	const clock = { t: T0 };
	const { w, logs, timers } = watch({ rt, dir, clock });
	await timers.tick();
	clock.t = T0 + 30_000;
	await timers.tick();
	assert.equal(rt.state.attached, true, "the proxy never left");
	assert.deepEqual(logs, [["job_egress_unread", { network: NETWORK }], ["job_egress_unread", { network: NETWORK }]]);
	assert.deepEqual(await w.stop(), { reattached: 0, unread: { at: T0 } }, "the first instant it could not be read, and no lost");
	const later = runtime({ dir, inspectCode: 1 });
	const again = watch({ rt: later, dir });
	await again.timers.tick();
	later.state.inspectCode = 0;
	await again.timers.tick();
	assert.equal(await again.w.stop(), null, "read again and holding: nothing to record");
});

test("a lost proxy found holding by a later check is no longer recorded as lost", { skip }, async () => {
	const dir = tempDir("job-egress-");
	writeFileSync(join(dir, "192.168.148.2"), grantText(NETWORK, ["bench-device"]));
	const rt = runtime({ dir, attached: false, connectCode: 1 });
	const { w, timers } = watch({ rt, dir });
	await timers.tick();
	rt.state.attached = true;
	await timers.tick();
	assert.equal(await w.stop(), null, "put back by someone else, its grant holding");
});

test("a grant that does not hold while the detach gate refuses: the grant is gone, the proxy stays, and the record and the log say so", { skip }, async () => {
	const dir = tempDir("job-egress-");
	const rt = runtime({ dir, attached: false, helper: false });
	const asked = [];
	const { w, logs, timers } = watch({ rt, dir, detach: async () => (asked.push("detach"), { blocked: "keeper-not-holding", detached: [] }) });
	await timers.tick();
	assert.deepEqual(asked, ["detach"]);
	assert.equal(rt.state.attached, true, "not taken off");
	assert.deepEqual(readdirSync(dir), [], "but its grant is gone, so it reaches the allowlist and no private endpoint");
	assert.deepEqual(logs, [["job_egress_lost", { network: NETWORK, why: "grant-unreadable" }], ["job_egress_detach_blocked", { network: NETWORK, reason: "keeper-not-holding" }]]);
	assert.deepEqual(await w.stop(), { reattached: 0, lost: { at: T0, why: "grant-unreadable", detach: "blocked" } });
	const failing = runtime({ dir, attached: false, helper: false, disconnectCode: 1 });
	const failed = watch({ rt: failing, dir });
	await failed.timers.tick();
	assert.deepEqual(failed.logs.at(-1), ["job_egress_detach_blocked", { network: NETWORK, reason: "disconnect-failed" }]);
	assert.deepEqual(await failed.w.stop(), { reattached: 0, lost: { at: T0, why: "grant-unreadable", detach: "failed" } });
});

test("grantsHoldAt: the job's own grant holds, and for a job granted nothing only a MISSING file is no grant", async () => {
	const { grantsHoldAt } = await import("../src/endpoint-grants.mjs");
	const at = [{ address: "192.168.148.2", prefix: 24 }];
	const fsWith = (fail) => ({ readFileSync: () => { throw Object.assign(new Error(fail), { code: fail }); } });
	assert.equal(grantsHoldAt({ dir: "/g", addresses: at, want: null, fs: fsWith("ENOENT") }), true);
	assert.equal(grantsHoldAt({ dir: "/g", addresses: at, want: null, fs: fsWith("EACCES") }), false, "a file it cannot read may be a grant");
	assert.equal(grantsHoldAt({ dir: "/g", addresses: at, want: null, fs: { readFileSync: () => "network x\n" } }), false);
	assert.equal(grantsHoldAt({ dir: "/g", addresses: at, want: "network n\nid\n", fs: { readFileSync: () => "network n\nid\n" } }), true);
	assert.equal(grantsHoldAt({ dir: "/g", addresses: at, want: "network n\nid\n", fs: fsWith("ENOENT") }), false);
});

test("runContainer: a run that rejects (its CLI child errors) still stops the check before its network goes", { skip }, async () => {
	const dir = tempDir("job-egress-run-");
	const steps = [];
	const spawnFn = (bin, args) => {
		steps.push(`${args[0]} ${args[1] ?? ""}`.trim());
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stdout.setEncoding = () => {};
		child.stderr = new EventEmitter();
		child.kill = () => {};
		child.stdin = { on: () => {}, write: () => {}, end: () => {} };
		if (args[0] === "run") {
			queueMicrotask(() => child.emit("error", Object.assign(new Error("spawn EAGAIN"), { code: "EAGAIN" })));
			return child;
		}
		queueMicrotask(() => {
			if (args[0] === "inspect") child.stdout.emit("data", JSON.stringify({}));
			if (args[0] === "info") child.stdout.emit("data", JSON.stringify({ ServerVersion: "27.4.0", OperatingSystem: "Ubuntu", SecurityOptions: [] }));
			child.emit("close", 0);
		});
		return child;
	};
	const timers = handTimers();
	const fs = { readFileSync: () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); }, rmSync: () => {} };
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn, fs, egress: true, grantsDir: dir, detachedCheck: instantCheck(), egressCheck: { timers, now: () => T0 } });
	await assert.rejects(run({ job: JOB, prepared: { workspace: "/host/folder", jobDir: "/host/jobs/j1" }, name: "pi-job-j1", signal: new AbortController().signal }));
	assert.deepEqual([timers.set, timers.cleared], [1, 1], "armed at the spawn, stopped on the throwing path too");
	const before = steps.length;
	await timers.tick();
	assert.equal(steps.length, before, "a tick after the throw acts on nothing");
});
