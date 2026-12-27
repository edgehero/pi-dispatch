import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BACKUP_RUN_FILE, lastOfRecord, parseBackupsRecord, parseRunRecord, runGoing, runNow } from "../src/backup-record.mjs";
import { MANIFEST_NAME, runBackup, runRestore } from "../src/backup.mjs";
import { backupDirOf, backupDirTrusted, checkArgs, detachedManagerOf, launchDetached, launchdPlist, listBackups, makeHostBackup, newBackupId, readRunRecordFile, runArgs, systemdRunArgs, writeRunRecordFile } from "../src/host-backup.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { hostRequestOf } from "../src/host-requests.mjs";
import { BACKUP_LIMITS, HOST_OPERATIONS, SETUP_EFFECTS, SETUP_REASONS, hostInputOf, validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1322 and #1293 (PR 11, INT-HOST-REQUESTS "backup and restore", DES-BACKUP-RESTORE): the console's Back up now and
// Restore. Every test runs on a temp deployment with the service manager, the check, the launch and the clock injected:
// nothing here starts a transient unit or a launchd job, stops a service or backs up anything of this machine.

const NOW = Date.UTC(2026, 11, 10, 9, 30, 0);
const OLD = Date.UTC(2026, 10, 1, 12, 0, 0);
const REQ = "a".repeat(32);
const CLI = "/opt/pd/node_modules/@edgehero/pi-dispatch/src/cli.mjs";
/** The run's own deadline, as every run's argument vector carries it: 5 hours 45 minutes. */
const DEADLINE = ["--deadline-ms", "20700000"];
const SHA = "c".repeat(64);
const NODE = "/usr/bin/node";

function put(path, text, mtimeMs = OLD, mode = null) {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, text);
	if (mode !== null) chmodSync(path, mode);
	utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
}

/** A deployment with a backups folder, its state, and one restorable backup taken by the real command. */
function deployment() {
	const root = tempDir("pd-host-backup-");
	const cwd = join(root, "deploy");
	const home = join(root, "home");
	const state = join(root, "state");
	const backups = join(root, "backups");
	mkdirSync(cwd, { recursive: true });
	mkdirSync(home, { recursive: true });
	const env = { PI_LOGS_DIR: join(state, "logs"), PI_SETTINGS_FILE: join(state, "settings.json"), PI_ARTIFACTS_DIR: join(state, "artifacts"), PI_RESIDENTS_DIR: join(root, "residents"), PI_WORKER_NAME: "host-a", VALKEY_URL: "redis://127.0.0.1:6532" };
	put(join(cwd, ".env"), `PI_BACKUP_DIR=${backups}\n`);
	put(join(cwd, "host-seal.key"), "-----BEGIN PRIVATE KEY-----\n", OLD, 0o600);
	put(join(cwd, "triggers.json"), `${JSON.stringify({ triggers: [{ on: { type: "issue", action: ["closed"], number: 40, once: true }, run: { kind: "github", flow: "deploy" } }] })}\n`);
	put(join(state, "settings.json"), '{"dailyCap":5}\n');
	put(join(state, "logs", "job-1.json"), '{"jobId":"job-1","outcome":"completed"}\n');
	return { root, cwd, home, state, backups, env };
}

/** The command's own seams, as backup.test.mjs fakes them: four writers, a Valkey, the queue's facts. */
function cliDeps(d, log = [], over = {}) {
	const writers = ["worker", "receiver", "console", "sandbox-gateway"].map((id) => {
		let running = id !== "sandbox-gateway";
		return { id, label: `the ${id}`, state: async () => ({ running }), stop: async () => { log.push(`stop ${id}`); running = false; return 0; }, start: async () => { log.push(`start ${id}`); running = true; return 0; } };
	});
	let up = true;
	const valkey = { kind: "docker", describe: "the test Valkey", volume: "pi-dispatch-valkey-data", image: "valkey/valkey:8.1", isRunning: async () => up, stop: async () => { log.push("stop valkey"); up = false; return true; }, start: async () => { log.push("start valkey"); up = true; return true; }, othersOnVolume: async () => [], archive: async (to) => { writeFileSync(to, "volume-bytes"); return { ok: true }; }, restore: async () => ({ ok: true }) };
	const live = { runningJobs: async () => [], pause: async () => ({ held: ["pi-jobs"], kept: [] }), resume: async () => {}, facts: async () => ({ valkey: "0123456789abcdef", dollarWindows: {}, held: [{ id: "gh-held-1", target: "acme/web#7", label: "a person's words" }] }), heldNow: async () => new Set(), ready: async () => true };
	return { env: d.env, cwd: d.cwd, home: d.home, platform: "linux", now: () => NOW, sleep: async () => {}, isTTY: false, ask: async () => "n", stopWaitMs: 0, pollMs: 0, out: () => {}, err: () => {}, writers, processes: async () => [], processCwd: async () => null, valkeyHost: async () => valkey, live: () => live, runDoctor: async () => 0, versions: () => ({ "pi-dispatch": "5.6.1", receiver: "5.6.1", console: null }), judgeWindows: async () => [], deploymentEnv: (e) => ({ env: e }), lock: () => ({ release() { log.push("lock released"); } }), ...over };
}

/** The command's `--check --json`, run in this process with the command's own seams: what the worker's child would print. */
function inProcessCheck(d, log, over = {}) {
	return async (args) => {
		let stdout = "";
		const run = args[0] === "backup" ? runBackup : runRestore;
		const code = await run(args.slice(1), cliDeps(d, log, { ...over, out: (s) => (stdout += s) }));
		return { code, stdout, timedOut: false };
	};
}

/** A host's backup module on that deployment: every seam a fake unless the test names it. */
function hostBackup(d, over = {}) {
	const launched = [];
	const published = [];
	const events = [];
	const b = makeHostBackup({
		host: "host-a",
		deployDir: d.cwd,
		platform: "linux",
		managed: true,
		env: { PATH: "/usr/bin:/bin", HOME: d.home, AWS_SECRET_ACCESS_KEY: "never-handed-on" },
		execPath: NODE,
		cliPath: CLI,
		bootId: "b".repeat(32),
		own: "5.6.1",
		manager: () => "systemd",
		backupDir: () => ({ dir: d.backups }),
		check: inProcessCheck(d, events),
		launch: async (args) => {
			launched.push(args);
			events.push(`launch ${args.unit}`);
			return true;
		},
		lock: () => {
			events.push("lock taken");
			return { release: () => events.push("lock released") };
		},
		publish: async (record) => published.push(record),
		now: () => NOW,
		...over,
	});
	return { b, launched, published, events };
}

/** One real backup into the backups folder, as the command writes it, under its id. */
async function takeBackup(d, id = "2026-12-01T080000Z") {
	const code = await runBackup([join(d.backups, id)], cliDeps(d, [], { now: () => Date.UTC(2026, 11, 1, 8) }));
	assert.equal(code, 0);
	return id;
}

test("a request carries no path: a backup's input is the jobs and the sessions, a restore's an id the host lists", () => {
	assert.ok(HOST_OPERATIONS.includes("backup") && HOST_OPERATIONS.includes("restore"));
	assert.deepEqual(hostInputOf("backup", { jobs: "drain", sessions: false }), { jobs: "drain", sessions: false });
	assert.deepEqual(hostInputOf("restore", { backup: "2026-12-10T093000Z", jobs: "interrupt" }), { backup: "2026-12-10T093000Z", jobs: "interrupt" });
	for (const bad of [{ jobs: "drain" }, { jobs: "now", sessions: false }, { jobs: "drain", sessions: "yes" }, { jobs: "drain", sessions: false, folder: "/srv/x" }, undefined]) assert.equal(hostInputOf("backup", bad), null, JSON.stringify(bad));
	for (const bad of [{ backup: "../etc", jobs: "drain" }, { backup: "/etc/passwd", jobs: "drain" }, { backup: "a/b", jobs: "drain" }, { backup: ".hidden", jobs: "drain" }, { backup: ["x"], jobs: "drain" }, { backup: "x", jobs: "drain", path: "/srv" }, { jobs: "drain" }]) assert.equal(hostInputOf("restore", bad), null, JSON.stringify(bad));
	// The consumer's own reading refuses it too, before any operation sees it.
	const raw = { version: 1, id: REQ, host: "host-a", by: "alice", op: "restore", phase: "plan", input: { backup: "../../etc", jobs: "drain" } };
	assert.deepEqual(hostRequestOf(raw), { refused: "invalid-request" });
	for (const r of ["no-backup-dir", "no-detached-run", "backup-running", "backup-unknown", "backup-newer", "checksum-mismatch"]) assert.ok(SETUP_REASONS.includes(r), r);
	for (const e of ["start-backup", "start-restore"]) assert.ok(SETUP_EFFECTS.includes(e), e);
});

