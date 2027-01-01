import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { publishRedactor } from "../src/doctor-results.mjs";
import { releaseBefore, writeUpgradeRecord } from "../src/host-upgrade.mjs";
import { makeImagePull, makeMetricsTimer, makeServiceLog, makeVenueCheck, metricsTimerFiles, metricsTimerNode, metricsTimerNow, officialImageOf } from "../src/machine-ops.mjs";
import { validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (INT-HOST-REQUESTS): a release's image, the worker's log, a venue's check and the metrics timer.

const at = 1_800_000_000_000;
const ok = (op, phase, got) => assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got }), true, JSON.stringify(got));

/** A spawner whose child ends when the test says so. */
function child() {
	const runs = [];
	let running = null;
	return { runs, isRunning: () => running !== null, runOnce: async (r) => { runs.push(r); running = r; }, end: (end) => { const r = running; running = null; r.onEnd({ code: 0, spawned: true, closed: false, timedOut: false, ...end }); return new Promise((resolve) => setImmediate(resolve)); } };
}
function pullWorld(env = "PI_JOB_IMAGE=ghcr.io/edgehero/pi-job:5.8.0\n", over = {}) {
	const dir = tempDir("machine-ops-");
	writeFileSync(join(dir, ".env"), env, { mode: 0o600 });
	const spawner = child();
	const recorded = [];
	const world = { dir, spawner, recorded, published: ["5.7.0", "5.8.0", "5.8.1", "5.9.0"], held: false, here: new Set() };
	const deps = {
		host: "worker-a", dir, own: "5.8.0", venues: ["docker"], spawner, now: () => at, held: () => world.held,
		published: async (r) => (world.npm === false ? { failed: true } : world.published.includes(r) ? { version: r } : { missing: true }),
		digests: async () => false, present: async (_bin, ref) => world.here.has(ref), recorded: async (ref) => { recorded.push(ref); return { ok: true }; },
		env: { dir, fs, uid: process.geteuid?.(), platform: process.platform, processEnv: {}, bootCheck: () => {} }, ...over,
	};
	return Object.assign(world, { op: makeImagePull(deps), env: () => readFileSync(join(dir, ".env"), "utf8") });
}

test("image-pull: the official image of a published release, recorded, and the setting follows only where it was ours", async () => {
	const w = pullWorld();
	const plan = await w.op.plan({ release: "5.8.1" });
	ok("image-pull", "plan", plan);
	assert.deepEqual(plan.plan.setting, { kind: "official", value: "ghcr.io/edgehero/pi-job:5.8.0" });
	assert.equal(plan.plan.repoint, true);
	assert.equal((await w.op.apply({ release: "5.8.1" }, "0".repeat(64))).reason, "plan-stale");
	const got = await w.op.apply({ release: "5.8.1" }, plan.digest);
	ok("image-pull", "apply", got);
	assert.deepEqual(w.spawner.runs.map((r) => [r.execPath, ...r.argv]), [["docker", "pull", officialImageOf("5.8.1")]]);
	assert.match(w.env(), /:5\.8\.0/, "nothing is pointed at an image that is not here");
	assert.equal((await w.op.plan({ release: "5.9.0" })).reason, "running", "one at a time");
	await w.spawner.end({});
	assert.deepEqual(w.recorded, ["ghcr.io/edgehero/pi-job:5.8.1"], "or no cleaning ever removes it");
	assert.match(w.env(), /^PI_JOB_IMAGE=ghcr\.io\/edgehero\/pi-job:5\.8\.1$/m);
	w.here.add(officialImageOf("5.8.1"));
	const again = await w.op.plan({ release: "5.8.1" });
	ok("image-pull", "plan", again);
	assert.deepEqual([again.state, again.plan.last.state], ["unchanged", "applied"]);
});