test("the detached run's argument vector is fixed and built from the plan alone, no shell", () => {
	assert.equal(BACKUP_LIMITS.deadlineMs, (5 * 60 + 45) * 60_000, "5 hours 45 minutes");
	assert.ok(BACKUP_LIMITS.runMaxMs > BACKUP_LIMITS.deadlineMs + BACKUP_LIMITS.handlerGraceMs, "systemd's bound is the last resort, above the deadline and its grace");
	assert.deepEqual(runArgs({ op: "backup", folder: "/b/2026-12-10T093000Z", mode: "drain", sessions: false }), ["backup", "/b/2026-12-10T093000Z", "--drain", ...DEADLINE, "--report"]);
	assert.deepEqual(runArgs({ op: "backup", folder: "/b/x", mode: "interrupt", sessions: true }), ["backup", "/b/x", "--yes", "--with-sessions", ...DEADLINE, "--report"]);
	// A restore is bound to the manifest the person confirmed.
	assert.deepEqual(runArgs({ op: "restore", folder: "/b/x", mode: "drain", manifest: SHA }), ["restore", "/b/x", "--yes", "--drain", "--expect-manifest", SHA, ...DEADLINE, "--report"]);
	assert.deepEqual(runArgs({ op: "restore", folder: "/b/x", mode: "interrupt", manifest: SHA }), ["restore", "/b/x", "--yes", "--expect-manifest", SHA, ...DEADLINE, "--report"]);
	assert.deepEqual(checkArgs({ op: "backup", folder: "/b/x", sessions: true }), ["backup", "/b/x", "--check", "--with-sessions", "--json"]);
	assert.deepEqual(checkArgs({ op: "restore", folder: "/b/x" }), ["restore", "/b/x", "--check", "--json"]);
	// systemd: a transient user unit of its own, collected, held at its bound, the run's PATH alone set on it.
	const sd = systemdRunArgs({ unit: "pi-dispatch-backup-aaaaaaaaaaaa", cwd: "/srv/pd", path: "/usr/bin:/bin", argv: [NODE, CLI, "backup", "/b/x", "--yes", "--report"] });
	assert.deepEqual(sd.slice(0, 4), ["--user", "--collect", "--quiet", "--unit=pi-dispatch-backup-aaaaaaaaaaaa"]);
	assert.ok(sd.includes("--working-directory=/srv/pd") && sd.includes("--setenv=PATH=/usr/bin:/bin") && sd.includes("--property=RuntimeMaxSec=21600") && sd.includes("--property=TimeoutStopSec=300"), "the last resort, and the handler's grace after its SIGTERM");
	assert.deepEqual(sd.slice(sd.indexOf("--") + 1), [NODE, CLI, "backup", "/b/x", "--yes", "--report"]);
	assert.equal(sd.filter((a) => a.startsWith("--setenv=")).length, 1, "nothing of the worker's environment but PATH");
	// launchd: a job of its own that runs once, never kept alive, its arguments escaped as XML.
	const plist = launchdPlist({ label: "com.pi-dispatch.backup.aaaaaaaaaaaa", argv: [NODE, CLI, "restore", "/b/a&b<c>", "--yes", "--report"], cwd: "/srv/pd", env: { PATH: "/usr/bin", HOME: "/Users/x" }, log: "/srv/pd/.pi-dispatch-backup-run.log" });
	assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
	assert.match(plist, /<key>KeepAlive<\/key>\s*<false\/>/);
	assert.match(plist, /<string>\/b\/a&amp;b&lt;c&gt;<\/string>/);
	assert.match(plist, /<key>ExitTimeOut<\/key>\s*<integer>300<\/integer>/, "the SIGTERM handler's grace, never the run's bound");
	assert.doesNotMatch(plist, /\/bin\/sh|-c</, "no shell");
	assert.match(newBackupId(NOW), /^2026-12-10T093000Z$/);
	assert.equal(newBackupId(NOW, (id) => id === "2026-12-10T093000Z"), "2026-12-10T093000Z-2");
});

test("launching: systemd-run and launchctl as the manager takes them, never a real unit here", async () => {
	const d = deployment();
	const ran = [];
	const run = async (cmd) => (ran.push([cmd.cmd, ...cmd.args]), { code: 0, stdout: "", timedOut: false });
	// No systemd-run on PATH: nothing is started.
	assert.equal(await launchDetached({ manager: "systemd", unit: "u", argv: ["x"], cwd: d.cwd, env: { PATH: join(d.root, "empty") }, run }), false);
	assert.equal(ran.length, 0);
	const bin = join(d.root, "bin");
	put(join(bin, "systemd-run"), "#!/bin/sh\n", OLD, 0o755);
	assert.equal(await launchDetached({ manager: "systemd", unit: "pi-dispatch-backup-x", argv: [NODE, CLI, "backup"], cwd: d.cwd, env: { PATH: bin }, run }), true);
	assert.equal(ran[0][0], join(bin, "systemd-run"));
	assert.ok(ran[0].includes("--unit=pi-dispatch-backup-x"));
	// launchd: a stale job of the label booted out first, the plist written 0600 beside the record, then bootstrapped.
	ran.length = 0;
	assert.equal(await launchDetached({ manager: "launchd", unit: "com.pi-dispatch.backup.x", argv: [NODE, CLI, "backup"], cwd: d.cwd, env: { PATH: "/usr/bin", HOME: d.home }, uid: 501, run }), true);
	assert.deepEqual(ran.map((r) => r.slice(0, 3)), [["/bin/launchctl", "bootout", "gui/501/com.pi-dispatch.backup.x"], ["/bin/launchctl", "bootstrap", "gui/501"]]);
	assert.equal(statModeOf(join(d.cwd, ".pi-dispatch-backup-run.plist")), 0o600);
	assert.equal(await launchDetached({ manager: null, unit: "u", argv: ["x"], cwd: d.cwd, env: {}, run }), false, "no manager, nothing started");
});

const statModeOf = (path) => statSync(path).mode & 0o777;

test("no manager that keeps a run, or no service manager at all: refused, closed, nothing asked of any manager", async () => {
	const d = deployment();
	for (const [over, reason] of [[{ manager: () => null }, "no-detached-run"], [{ platform: "win32" }, "no-detached-run"], [{ managed: false }, "not-managed"]]) {
		const { b, launched } = hostBackup(d, over);
		const got = await b.plan("backup", { jobs: "drain", sessions: false });
		assert.deepEqual(got, { state: "refused", reason }, JSON.stringify(Object.keys(over)));
		assert.equal((await b.apply("backup", { jobs: "drain", sessions: false }, "d".repeat(64), { id: REQ, by: "alice" })).reason, reason);
		assert.equal(launched.length, 0);
	}
	assert.equal(detachedManagerOf({ platform: "linux", managed: true, path: join(d.root, "nothing") }), null, "Linux without systemd-run");
	assert.equal(detachedManagerOf({ platform: "darwin", managed: true }), "launchd");
	assert.equal(detachedManagerOf({ platform: "darwin", managed: false }), null);
	assert.equal(detachedManagerOf({ platform: "win32", managed: true }), null);
	// No folder named: nothing to back up into.
	const { b } = hostBackup(d, { backupDir: () => ({ dir: null }) });
	assert.equal((await b.plan("backup", { jobs: "drain", sessions: false })).reason, "no-backup-dir");
	assert.equal((await hostBackup(d, { backupDir: () => ({ problem: "env-unsafe" }) }).b.plan("backup", { jobs: "drain", sessions: false })).reason, "env-unsafe");
});

test("Back up now: the plan is the command's own check in closed facts, and the apply starts the run from it alone", async () => {
	const d = deployment();
	const { b, launched, published, events } = hostBackup(d, { runningJobs: () => [{ id: "gh-1", at: NOW - 90_000 }] });
	const plan = await b.plan("backup", { jobs: "drain", sessions: false });
	assert.equal(plan.state, "planned", JSON.stringify(plan));
	assert.ok(validHostResult({ version: 1, id: REQ, op: "backup", phase: "plan", ...plan }), "held to the contract's allowlist");
	assert.equal(plan.plan.scope, "full");
	assert.equal(plan.plan.valkey, "docker");
	assert.deepEqual(plan.plan.writers, ["worker", "receiver", "console"], "what runs now stops; the gateway does not run here");
	assert.ok(plan.plan.secret.includes("host-seal-key"), "the seal key is named secret");
	assert.deepEqual(plan.plan.jobs, [{ id: "gh-1", ageSec: 90 }]);
	assert.equal(plan.plan.drainMin, 10);
	assert.equal(plan.plan.manager, "systemd");
	assert.equal(JSON.stringify(plan).includes(d.backups), false, "no path in a plan");
	assert.equal(existsSync(d.backups) && readdirSync(d.backups).length > 0, false, "the check wrote nothing");
	// A stale digest is refused and starts nothing.
	assert.deepEqual(await b.apply("backup", { jobs: "drain", sessions: false }, "0".repeat(64), { id: REQ, by: "alice" }), { state: "refused", reason: "plan-stale" });
	assert.equal(launched.length, 0);
	events.length = 0;
	const done = await b.apply("backup", { jobs: "drain", sessions: false }, plan.digest, { id: REQ, by: "alice" });
	assert.deepEqual(done, { state: "applied", reason: "ready", effects: ["start-backup"] });
	assert.equal(launched.length, 1);
	const { unit, argv, manager } = launched[0];
	assert.equal(manager, "systemd");
	assert.equal(unit, `pi-dispatch-backup-${REQ.slice(0, 12)}`);
	assert.deepEqual(argv, [NODE, CLI, "backup", join(d.backups, "2026-12-10T093000Z"), "--drain", ...DEADLINE, "--report"]);
	// The record is written under the lock, and the lock is given back BEFORE the run starts (which takes it itself).
	assert.deepEqual(events.filter((e) => e === "lock taken" || e === "lock released" || e.startsWith("launch")), ["lock taken", "lock released", `launch ${unit}`], events.join(" > "));
	const record = readRunRecordFile({ deployDir: d.cwd });
	assert.deepEqual({ id: record.id, op: record.op, backup: record.backup, by: record.by, state: record.state, manager: record.manager, unit: record.unit }, { id: REQ, op: "backup", backup: "2026-12-10T093000Z", by: "alice", state: "starting", manager: "systemd", unit });
	assert.ok(published.length >= 1, "published at once");
	// Interrupting instead binds which jobs: one more job since the preview is a stale plan.
	let jobs = [{ id: "gh-1", at: NOW - 90_000 }];
	const two = hostBackup(deployment(), { runningJobs: () => jobs });
	const p2 = await two.b.plan("backup", { jobs: "interrupt", sessions: true });
	assert.equal(p2.plan.mode, "interrupt");
	// Issue #1567: one that waits in a paused sandbox is interrupted, and not waited for.
	const paused = hostBackup(deployment(), { runningJobs: () => [{ id: "gh-1", at: NOW, paused: true }] });
	for (const [mode, count] of [["interrupt", 1], ["drain", 0]]) assert.equal((await paused.b.plan("backup", { jobs: mode, sessions: true })).plan.jobs.length, count, mode);
	jobs = [...jobs, { id: "gh-2", at: NOW }];
	assert.equal((await two.b.apply("backup", { jobs: "interrupt", sessions: true }, p2.digest, { id: REQ })).reason, "plan-stale");
	jobs = jobs.slice(0, 1);
	assert.equal((await two.b.apply("backup", { jobs: "interrupt", sessions: true }, p2.digest, { id: REQ })).state, "applied");
	assert.deepEqual(two.launched[0].argv.slice(2), ["backup", two.launched[0].argv[3], "--yes", "--with-sessions", ...DEADLINE, "--report"]);
	assert.match(two.launched[0].argv[3], /[/\\]backups[/\\]2026-12-10T093000Z$/);
});


test("a second backup while one runs is refused, and so is every other operation but doctor", async () => {
	const d = deployment();
	const alive = new Set([4242]);
	const { b, launched } = hostBackup(d, { alive: (pid) => alive.has(pid) });
	writeRunRecordFile({ deployDir: d.cwd, record: { v: 1, id: REQ, op: "backup", backup: "2026-12-10T093000Z", by: "alice", askedAt: NOW - 5_000, manager: "systemd", unit: "pi-dispatch-backup-x", state: "running", reason: null, pid: 4242, startedAt: NOW - 4_000, endedAt: null, stoppedSec: null, facts: {} } });
	assert.equal(b.running(), true);
	assert.deepEqual(await b.plan("backup", { jobs: "drain", sessions: false }), { state: "refused", reason: "backup-running" });
	assert.deepEqual(await b.plan("restore", { backup: "x", jobs: "drain" }), { state: "refused", reason: "backup-running" });
	assert.equal((await b.apply("backup", { jobs: "drain", sessions: false }, "d".repeat(64), { id: REQ })).reason, "backup-running");
	assert.equal(launched.length, 0);
	// Through the operations: an upgrade, a pi update, a canary, an import, a restart and a setting all wait for it.
	const ops = makeHostOperations({ host: "host-a", managed: true, now: () => NOW, backup: () => b, doctor: () => ({ isRunning: () => false, runOnce: async () => {} }) });
	assert.equal(ops.backingUp(), true);
	for (const [op, input] of [["upgrade", { version: "9.9.9" }], ["pi-update", {}], ["canary", { role: "fix", model: "anthropic/claude-x", flow: "fix", count: 1, capUsd: "1" }], ["import-pi", {}], ["worker-restart", { mode: "now" }], ["env-set", { key: "PI_MAX_TURNS", value: "5", restart: "later" }], ["leftover-remove", { all: true }]]) {
		assert.deepEqual(await ops.plan(op, input), { state: "refused", reason: "backup-running" }, op);
		assert.deepEqual(await ops.apply(op, input, "d".repeat(64), { id: REQ }), { state: "refused", reason: "backup-running" }, op);
	}
	assert.equal((await ops.plan("doctor", {})).state, "planned", "doctor reads and changes nothing, so it still runs");
	// The process gone: the run is over (interrupted), and the host takes requests again.
	alive.clear();
	assert.equal(b.running(), false);
	assert.equal(ops.backingUp(), false);
	assert.equal((await ops.plan("doctor", {})).state, "planned");
});

test("a backup never starts beside an upgrade, an import, a pi update or a canary", async () => {
	const d = deployment();
	assert.deepEqual(await hostBackup(d, { upgrading: () => true }).b.plan("backup", { jobs: "drain", sessions: false }), { state: "refused", reason: "upgrading" });
	assert.deepEqual(await hostBackup(d, { importRunning: () => true }).b.plan("backup", { jobs: "drain", sessions: false }), { state: "refused", reason: "running" });
	assert.equal((await hostBackup(d, { importRunning: () => true }).b.apply("restore", { backup: "x", jobs: "drain" }, "d".repeat(64), {})).reason, "running");
	// The lock another setup step holds refuses the apply before anything is checked or written.
	const busy = hostBackup(d, { lock: () => ({ refusal: "setup-busy" }) });
	assert.deepEqual(await busy.b.apply("backup", { jobs: "drain", sessions: false }, "d".repeat(64), { id: REQ }), { state: "refused", reason: "setup-busy" });
	assert.equal(readRunRecordFile({ deployDir: d.cwd }), null);
	// Through the operations, the import, pi update and canary checks reach the backup module: an import running is one.
	const ops = makeHostOperations({ host: "host-a", managed: true, now: () => NOW, importPi: { overlayDir: "/x", spawner: { isRunning: () => true } }, backup: (shared) => hostBackup(d, { importRunning: shared.importRunning, upgrading: shared.upgrading }).b });
	assert.deepEqual(await ops.plan("backup", { jobs: "drain", sessions: false }), { state: "refused", reason: "running" });
	// And the command itself takes the setup lock, so one run by hand waits for an upgrade too.
	const log = [];
	const code = await runBackup([join(d.backups, "by-hand")], cliDeps(d, log, { lock: () => ({ refusal: "setup-busy" }) }));
	assert.equal(code, 1);
	assert.equal(log.length, 0, "nothing stopped");
});