test("image-pull: an operator's own image is left and named, and one changed during the pull is not written over", async () => {
	const own = pullWorld("PI_JOB_IMAGE=registry.local/team/pi:3\n");
	const plan = await own.op.plan({ release: "5.8.1" });
	assert.deepEqual([plan.plan.setting.kind, plan.plan.setting.value, plan.plan.repoint], ["custom", "registry.local/team/pi:3", false]);
	await own.op.apply({ release: "5.8.1" }, plan.digest);
	await own.spawner.end({});
	assert.equal(own.env(), "PI_JOB_IMAGE=registry.local/team/pi:3\n");
	const race = pullWorld();
	await race.op.apply({ release: "5.8.1" }, (await race.op.plan({ release: "5.8.1" })).digest);
	writeFileSync(join(race.dir, ".env"), "PI_JOB_IMAGE=registry.local/team/pi:3\n");
	await race.spawner.end({});
	assert.equal(race.env(), "PI_JOB_IMAGE=registry.local/team/pi:3\n");
	assert.deepEqual((await race.op.plan({ release: "5.8.1" })).plan.last.state, "partial");
});

test("image-pull: the short name of a default install is ours only by a repository digest of ours on that very image", async () => {
	const ours = "ghcr.io/edgehero/pi-job@sha256:" + "a".repeat(64);
	for (const [venues, found, kind] of [
		[["docker"], { docker: [ours] }, "official"], [["docker"], { docker: ["pi-job@sha256:" + "b".repeat(64)] }, "default"], [["docker"], { docker: [] }, "default"], [["docker"], { docker: null }, "default"], [["docker"], { docker: false }, "default"],
		[["docker"], { docker: ["ghcr.io/edgehero/pi-job-mine@sha256:" + "a".repeat(64)] }, "default"], [["podman"], { podman: [ours] }, "official"], [["docker", "podman"], { docker: [ours], podman: false }, "official"], [["docker", "podman"], { docker: [ours], podman: [] }, "default"],
	]) {
		const w = pullWorld("PI_CONCURRENCY=2\n", { venues, digests: async (bin, ref) => { assert.equal(ref, "pi-job:latest"); return found[bin]; } });
		const plan = await w.op.plan({ release: "5.8.1" });
		ok("image-pull", "plan", plan);
		assert.deepEqual([plan.plan.setting, plan.plan.repoint], [{ kind, value: "pi-job:latest" }, kind === "official"], JSON.stringify(found));
		await w.op.apply({ release: "5.8.1" }, plan.digest);
		for (const _ of venues) await w.spawner.end({});
		assert.equal(/^PI_JOB_IMAGE=ghcr\.io\/edgehero\/pi-job:5\.8\.1$/m.test(w.env()), kind === "official", w.env());
	}
});

test("image-pull: refused on a held disk, for an older release this machine never had, and for one nobody published", async () => {
	const w = pullWorld();
	assert.equal((await w.op.plan({ release: "5.7.0" })).reason, "not-newer");
	assert.equal((await w.op.plan({ release: "9.9.9" })).reason, "not-published");
	assert.equal((await pullWorld(undefined, { back: () => "5.7.0" }).op.plan({ release: "5.7.0" })).state, "planned", "the one an upgrade would put back");
	const plan = await w.op.plan({ release: "5.8.1" });
	w.npm = false;
	assert.equal((await w.op.plan({ release: "5.8.1" })).reason, "npm-unavailable");
	w.npm = true;
	w.held = true;
	assert.equal((await w.op.plan({ release: "5.8.1" })).reason, "disk-held");
	assert.equal((await w.op.apply({ release: "5.8.1" }, plan.digest)).reason, "disk-held", "and at the apply, where it filled since");
	assert.equal((await pullWorld(undefined, { venues: [] }).op.plan({ release: "5.8.1" })).reason, "venue-unknown");
	assert.equal(w.spawner.runs.length, 0);
});