test("Restore names the automations that start follow-ups again once an older triggers.json and projects.json are back, bound to the plan, and says nothing of it where none does (#1309)", async () => {
	const d = deployment();
	const fix = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", resume: true, maxCostUsd: "2.00" } };
	const project = { id: "web", members: ["github:acme/web"] };
	put(join(d.cwd, "triggers.json"), JSON.stringify({ triggers: [fix] }));
	put(join(d.cwd, "projects.json"), JSON.stringify({ version: 1, projects: [project] }));
	const id = await takeBackup(d);
	const plan = async () => hostBackup(d).b.plan("restore", { backup: id, jobs: "drain" });
	const quiet = await plan();
	assert.equal(quiet.state, "planned", JSON.stringify(quiet));
	assert.deepEqual([quiet.plan.followUps, quiet.plan.followUpsMore], [undefined, undefined], "a console of an earlier release reads such a plan as it did");
	put(join(d.cwd, "projects.json"), JSON.stringify({ version: 3, projects: [{ ...project, followUps: false }] }));
	const loud = await plan();
	assert.deepEqual([loud.plan.followUps, loud.plan.followUpsMore], [[{ row: 1, flow: "fix", forge: "github" }], 0]);
	assert.notEqual(loud.digest, quiet.digest, "the confirm is bound to what was said");
	const answer = { version: 1, id: REQ, op: "restore", phase: "plan", ...loud };
	assert.ok(validHostResult(answer));
	for (const bad of [[], [{ row: 0, flow: "fix", forge: "github" }], [{ row: 1, flow: "fix", forge: "elsewhere" }], [{ row: 1, flow: "a path/../x", forge: "github" }], [{ row: 1, flow: null, forge: "github", note: "words" }]]) assert.equal(validHostResult({ ...answer, plan: { ...loud.plan, followUps: bad } }), false, JSON.stringify(bad));
	assert.equal(validHostResult({ ...answer, plan: { ...quiet.plan, followUpsMore: 1 } }), false);
	// And its name where it has one (issue #1359), held to the loader's rule.
	const called = (name) => validHostResult({ ...answer, plan: { ...loud.plan, followUps: [{ row: 1, flow: "fix", forge: "github", name }] } });
	assert.deepEqual([called("Frontend fixes"), called("two\nlines"), called(7)], [true, false, false]);
});

test("Restore says how many logins' included credit closes, bound to the plan, and nothing where there is none (issue #1606)", async () => {
	const d = deployment();
	const id = await takeBackup(d);
	const quiet = await hostBackup(d).b.plan("restore", { backup: id, jobs: "drain" });
	assert.equal(quiet.state, "planned", JSON.stringify(quiet));
	assert.ok(!("planCredits" in quiet.plan), "a console of an earlier release reads such a plan as it did");
	const answer = { version: 1, id: REQ, op: "restore", phase: "plan", ...quiet };
	for (const [planCredits, ok] of [[1, true], [0, false], ["1", false], [["claude-a"], false]]) assert.equal(validHostResult({ ...answer, plan: { ...quiet.plan, planCredits } }), ok, JSON.stringify(planCredits));
});

test("Restore names the automations that stay switched off, by row, flow and name, bound to the plan, and nothing where there is none (#1359)", async () => {
	const d = deployment();
	const triage = { name: "Triage desk", on: { type: "label", any: ["pi:triage"] }, run: { kind: "github", flow: "triage" } };
	put(join(d.cwd, "triggers.json"), JSON.stringify({ triggers: [triage] }));
	const id = await takeBackup(d);
	const plan = async () => hostBackup(d).b.plan("restore", { backup: id, jobs: "drain" });
	const quiet = await plan();
	assert.equal(quiet.state, "planned", JSON.stringify(quiet));
	assert.ok(!("staysOff" in quiet.plan) && !("staysOffMore" in quiet.plan), "a console of an earlier release reads such a plan as it did");
	put(join(d.cwd, "triggers.json"), JSON.stringify({ version: 21, triggers: [{ ...triage, off: true }] }));
	const loud = await plan();
	assert.deepEqual([loud.plan.staysOff, loud.plan.staysOffMore], [[{ row: 1, flow: "triage", name: "Triage desk" }], 0]);
	assert.notEqual(loud.digest, quiet.digest, "the confirm is bound to what was said");
	const answer = { version: 1, id: REQ, op: "restore", phase: "plan", ...loud };
	assert.ok(validHostResult(answer));
	for (const bad of [[], [{ row: 0, flow: "triage", name: null }], [{ row: 1, flow: "a path/../x", name: null }], [{ row: 1, flow: null, name: "x".repeat(61) }], [{ row: 1, flow: null, name: "two\nlines" }], [{ row: 1, flow: null }]]) assert.equal(validHostResult({ ...answer, plan: { ...loud.plan, staysOff: bad } }), false, JSON.stringify(bad));
	assert.equal(validHostResult({ ...answer, plan: { ...quiet.plan, staysOffMore: 1 } }), false);
	assert.ok(!("offUnmatched" in loud.plan));
	put(join(d.cwd, "triggers.json"), JSON.stringify({ version: 21, triggers: [{ ...triage, off: true }, { ...triage, name: "Second desk", on: { type: "label", any: ["pi:second"] }, off: true }] }));
	const more = await plan();
	assert.deepEqual([more.plan.offUnmatched, more.plan.offUnmatchedMore], [[{ row: 2, flow: "triage", name: "Second desk" }], 0]);
	assert.notEqual(more.digest, loud.digest);
	assert.ok(validHostResult({ ...answer, ...more }));
	assert.equal(validHostResult({ ...answer, ...more, plan: { ...more.plan, offUnmatched: [] } }), false);
});

test("Restore: only a backup of the host's own list, its check's findings in closed facts, refused as the check refuses", async () => {
	const d = deployment();
	const id = await takeBackup(d);
	// The one-shot fired since the backup: the triggers file now says it is spent.
	put(join(d.cwd, "triggers.json"), `${JSON.stringify({ triggers: [{ on: { type: "issue", action: ["closed"], number: 40, once: true, disarmed: { at: "2026-12-05T10:00:00Z", jobId: "gh-9" } }, run: { kind: "github", flow: "deploy" } }] })}\n`);
	const { b, launched } = hostBackup(d);
	assert.deepEqual(await b.plan("restore", { backup: "2026-01-01T000000Z", jobs: "drain" }), { state: "refused", reason: "backup-unknown" }, "an id the host does not list");
	assert.deepEqual(await b.apply("restore", { backup: "2026-01-01T000000Z", jobs: "drain" }, "d".repeat(64), { id: REQ }), { state: "refused", reason: "backup-unknown" });
	const plan = await b.plan("restore", { backup: id, jobs: "drain" });
	assert.equal(plan.state, "planned", JSON.stringify(plan));
	assert.ok(validHostResult({ version: 1, id: REQ, op: "restore", phase: "plan", ...plan }));
	assert.deepEqual(plan.plan.oneShots, [{ type: "issue", number: 40, flow: "deploy" }], "the one-shot that fires again, by its trigger's type, number and flow");
	assert.deepEqual(plan.plan.held, ["gh-held-1"], "the held job that comes back, by its id alone");
	assert.equal(JSON.stringify(plan).includes("a person's words") || JSON.stringify(plan).includes("acme/web"), false, "never a label or a target");
	assert.equal(plan.plan.from, "host-a");
	assert.equal(plan.plan.sameHost, true);
	assert.equal(plan.plan.volume, true);
	assert.equal(plan.plan.release, "5.6.1");
	const done = await b.apply("restore", { backup: id, jobs: "interrupt" }, plan.digest, { id: REQ, by: "alice" });
	assert.equal(done.reason, "plan-stale", "drain and interrupt are two plans");
	const p2 = await b.plan("restore", { backup: id, jobs: "interrupt" });
	assert.deepEqual(await b.apply("restore", { backup: id, jobs: "interrupt" }, p2.digest, { id: REQ, by: "alice" }), { state: "applied", reason: "ready", effects: ["start-restore"] });
	// Bound to the manifest the person confirmed: its sha256 as the check read it.
	const confirmed = createHash("sha256").update(readFileSync(join(d.backups, id, MANIFEST_NAME))).digest("hex");
	assert.deepEqual(launched[0].argv, [NODE, CLI, "restore", join(d.backups, id), "--yes", "--expect-manifest", confirmed, ...DEADLINE, "--report"]);
	// A backup a newer release wrote, and one whose files no longer match, are refused at the preview.
	const e = deployment();
	const newer = await takeBackup(e);
	const newerHost = hostBackup(e, { check: inProcessCheck(e, [], { versions: () => ({ "pi-dispatch": "5.0.0", receiver: null, console: null }) }) });
	assert.deepEqual(await newerHost.b.plan("restore", { backup: newer, jobs: "drain" }), { state: "refused", reason: "backup-newer" });
	writeFileSync(join(e.backups, newer, "files", "settings", "settings.json"), '{"dailyCap":500}\n');
	assert.deepEqual(await hostBackup(e).b.plan("restore", { backup: newer, jobs: "drain" }), { state: "refused", reason: "checksum-mismatch" });
	// A check that prints nothing that reads, or runs past its bound, is no plan.
	assert.deepEqual(await hostBackup(e, { check: async () => ({ code: 1, stdout: "Error: boom /home/x\n", timedOut: false }) }).b.plan("restore", { backup: newer, jobs: "drain" }), { state: "refused", reason: "process-failed" });
	assert.deepEqual(await hostBackup(e, { check: async () => ({ code: null, stdout: "", timedOut: true }) }).b.plan("restore", { backup: newer, jobs: "drain" }), { state: "refused", reason: "process-timeout" });
	// A check line with a fact off the plan's shape (a path where a writer goes) is no plan either.
	const odd = async () => ({ code: 0, stdout: `${JSON.stringify({ v: 1, ok: true, op: "backup", scope: "full", valkey: null, writers: ["worker"], entries: 1, bytes: 1, links: 0, secret: ["/etc/shadow"], sessions: false })}\n`, timedOut: false });
	const oddPlan = await hostBackup(e, { check: odd }).b.plan("backup", { jobs: "drain", sessions: false });
	assert.equal(oddPlan.state, "planned", "an unknown secret store is dropped, never passed on");
	assert.deepEqual(oddPlan.plan.secret, []);
	// A line of another version, or a fact off the plan's shape that nothing drops (a scope that is a path, a count that is
	// negative, a flow that climbs out), is no plan.
	const lineOf = (over) => async () => ({ code: 0, stdout: `${JSON.stringify({ v: 1, ok: true, op: "backup", scope: "full", valkey: null, writers: ["worker"], entries: 1, bytes: 1, links: 0, secret: [], sessions: false, ...over })}\n`, timedOut: false });
	for (const over of [{ v: 2 }, { v: undefined }, { scope: "/etc" }, { entries: -1 }, { bytes: "1" }, { valkey: "kubernetes" }]) {
		assert.deepEqual(await hostBackup(e, { check: lineOf(over) }).b.plan("backup", { jobs: "drain", sessions: false }), { state: "refused", reason: "process-failed" }, JSON.stringify(over));
	}
	// A backup another host took: its seal key stays that host's, which the plan says.
	const f = deployment();
	const theirs = "2026-12-02T080000Z";
	assert.equal(await runBackup([join(f.backups, theirs)], cliDeps(f, [], { env: { ...f.env, PI_WORKER_NAME: "host-b" }, now: () => Date.UTC(2026, 11, 2, 8) })), 0);
	const foreign = await hostBackup(f).b.plan("restore", { backup: theirs, jobs: "drain" });
	assert.equal(foreign.state, "planned", JSON.stringify(foreign));
	assert.deepEqual([foreign.plan.from, foreign.plan.sameHost], ["host-b", false]);
});

test("the list: only this account's folders with a manifest, newest first, a newer release's marked, another account's left out", () => {
	const d = deployment();
	const write = (id, manifest, mode = 0o700) => {
		const f = join(d.backups, id);
		mkdirSync(f, { recursive: true });
		chmodSync(f, mode);
		put(join(f, MANIFEST_NAME), JSON.stringify(manifest), OLD, 0o600);
	};
	write("2026-12-01T080000Z", { format: 1, at: "2026-12-01T08:00:00.000Z", scope: "full", host: "host-a", withSessions: false, versions: { "pi-dispatch": "5.6.1" }, entries: [{ size: 10 }, { size: 5 }] });
	write("2026-12-02T080000Z", { format: 1, at: "2026-12-02T08:00:00.000Z", scope: "files-only", host: "host-b", withSessions: true, versions: { "pi-dispatch": "5.7.0" }, entries: [] });
	write("2026-12-03T080000Z", { format: 2, at: "2026-12-03T08:00:00.000Z", scope: "full", versions: {}, entries: [] });
	write("open-to-all", { format: 1, at: "2026-12-04T08:00:00.000Z", entries: [] }, 0o777);
	mkdirSync(join(d.backups, "half-written"));
	mkdirSync(join(d.backups, ".hidden"));
	const got = listBackups({ dir: d.backups, own: "5.6.1" });
	assert.deepEqual(got.backups.map((r) => r.id), ["2026-12-03T080000Z", "2026-12-02T080000Z", "2026-12-01T080000Z"]);
	assert.deepEqual(got.backups[2], { id: "2026-12-01T080000Z", at: Date.UTC(2026, 11, 1, 8), scope: "full", release: "5.6.1", from: "host-a", entries: 2, bytes: 15, withSessions: false, newer: false });
	assert.equal(got.backups[1].newer, true, "a newer release wrote it");
	assert.equal(got.backups[0].newer, true, "a newer format");
	assert.equal(got.unsafe, 1, "a folder another account can write is never listed");
	assert.deepEqual(listBackups({ dir: join(d.root, "none") }), { backups: [], unsafe: 0 });
	// The folder is the .env's, read as the services read it, so a change needs no restart.
	assert.deepEqual(backupDirOf({ deployDir: d.cwd }), { dir: d.backups });
	put(join(d.cwd, ".env"), "PI_MAX_TURNS=5\n", OLD, 0o600);
	assert.deepEqual(backupDirOf({ deployDir: d.cwd }), { dir: null });
});

test("the run's record: the command writes running then how it ended, and the worker publishes it when it starts again", async () => {
	const d = deployment();
	const { b, launched, published } = hostBackup(d);
	const plan = await b.plan("backup", { jobs: "drain", sessions: false });
	await b.apply("backup", { jobs: "drain", sessions: false }, plan.digest, { id: REQ, by: "alice" });
	// The detached run, played here: the command with the argv the worker built, in the deployment folder.
	const argv = launched[0].argv.slice(2);
	assert.equal(argv[0], "backup");
	const seen = [];
	const writers = cliDeps(d).writers.map((w) => ({ ...w, stop: async () => { seen.push(readRunRecordFile({ deployDir: d.cwd })?.state); return w.stop(); } }));
	const code = await runBackup(argv.slice(1), cliDeps(d, [], { pid: 4242, now: () => NOW + 1000, writers }));
	assert.equal(code, 0);
	assert.ok(seen.every((s) => s === "running"), "running while it copies");
	const record = readRunRecordFile({ deployDir: d.cwd });
	assert.equal(record.state, "completed");
	assert.equal(record.id, REQ, "the worker's record is the same run's");
	assert.equal(record.by, "alice");
	assert.equal(record.pid, 4242);
	assert.ok(record.facts.entries > 0 && record.facts.scope === "full");
	assert.equal(statModeOf(join(d.cwd, BACKUP_RUN_FILE)), 0o600);
	// The worker comes back and publishes: the new backup in its list, and the run's ending as its last.
	published.length = 0;
	assert.equal(await b.publishNow(), true);
	const body = parseBackupsRecord(published.at(-1));
	assert.ok(body, "the published record holds to its shape");
	assert.equal(body.host, "host-a");
	assert.equal(body.dir, true);
	assert.deepEqual(body.backups.map((r) => r.id), ["2026-12-10T093000Z"]);
	assert.deepEqual({ ...body.last, at: undefined }, { op: "backup", backup: "2026-12-10T093000Z", state: "completed", reason: null, at: undefined, endedAt: NOW + 1000, stoppedSec: 0, entries: record.facts.entries });
	assert.equal(JSON.stringify(body).includes(d.root), false, "no path is published");
});