test("image-pull: a pull that failed or was cut short changes nothing, and the next plan says how it ended", async () => {
	for (const [end, state, reason] of [[{ code: 1 }, "refused", "pull-failed"], [{ code: null, timedOut: true }, "refused", "process-timeout"], [{ code: null, closed: true }, "unknown", "worker-stopping"]]) {
		const w = pullWorld();
		await w.op.apply({ release: "5.8.1" }, (await w.op.plan({ release: "5.8.1" })).digest);
		await w.spawner.end(end);
		const next = await w.op.plan({ release: "5.8.1" });
		ok("image-pull", "plan", next);
		assert.deepEqual([next.plan.last.state, next.plan.last.reason], [state, reason]);
		assert.match(w.env(), /:5\.8\.0/);
		assert.deepEqual(w.recorded, []);
	}
});

test("service-log: the end of the worker's log, a secret and a token taken out, at most a hundred lines", async () => {
	const dir = tempDir("machine-log-");
	mkdirSync(join(dir, "logs"));
	const token = `ghp_${"a".repeat(36)}`;
	writeFileSync(join(dir, "logs", "worker.out.log"), `${Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n")}\nuses hunter2-hunter2 and ${token}\n`);
	writeFileSync(join(dir, "logs", "worker.err.log"), "Error: it fell over\n");
	const op = makeServiceLog({ host: "worker-a", dir, platform: "darwin", fs, secrets: () => ["hunter2-hunter2"], redactor: publishRedactor });
	const plan = await op.plan({ service: "worker" });
	ok("service-log", "plan", plan);
	assert.equal(plan.plan.shown, null, "a plan never carries a line");
	const got = await op.apply({ service: "worker" }, plan.digest);
	ok("service-log", "apply", got);
	const { lines, cut } = got.plan.shown;
	assert.ok(lines.length <= 100 && cut);
	assert.equal(lines.at(-1), "stderr | Error: it fell over");
	assert.ok(lines.includes("line 299"));
	assert.ok(!lines.join("\n").includes("hunter2") && !lines.join("\n").includes(token));
	assert.equal((await op.apply({ service: "worker" }, "0".repeat(64))).reason, "plan-stale");
	const linked = tempDir("machine-log-");
	mkdirSync(join(linked, "logs"));
	symlinkSync("/etc/hosts", join(linked, "logs", "worker.out.log"));
	const away = makeServiceLog({ host: "worker-a", dir: linked, platform: "darwin", fs, redactor: publishRedactor });
	assert.equal((await away.apply({ service: "worker" }, plan.digest)).reason, "logs-unreadable", "a link is not the worker's log");
});

const entry = (MESSAGE, over = {}) => JSON.stringify({ __REALTIME_TIMESTAMP: "1800000000000000", MESSAGE, ...over });
/** The worker's journal as journald answers it, newest first. */
const journalOf = (entries, over = {}) => makeServiceLog({ host: "worker-a", dir: "/x", platform: "linux", run: async (_s, bin, args) => { over.calls?.push([bin, ...args]); return { code: 0, stdout: `${[...entries].reverse().join("\n")}\n` }; }, redactor: publishRedactor, ...over });
const shownOf = async (op) => { const got = await op.apply({ service: "worker" }, (await op.plan({ service: "worker" })).digest); ok("service-log", "apply", got); return got.plan.shown; };

test("service-log: on Linux the user's journal of this one unit", async () => {
	const calls = [];
	assert.deepEqual((await shownOf(journalOf([entry("one"), entry([...Buffer.from("two")])], { calls }))).lines, ["2027-01-15T08:00:00.000Z one", "2027-01-15T08:00:00.000Z two"]);
	assert.deepEqual(calls[0].slice(0, 4), ["journalctl", "--user", "-u", "pi-dispatch-worker.service"]);
	assert.equal((await makeServiceLog({ host: "worker-a", dir: "/x", platform: "win32", redactor: publishRedactor }).plan({ service: "worker" })).reason, "unsupported");
});