test("a run that never said it began, or whose process went away, is said as such; one the manager did not take frees the host", async () => {
	const base = { v: 1, id: REQ, op: "restore", backup: "x", by: null, askedAt: NOW, manager: "launchd", unit: "com.pi-dispatch.backup.x", state: "starting", reason: null, pid: null, startedAt: null, endedAt: null, stoppedSec: null, facts: {} };
	assert.deepEqual(runNow(base, { now: NOW + 1000 }), { state: "starting", reason: null });
	assert.deepEqual(runNow(base, { now: NOW + BACKUP_LIMITS.startGraceMs + 1 }), { state: "unknown", reason: "not-started" });
	const running = { ...base, state: "running", pid: 99, startedAt: NOW };
	assert.equal(runGoing(running, { now: NOW, alive: () => true }), true);
	assert.deepEqual(runNow(running, { now: NOW, alive: () => false }), { state: "unknown", reason: "interrupted" });
	assert.deepEqual(runNow(running, { now: NOW + BACKUP_LIMITS.runMaxMs + 1, alive: () => true }), { state: "unknown", reason: "interrupted" });
	assert.equal(lastOfRecord({ ...running, state: "refused", reason: "drain-timeout" }, { now: NOW }).reason, "drain-timeout");
	assert.equal(parseRunRecord({ ...base, reason: "Error: /home/x" }), null, "a reason is a closed word");
	assert.equal(parseRunRecord({ ...base, extra: 1 }), null);
	// The manager does not take the run: the record says so, and nothing is held behind it.
	const d = deployment();
	const { b } = hostBackup(d, { launch: async () => false });
	const plan = await b.plan("backup", { jobs: "drain", sessions: false });
	assert.deepEqual(await b.apply("backup", { jobs: "drain", sessions: false }, plan.digest, { id: REQ }), { state: "refused", reason: "process-failed" });
	assert.deepEqual({ state: readRunRecordFile({ deployDir: d.cwd }).state, reason: readRunRecordFile({ deployDir: d.cwd }).reason }, { state: "refused", reason: "not-started" });
	assert.equal(b.running(), false);
	// A record another account could write is not read.
	chmodSync(join(d.cwd, BACKUP_RUN_FILE), 0o644);
	assert.equal(readRunRecordFile({ deployDir: d.cwd }), null);
});

test("the command's --check --json and --report: closed facts and reasons, never a path or a message", async () => {
	const d = deployment();
	let out = "";
	const code = await runBackup([join(d.backups, "new"), "--check", "--json"], cliDeps(d, [], { out: (s) => (out += s) }));
	assert.equal(code, 0);
	const line = JSON.parse(out.trim());
	assert.equal(line.ok, true);
	assert.equal(out.trim().split("\n").length, 1, "one line, nothing else");
	assert.equal(out.includes(d.root), false);
	assert.equal(existsSync(join(d.backups, "new")), false, "the check copies nothing");
	// --json goes with --check alone, and --check takes no --report.
	assert.equal(await runBackup([join(d.backups, "x"), "--json"], cliDeps(d)), 2);
	assert.equal(await runBackup([join(d.backups, "x"), "--check", "--report"], cliDeps(d)), 2);
	// A refusal with --json is its closed reason: a folder that is there already, even empty (PR 10's own rule).
	mkdirSync(join(d.backups, "full"), { recursive: true });
	out = "";
	assert.equal(await runBackup([join(d.backups, "full"), "--check", "--json"], cliDeps(d, [], { out: (s) => (out += s) })), 1);
	assert.deepEqual(JSON.parse(out.trim()), { v: 1, ok: false, reason: "folder-exists" });
	// --report on a refusal: the record says refused and why, with the command's own pid.
	const busyLock = () => ({ refusal: "setup-busy" });
	assert.equal(await runBackup([join(d.backups, "locked"), "--yes", "--report"], cliDeps(d, [], { pid: 777, lock: busyLock })), 1);
	const record = readRunRecordFile({ deployDir: d.cwd });
	assert.deepEqual({ state: record.state, reason: record.reason, pid: record.pid, op: record.op, id: record.id }, { state: "refused", reason: "setup-busy", pid: 777, op: "backup", id: null });
	assert.equal(existsSync(join(d.backups, "locked")), false, "the folder it made is taken away again");
	// A drain that times out is refused with its own reason, nothing stopped.
	const log = [];
	const live = { runningJobs: async () => [{ id: "j", what: "x" }], pause: async () => ({ held: ["pi-jobs"], kept: [] }), resume: async () => {}, facts: async () => ({}), heldNow: async () => new Set(), ready: async () => true };
	let t = NOW;
	assert.equal(await runBackup([join(d.backups, "drained"), "--drain", "--drain-timeout", "1", "--report"], cliDeps(d, log, { live: () => live, now: () => (t += 5000) })), 1);
	assert.equal(readRunRecordFile({ deployDir: d.cwd }).reason, "drain-timeout");
	assert.ok(!log.some((l) => l.startsWith("stop")), log.join(" "));
	// restore --check --json on a backup a newer release wrote.
	const id = await takeBackup(d);
	out = "";
	assert.equal(await runRestore([join(d.backups, id), "--check", "--json"], cliDeps(d, [], { out: (s) => (out += s), versions: () => ({ "pi-dispatch": "5.0.0" }) })), 1);
	assert.deepEqual(JSON.parse(out.trim()), { v: 1, ok: false, reason: "backup-newer" });
});

// ---- The security review of PR 11 -----------------------------------------------------------------------------------------

test("the folder for backups is this account's own, or nothing is backed up into it, restored from it or listed (security review)", async () => {
	const d = deployment();
	const uid = process.geteuid();
	mkdirSync(d.backups, { recursive: true, mode: 0o700 });
	chmodSync(d.backups, 0o700);
	assert.equal(backupDirTrusted(d.backups), true, "this account's, closed to group and others");
	assert.equal(backupDirTrusted(join(d.backups, "not-made-yet")), true, "made by the first backup, under a folder that is");
	assert.deepEqual(backupDirOf({ deployDir: d.cwd }), { dir: d.backups });
	// Another account's folder (the account asked about is not this one), a group-writable one, a link, and one under a
	// group-writable folder are not.
	assert.equal(backupDirTrusted(d.backups, { uid: uid + 1 }), false, "another account's");
	chmodSync(d.backups, 0o770);
	assert.equal(backupDirTrusted(d.backups), false, "its group can write it");
	assert.equal(backupDirTrusted(join(d.backups, "not-made-yet")), false, "made under a folder its group can write");
	assert.deepEqual(backupDirOf({ deployDir: d.cwd }), { problem: "backup-dir-unsafe" });
	chmodSync(d.backups, 0o700);
	const link = join(d.root, "backups-link");
	symlinkSync(d.backups, link);
	assert.equal(backupDirTrusted(link), false, "a link, which could be turned to another folder after the preview");
	assert.equal(backupDirTrusted(join(link, "x")), false, "a link on the way");
	assert.equal(backupDirTrusted("relative/path"), false);
	// A link on the way that this account owns is its own to turn; one another account owns is not (seen through a fs
	// that reports that link as another account's, which no test could make for real without root).
	mkdirSync(join(d.backups, "sub"), { mode: 0o700 });
	assert.equal(backupDirTrusted(join(link, "sub")), true, "a link of this account's on the way");
	const fs = await import("node:fs");
	const foreign = { ...fs, lstatSync: (p, ...rest) => { const st = fs.lstatSync(p, ...rest); return p === link ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { uid: uid + 4242 }) : st; } };
	assert.equal(backupDirTrusted(join(link, "sub"), { fs: foreign }), false, "another account's link on the way");
	// Refused in the plan and the apply of both operations, before any check runs, and nothing is listed from it.
	let checks = 0;
	const unsafe = hostBackup(d, { backupDir: () => ({ problem: "backup-dir-unsafe" }), check: async () => (checks++, { code: 0, stdout: "", timedOut: false }) });
	for (const [op, input] of [["backup", { jobs: "drain", sessions: false }], ["restore", { backup: "2026-12-01T080000Z", jobs: "drain" }]]) {
		assert.deepEqual(await unsafe.b.plan(op, input), { state: "refused", reason: "backup-dir-unsafe" }, op);
		assert.deepEqual(await unsafe.b.apply(op, input, "d".repeat(64), { id: REQ }), { state: "refused", reason: "backup-dir-unsafe" }, op);
	}
	assert.equal(checks, 0);
	assert.equal(unsafe.launched.length, 0);
	assert.equal(await unsafe.b.publishNow(), true);
	const body = parseBackupsRecord(unsafe.published.at(-1));
	assert.deepEqual([body.dir, body.dirUnsafe, body.backups], [true, true, []], "named as such, nothing listed");
	// Through the real reader too: the .env names a folder its group can write.
	chmodSync(d.backups, 0o775);
	const real = hostBackup(d, { backupDir: undefined });
	assert.equal((await real.b.plan("backup", { jobs: "drain", sessions: false })).reason, "backup-dir-unsafe");
});

test("a run is bound to its deadline: the command is told it, and a launchd run past it and its grace is booted out and said interrupted (security review)", async () => {
	const d = deployment();
	const ran = [];
	const run = async (cmd) => (ran.push([cmd.cmd, ...cmd.args]), { code: 0, stdout: "", timedOut: false });
	const { cleanupDetached } = await import("../src/host-backup.mjs");
	const record = (startedAt) => ({ v: 1, id: REQ, op: "backup", backup: "2026-12-10T093000Z", by: "alice", askedAt: startedAt - 1000, manager: "launchd", unit: "com.pi-dispatch.backup.aaaaaaaaaaaa", state: "running", reason: null, pid: 4242, startedAt, endedAt: null, stoppedSec: null, facts: {} });
	const bound = BACKUP_LIMITS.deadlineMs + BACKUP_LIMITS.handlerGraceMs;
	// Within its deadline and grace, a live run is going: nothing is booted out.
	writeRunRecordFile({ deployDir: d.cwd, record: record(NOW - bound + 60_000) });
	writeFileSync(join(d.cwd, ".pi-dispatch-backup-run.plist"), "<plist/>", { mode: 0o600 });
	const going = hostBackup(d, { alive: () => true, cleanup: (rec) => cleanupDetached({ record: rec, cwd: d.cwd, env: {}, uid: 501, run }) });
	assert.equal(going.b.running(), true);
	await going.b.publishNow();
	assert.deepEqual(ran, []);
	// Past it, the process still there: the worker's start (its first publish) boots the job out and says it interrupted.
	writeRunRecordFile({ deployDir: d.cwd, record: record(NOW - bound - 1) });
	const late = hostBackup(d, { alive: () => true, cleanup: (rec) => cleanupDetached({ record: rec, cwd: d.cwd, env: {}, uid: 501, run }) });
	assert.equal(late.b.running(), false, "a run past its deadline holds the host no longer");
	late.b.start();
	late.b.close();
	await new Promise((r) => setImmediate(r));
	await late.b.publishNow();
	assert.deepEqual(ran[0], ["/bin/launchctl", "bootout", "gui/501/com.pi-dispatch.backup.aaaaaaaaaaaa"]);
	assert.equal(existsSync(join(d.cwd, ".pi-dispatch-backup-run.plist")), false, "its plist removed");
	const body = parseBackupsRecord(late.published.at(-1));
	assert.deepEqual([body.last.state, body.last.reason], ["unknown", "interrupted"]);
	// The run's own words for a refused target folder and a changed manifest are closed reasons a record carries.
	for (const reason of ["folder-exists", "manifest-changed", "interrupted"]) assert.equal(parseRunRecord({ ...record(NOW), state: "refused", reason })?.reason, reason, reason);
});

test("Restore's plan: the manifest it is bound to, and the console's sign-in tokens that stay revoked, from the command's check (security review)", async () => {
	const d = deployment();
	const id = await takeBackup(d);
	const withLine = (edit) => async (args) => {
		const got = await inProcessCheck(d, [])(args);
		const line = JSON.parse(got.stdout.trim());
		return { ...got, stdout: `${JSON.stringify(edit(line))}\n` };
	};
	// The real check lists them (below); a check line edited here holds the digest and the shape to them.
	let revoked = [{ name: "alice", role: "operator" }, { name: "ci-bot", role: "agent" }];
	const h = hostBackup(d, { check: withLine((line) => ({ ...line, revoked, revokedMore: 0 })) });
	const plan = await h.b.plan("restore", { backup: id, jobs: "drain" });
	assert.equal(plan.state, "planned", JSON.stringify(plan));
	assert.deepEqual(plan.plan.revoked, revoked);
	assert.ok(validHostResult({ version: 1, id: REQ, op: "restore", phase: "plan", ...plan }));
	// The digest binds the list: one more token revoked since the preview is a stale plan.
	revoked = [...revoked, { name: "dave", role: "viewer" }];
	assert.deepEqual(await h.b.apply("restore", { backup: id, jobs: "drain" }, plan.digest, { id: REQ }), { state: "refused", reason: "plan-stale" });
	// A token off its shape, and a check that names no manifest, are no plan.
	for (const edit of [(l) => ({ ...l, revoked: [{ name: "Alice <x>", role: "operator" }] }), (l) => ({ ...l, revoked: [{ name: "alice", role: "operator", sha256: "x" }] }), (l) => ({ ...l, manifestSha256: undefined }), (l) => ({ ...l, manifestSha256: "x".repeat(64) }), (l) => ({ ...l, revoked: undefined })]) {
		assert.deepEqual(await hostBackup(d, { check: withLine(edit) }).b.plan("restore", { backup: id, jobs: "drain" }), { state: "refused", reason: "process-failed" });
	}
});

// ---- The PR 11 lab: a run that dies with no handler run --------------------------------------------------------------------

test("a run that died with no handler run: the worker removes the lock its pid holds, resumes its drain's queues and says it interrupted (the lab)", async () => {
	const d = deployment();
	const lockPath = join(d.cwd, ".pi-dispatch-setup.lock");
	const text = (pid) => `${pid}:${"a".repeat(32)}`;
	const record = (over = {}) => ({ v: 1, id: REQ, op: "backup", backup: "2026-12-10T093000Z", by: "alice", askedAt: NOW - 60_000, manager: "systemd", unit: "pi-dispatch-backup-aaaaaaaaaaaa", state: "running", reason: null, pid: 4242, startedAt: NOW - 59_000, endedAt: null, stoppedSec: null, facts: {}, paused: ["pi-jobs", "pi-jobs@host-a"], ...over });
	const setup = (rec, lockText) => {
		writeRunRecordFile({ deployDir: d.cwd, record: rec });
		if (lockText === null) rmSync(lockPath, { force: true });
		else writeFileSync(lockPath, lockText, { mode: 0o600 });
	};
	const resumed = [];
	const make = (over = {}) => hostBackup(d, { alive: () => false, queues: ["pi-jobs", "pi-jobs@host-a"], resumeQueues: async (names) => resumed.push(...names), ...over });
	// The record's pid holds the lock and is gone: the lock goes, the queues are resumed, the run is said interrupted.
	setup(record(), text(4242));
	const h = make();
	assert.equal(h.b.running(), false);
	await h.b.publishNow();
	assert.equal(existsSync(lockPath), false, "the dead run's own lock is removed");
	assert.deepEqual(resumed, ["pi-jobs", "pi-jobs@host-a"]);
	const after = readRunRecordFile({ deployDir: d.cwd });
	assert.deepEqual([after.state, after.reason, after.paused], ["unknown", "interrupted", []]);
	assert.deepEqual([parseBackupsRecord(h.published.at(-1)).last.state, parseBackupsRecord(h.published.at(-1)).last.reason], ["unknown", "interrupted"]);
	// Done once: the next minute resumes nothing again.
	resumed.length = 0;
	await h.b.publishNow();
	assert.deepEqual(resumed, []);
	// A lock another pid holds stays for a person, whatever the record says; the queues are still resumed.
	setup(record(), text(5151));
	await make().b.publishNow();
	assert.equal(readFileSync(lockPath, "utf8"), text(5151), "another holder's lock is never removed here");
	assert.deepEqual(resumed, ["pi-jobs", "pi-jobs@host-a"]);
	// A live run, and one that ended on its own, are left alone.
	resumed.length = 0;
	setup(record(), text(4242));
	await make({ alive: () => true }).b.publishNow();
	assert.equal(existsSync(lockPath), true, "the run lives: its lock is its own");
	assert.deepEqual(resumed, []);
	setup(record({ state: "completed", reason: null, endedAt: NOW, paused: [] }), text(4242));
	await make().b.publishNow();
	assert.equal(existsSync(lockPath), true, "a run that completed is no run to clean up after");
	// A run that its handler recorded interrupted but that died before it gave the lock back: the lock goes too.
	setup(record({ state: "failed", reason: "interrupted", endedAt: NOW, paused: [] }), text(4242));
	await make().b.publishNow();
	assert.equal(existsSync(lockPath), false);
	// Only the queues a drain of this host pauses are resumed; a resume that fails is tried again the next minute.
	setup(record({ paused: ["pi-jobs@another-host"] }), null);
	await make().b.publishNow();
	assert.deepEqual(resumed, []);
	setup(record(), null);
	let tries = 0;
	const flaky = make({ resumeQueues: async (names) => { tries += 1; if (tries === 1) throw new Error("Valkey down"); resumed.push(...names); } });
	await flaky.b.publishNow();
	assert.deepEqual(readRunRecordFile({ deployDir: d.cwd }).paused, ["pi-jobs", "pi-jobs@host-a"], "kept for the next minute");
	await flaky.b.publishNow();
	assert.deepEqual(resumed, ["pi-jobs", "pi-jobs@host-a"]);
	assert.deepEqual(readRunRecordFile({ deployDir: d.cwd }).paused, []);
	// A paused list off its shape is no record.
	assert.equal(parseRunRecord(record({ paused: ["bull:pi-jobs"] })), null);
	assert.equal(parseRunRecord(record({ paused: ["pi-jobs", "pi-jobs"] })), null);
});