test("service-log: a secret across journald's cut of a long line, and one across the page's own, is in neither part", async () => {
	const secret = "Zq9".repeat(22);
	const long = `${"x ".repeat(24_000)}`;
	for (const at of [20, 58]) {
		const { lines } = await shownOf(journalOf([entry("before"), entry(long + secret.slice(0, at), { _LINE_BREAK: "line-max" }), entry(`${secret.slice(at)} after`), entry("end")], { secrets: () => [secret] }));
		assert.equal(lines.length, 3, "one line again");
		assert.ok(!lines.join("").includes("Zq9Zq9"), lines[1].slice(-90));
	}
	const { lines } = await shownOf(journalOf([entry(`${"y ".repeat(940)}${secret}`)], { secrets: () => [secret] }));
	assert.ok(!lines[0].includes("Zq9"), "cut after the rules, not before");
	// More than was asked for: the oldest may be the end of a line whose start was not read.
	const many = await shownOf(journalOf([entry(secret.slice(9)), ...Array.from({ length: 140 }, (_, i) => entry(`line ${i}`))].slice(0, 101), { secrets: () => [secret] }));
	assert.ok(many.cut && !many.lines.join("").includes("Zq9"));
});

test("service-log: a key's body goes whole, on one line, across many, and where its first or last line was not read", async () => {
	const body = Array.from({ length: 6 }, (_, i) => `MIIEow${String(i).repeat(58)}`);
	const pem = ["-----BEGIN RSA PRIVATE KEY-----", ...body, "-----END RSA PRIVATE KEY-----"];
	const cases = [pem.map((l) => entry(l)), [entry(`{"key":"${pem.join("\\n")}"}`)], pem.slice(2).map((l) => entry(l)), pem.slice(0, 4).map((l) => entry(l))];
	for (const [i, lines] of cases.entries()) {
		const got = (await shownOf(journalOf([entry("the start: here"), ...lines, entry("(the end)")]))).lines.join("\n");
		assert.ok(!got.includes("MIIEow"), `${i}: ${got}`);
		assert.match(got, /redacted: a key/);
		assert.match(got, /\(the end\)$/, `${i}: what comes after stays`);
	}
	// One of this deployment's own, the middle of it alone.
	assert.ok(!(await shownOf(journalOf(body.slice(2, 4).map((l) => entry(`frame ${l}`)), { secrets: () => [pem.join("\n")] }))).lines.join("").includes("MIIEow"));
});

test("venue-check: doctor's live check of one venue this machine runs jobs on, and how it ended", async () => {
	const spawner = child();
	const op = makeVenueCheck({ host: "worker-a", venues: ["local", "podman"], cliPath: "/w/cli.mjs", spawner, now: () => at });
	assert.equal((await op.plan({ venue: "openshell" })).reason, "venue-unknown");
	const plan = await op.plan({ venue: "podman" });
	ok("venue-check", "plan", plan);
	const got = await op.apply({ venue: "podman" }, plan.digest);
	ok("venue-check", "apply", got);
	assert.deepEqual(spawner.runs[0].argv, ["/w/cli.mjs", "doctor", "--live", "--venue=podman"]);
	assert.equal((await op.apply({ venue: "podman" }, plan.digest)).state, "unchanged");
	await spawner.end({ code: 1 });
	const next = await op.plan({ venue: "local" });
	ok("venue-check", "plan", next);
	assert.deepEqual(next.plan.last, { at, venue: "podman", state: "partial", reason: "doctor-incomplete" });
});

function timerWorld(platform, over = {}) {
	const home = tempDir("machine-timer-"), dir = tempDir("machine-timer-dir-");
	const calls = [];
	const op = makeMetricsTimer({ host: "worker-a", dir, home, platform, uid: 501, fs, execPath: "/usr/bin/node", cliPath: "/w/cli.mjs", managed: true, run: async (bin, args) => { calls.push([bin, ...args].join(" ")); return { code: 0 }; }, ...over });
	return { op, home, dir, calls };
}