test("a second apply while a run holds the lock is refused backup-running, not setup-busy (the lab)", async () => {
	const d = deployment();
	writeRunRecordFile({ deployDir: d.cwd, record: { v: 1, id: REQ, op: "backup", backup: "2026-12-10T093000Z", by: "alice", askedAt: NOW - 5_000, manager: "systemd", unit: "pi-dispatch-backup-x", state: "running", reason: null, pid: 4242, startedAt: NOW - 4_000, endedAt: null, stoppedSec: null, facts: {} } });
	let asked = 0;
	const { b } = hostBackup(d, { alive: () => true, lock: () => (asked++, { refusal: "setup-busy" }) });
	for (const [op, input] of [["backup", { jobs: "drain", sessions: false }], ["restore", { backup: "x", jobs: "drain" }]]) {
		assert.deepEqual(await b.apply(op, input, "d".repeat(64), { id: REQ }), { state: "refused", reason: "backup-running" }, op);
	}
	assert.equal(asked, 0, "the lock is not even asked for");
});

test("the worker's host operations take the stale-aware lock, and their backup module resumes only its drain's two queues (wiring, the lab)", () => {
	// No wiring harness runs a host operation's lock, so the source is held to it: the one lock every host operation takes
	// says a gone holder as such (`setup-lock-stale`), and the bare `acquireSetupLock` is not called beside it. It says it is the
	// worker's (issue #1361), so the next worker frees one of its own; a backup's or restore's run takes its lock with no such
	// mark, since it outlives the worker.
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.ok(src.includes('lock: () => acquireSetupLockNamingStale(deployDir, { by: "worker" }),'), "the host operations' lock");
	assert.match(readFileSync(new URL("../src/backup.mjs", import.meta.url), "utf8"), /acquireSetupLock\(dir, \{ fs \}\)/, "the run's own lock has no worker's mark");
	assert.doesNotMatch(src, /\bacquireSetupLock\(/, "no bare lock beside it");
	assert.ok(src.includes("queues: [QUEUE, hostQueueName(config.workerName)],"), "the two queues a drain of this host pauses");
});

// ---- After PR 10's command fixes: the console's run, end to end ----------------------------------------------------------

test("the console's run is the command's own rules: its deadline the report's, strict folders, the record of what its ending did (after PR 10)", async () => {
	const { REPORT_DEADLINE_MS } = await import("../src/backup.mjs");
	assert.equal(BACKUP_LIMITS.deadlineMs, REPORT_DEADLINE_MS, "the worker's deadline is the command's own for a report");
	assert.ok(BACKUP_LIMITS.runMaxMs > REPORT_DEADLINE_MS, "systemd's bound stays above it");
	const d = deployment();
	// A SIGTERM during the drain: the queues it paused are resumed, the folder it made removed, the lock given back, and the
	// record says interrupted with what the ending did; while it drained, the record named the queues it had paused.
	const { EventEmitter } = await import("node:events");
	const signals = new EventEmitter();
	const lockEvents = [];
	let calls = 0;
	const seen = [];
	const live = {
		runningJobs: async () => {
			calls += 1;
			if (calls === 2) {
				seen.push(readRunRecordFile({ deployDir: d.cwd })?.paused);
				signals.emit("SIGTERM");
			}
			return [{ id: "gh-1", what: "fix" }];
		},
		pause: async () => ({ held: ["pi-jobs", "pi-jobs@host-a"], kept: [] }),
		resume: async () => {},
		facts: async () => ({}),
		heldNow: async () => new Set(),
		ready: async () => true,
	};
	const timers = [];
	const code = await runBackup([join(d.backups, "2026-12-10T093000Z"), "--drain", "--report"], cliDeps(d, [], { live: () => live, signals, setTimer: (ms) => (timers.push(ms), () => {}), lock: () => (lockEvents.push("taken"), { release: () => lockEvents.push("released") }) }));
	assert.equal(code, 1);
	assert.deepEqual(timers, [REPORT_DEADLINE_MS], "a report's run has the console's deadline when none is named");
	assert.deepEqual(seen, [["pi-jobs", "pi-jobs@host-a"]], "the record named the paused queues while it drained");
	assert.deepEqual(lockEvents, ["taken", "released"], "the handler's end gives the setup lock back");
	const record = readRunRecordFile({ deployDir: d.cwd });
	assert.deepEqual([record.state, record.reason, record.paused], ["refused", "interrupted", []], "resumed by the command itself: nothing left for the worker");
	assert.equal(record.facts.queuesResumed, 2);
	assert.equal(record.facts.folderRemoved, true);
	assert.equal(existsSync(join(d.backups, "2026-12-10T093000Z")), false);
	// A --report run holds every folder to the deployment folder's rule: one its group can write is refused.
	chmodSync(d.backups, 0o775);
	assert.equal(await runBackup([join(d.backups, "2026-12-10T093001Z"), "--yes", "--report"], cliDeps(d)), 1);
	assert.equal(readRunRecordFile({ deployDir: d.cwd }).reason, "folder-unsafe");
	chmodSync(d.backups, 0o700);
});

test("restore --check --json names the sign-in tokens that stay revoked, and a restore's doctor waits for its worker to say it is back (after PR 10)", async () => {
	const d = deployment();
	const entry = (name, role, n) => ({ name, role, sha256: String(n).repeat(64).slice(0, 64), createdAt: "2026-11-01T00:00:00.000Z" });
	put(join(d.cwd, "console-tokens.json"), `${JSON.stringify({ version: 1, generation: 1, tokens: [entry("rob", "operator", 1), entry("old-viewer", "viewer", 3)] })}\n`, OLD, 0o600);
	const id = await takeBackup(d);
	put(join(d.cwd, "console-tokens.json"), `${JSON.stringify({ version: 1, generation: 2, tokens: [entry("rob", "operator", 1)] })}\n`, NOW, 0o600);
	let out = "";
	assert.equal(await runRestore([join(d.backups, id), "--check", "--json"], cliDeps(d, [], { out: (s) => (out += s) })), 0);
	const line = JSON.parse(out.trim());
	assert.deepEqual([line.revoked, line.revokedMore], [[{ name: "old-viewer", role: "viewer" }], 0]);
	assert.equal(out.includes("3333"), false, "never a token's hash");
	const plan = await hostBackup(d).b.plan("restore", { backup: id, jobs: "drain" });
	assert.deepEqual(plan.plan.revoked, [{ name: "old-viewer", role: "viewer" }]);
	// The command's own safety refusals at the check are the plan's, the folder's as this module's own.
	for (const [reason, want] of [["tokens-unreadable", "tokens-unreadable"], ["entry-unsafe", "entry-unsafe"], ["key-path-refused", "key-path-refused"], ["manifest-changed", "manifest-changed"], ["folder-unsafe", "backup-dir-unsafe"]]) {
		const refusing = async () => ({ code: 1, stdout: `${JSON.stringify({ v: 1, ok: false, reason })}\n`, timedOut: false });
		assert.deepEqual(await hostBackup(d, { check: refusing }).b.plan("restore", { backup: id, jobs: "drain" }), { state: "refused", reason: want }, reason);
	}
	// The doctor after a restore waits, bounded, for the worker's registry row to say it started again.
	let t = NOW;
	const order = [];
	let asked = 0;
	const live = { runningJobs: async () => [], pause: async () => ({ held: [], kept: [] }), resume: async () => {}, facts: async () => ({}), heldNow: async () => new Set(), ready: async () => true, workerStartedAt: async () => (asked++ < 2 ? null : t) };
	const code = await runRestore([join(d.backups, id), "--yes"], cliDeps(d, [], { live: () => live, now: () => (t += 1000), runDoctor: async () => (order.push(`doctor after ${asked} asks`), 0) }));
	assert.equal(code, 0);
	assert.deepEqual(order, ["doctor after 3 asks"]);
	// One that never says ends the wait at its bound, and doctor runs regardless.
	const never = { ...live, workerStartedAt: async () => null };
	const notes = [];
	assert.equal(await runRestore([join(d.backups, id), "--yes"], cliDeps(d, [], { live: () => never, now: () => (t += 10_000), workerBackWaitMs: 30_000, out: (s) => notes.push(s), runDoctor: async () => 0 })), 0);
	assert.ok(notes.some((n) => /the worker did not say it started again within 30 s/.test(n)), notes.join(""));
});