for (const platform of ["linux", "darwin"]) test(`metrics-timer: on, changed and off again on ${platform}, every file and command of it`, async () => {
	const { op, home, dir, calls } = timerWorld(platform);
	const files = () => metricsTimerFiles({ platform, home, dir, execPath: "/usr/bin/node", cliPath: "/w/cli.mjs", everyMin: 5 }).map((f) => f.path);
	const on = await op.plan({ on: true, everyMin: 5 });
	ok("metrics-timer", "plan", on);
	assert.equal((await op.apply({ on: true, everyMin: 5 }, on.digest)).state, "applied");
	for (const path of files()) assert.ok(existsSync(path), path);
	assert.match(files().map((p) => readFileSync(p, "utf8")).join("\n"), /metrics/);
	assert.deepEqual(metricsTimerNow({ platform, home, fs }), { on: true, everyMin: 5 });
	assert.equal((await op.plan({ on: true, everyMin: 5 })).state, "unchanged");
	// Issue #1849: the same timer is no "unchanged" where it starts a Node that this worker does not, and writing it again sets that right.
	const moved = makeMetricsTimer({ host: "worker-a", dir, home, platform, uid: 501, fs, execPath: "/opt/homebrew/opt/node/bin/node", cliPath: "/w/cli.mjs", managed: true, run: async () => ({ code: 0 }) });
	assert.equal(metricsTimerNode({ platform, home, fs }), "/usr/bin/node");
	const again = await moved.plan({ on: true, everyMin: 5 });
	assert.equal(again.state, "planned", JSON.stringify(again));
	assert.equal((await moved.apply({ on: true, everyMin: 5 }, again.digest)).state, "applied");
	assert.equal(metricsTimerNode({ platform, home, fs }), "/opt/homebrew/opt/node/bin/node");
	assert.equal((await moved.plan({ on: true, everyMin: 5 })).state, "unchanged");
	const every = await op.plan({ on: true, everyMin: 60 });
	assert.deepEqual(every.plan.before, { on: true, everyMin: 5 });
	assert.equal((await op.apply({ on: true, everyMin: 60 }, every.digest)).state, "applied");
	assert.deepEqual(metricsTimerNow({ platform, home, fs }), { on: true, everyMin: 60 });
	const off = await op.plan({ on: false });
	assert.equal((await op.apply({ on: false }, off.digest)).state, "applied");
	for (const path of files()) assert.ok(!existsSync(path), path);
	assert.ok(calls.every((c) => /pi-dispatch.metrics|daemon-reload|\/bin\/launchctl bootstrap gui\/501/.test(c)), calls.join("\n"));
});

test("metrics-timer: never over a unit that is not ours, never without a manager or the command, and taken away where it did not start", async () => {
	const foreign = timerWorld("linux");
	const units = join(foreign.home, ".config", "systemd", "user");
	mkdirSync(units, { recursive: true });
	writeFileSync(join(units, "pi-dispatch-metrics.timer"), "[Timer]\nOnCalendar=daily\n");
	for (const input of [{ on: true, everyMin: 5 }, { on: false }]) assert.equal((await foreign.op.plan(input)).reason, "foreign-service");
	assert.equal((await timerWorld("linux", { managed: false }).op.plan({ on: true, everyMin: 5 })).reason, "not-managed");
	assert.equal((await timerWorld("linux", { ready: () => false }).op.plan({ on: true, everyMin: 5 })).reason, "no-metrics-command");
	const broken = timerWorld("linux", { run: async (_bin, args) => ({ code: args.includes("enable") ? 1 : 0 }) });
	const got = await broken.op.apply({ on: true, everyMin: 5 }, (await broken.op.plan({ on: true, everyMin: 5 })).digest);
	assert.deepEqual([got.state, got.reason], ["partial", "process-failed"]);
	assert.deepEqual(readdirSync(join(broken.home, ".config", "systemd", "user")), []);
});

test("the release a machine may go back to is the worker's own of its last upgrade", async () => {
	const w = pullWorld();
	assert.equal(releaseBefore({ deployDir: w.dir }), null);
	const list = (version) => [{ name: "@edgehero/pi-dispatch-admin", version: "1.0.0" }, { name: "@edgehero/pi-dispatch", version }];
	writeUpgradeRecord({ deployDir: w.dir, from: list("5.7.0"), to: list("5.8.0"), at });
	assert.equal(releaseBefore({ deployDir: w.dir }), "5.7.0");
});
