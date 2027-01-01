import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as nodeFs from "node:fs";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { test } from "node:test";
import { BACKUP_ENDING_REASONS } from "../src/setup-contract.mjs";
import { BACKUP_FORMAT, BACKUP_SAFETY_REASONS, BACKUP_STORES, MANIFEST_NAME, REPORT_DEADLINE_MS, SEAL_PINS_FILE, backupFolderProblem, collectEntries, findValkeyHost, hashFile, oneShotsFiringAgain, ownWriterProcesses, readManifest, resolveStores, runBackup, runRestore, writerProcesses } from "../src/backup.mjs";
import { creditDocument } from "../src/plan-credit-counter.mjs";
import { serviceUnitState } from "../src/service.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1322 (REQ-BACKUP-RESTORE, DES-BACKUP-RESTORE, INT-BACKUP-MANIFEST): backup and restore as commands. Every test
// runs on a temp deployment with an injected service manager, Valkey and process list: nothing here stops a real
// service, reads a real Valkey or runs docker.

const OLD = Date.UTC(2026, 10, 1, 12, 0, 0); // 2026-11-01, well before every backup below
const NOW = Date.UTC(2026, 11, 10, 9, 30, 0);

/** A deployment folder, its state outside it, and the env the service reads. */
function deployment({ sessions = false } = {}) {
	const root = tempDir("pd-backup-");
	const cwd = join(root, "deploy");
	const home = join(root, "home");
	const state = join(root, "state");
	mkdirSync(cwd, { recursive: true });
	mkdirSync(home, { recursive: true });
	const env = {
		PI_LOGS_DIR: join(state, "logs"),
		PI_SETTINGS_FILE: join(state, "settings.json"),
		PI_ARTIFACTS_DIR: join(state, "artifacts"),
		PI_RESIDENTS_DIR: join(root, "residents"),
		PI_WORKER_NAME: "host-a",
		VALKEY_URL: "redis://127.0.0.1:6532",
		...(sessions ? { PI_SESSIONS_DIR: join(state, "sessions") } : {}),
	};
	return { root, cwd, home, state, env };
}

function put(path, text, mtimeMs = OLD, mode = null) {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, text);
	if (mode !== null) chmodSync(path, mode);
	utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
}

/** The fixture's state: records with old timestamps, files the backup must leave out, and two secrets. */
function seed(d) {
	put(join(d.cwd, ".env"), "PI_JOB_IMAGE=pi-job:ci\n");
	put(join(d.cwd, "github-app-test.pem"), "-----BEGIN KEY-----\n");
	// Issue #1293's stored state: the merge identity's key beside the App's, the host's seal key (0600, as the worker
	// makes it), the upgrade record an Undo reads, and the console's seal key pins beside its tokens file.
	put(join(d.cwd, "merge-app-test.pem"), "-----BEGIN MERGE KEY-----\n");
	put(join(d.cwd, "host-seal.key"), "-----BEGIN PRIVATE KEY-----\nhost-a\n", OLD, 0o600);
	put(join(d.cwd, ".pi-dispatch-upgrade.json"), '{"v":1,"from":[],"to":[]}\n', OLD, 0o600);
	// Issue #1422: the images this machine may remove, its own alone.
	put(join(d.cwd, ".pi-dispatch-images.json"), '{"version":1,"images":{}}\n', OLD, 0o600);
	put(join(d.cwd, "console-tokens.json"), '{"version":1,"tokens":[]}\n');
	put(join(d.cwd, SEAL_PINS_FILE), '{"version":1,"pins":{"host-a":{"keyId":"0123456789abcdef","at":1}}}\n');
	// The egress files rendered from the endpoint files, which the proxy mounts; the grant helper keeps its mode.
	put(join(d.cwd, "model-endpoints.conf"), "# rendered\n");
	put(join(d.cwd, "egress-private", "endpoint-grant"), "#!/bin/sh\n", OLD, 0o755);
	put(join(d.cwd, "triggers.json"), `${JSON.stringify({ triggers: [{ on: { type: "issue", action: ["closed"], number: 40, once: true }, run: { kind: "github", flow: "deploy" } }] })}\n`);
	// Issue #1361: the flow the portfolio manager's schedule names, and the priorities a person wrote.
	put(join(d.cwd, "portfolio-manager", "skills", "portfolio-manager", "SKILL.md"), "# flow\n");
	put(join(d.cwd, "portfolio-manager", "skills", "portfolio-manager", "priorities.md"), "# Priorities\n");
	put(join(d.state, "settings.json"), '{"dailyCap":5}\n');
	put(join(d.state, "logs", "job-1.json"), '{"jobId":"job-1","outcome":"completed"}\n', OLD);
	put(join(d.state, "logs", "job-2.json"), '{"jobId":"job-2","outcome":"infra"}\n', OLD + 60_000);
	put(join(d.state, "logs", "console-audit", "2026-11.jsonl"), '{"row":1}\n');
	put(join(d.state, "logs", "job-3.json.123.abcdefabcdef.tmp"), "half");
	put(join(d.state, "logs", "sandbox-gateway-active", "4242.json"), "{}");
	put(join(d.state, "artifacts", "job-1", "manifest.json"), "{}");
	put(join(d.root, "residents", "desk", "inbox.seq"), "3\n");
	put(join(d.root, "residents", "desk", "heartbeat"), "x");
	put(join(d.state, "subscription-auth", "openai.json"), '{"secret":1}\n');
	put(join(d.state, "agent-auth", "antigravity.json"), '{"secret":2}\n');
	if (d.env.PI_SESSIONS_DIR) {
		put(join(d.state, "sessions", "a".repeat(32), "session.jsonl"), "transcript\n");
		put(join(d.state, "sessions", ".checkpoints", "b".repeat(32), "cp-1", "manifest.json"), "{}");
	}
}

/** Four writers that stop when told, unless named in `stuck`; the log is the order things happened in. */
function fakeWriters(log, { stuck = [] } = {}) {
	return ["worker", "receiver", "console", "sandbox-gateway"].map((id) => {
		let running = true;
		return {
			id,
			label: `the ${id}`,
			state: async () => ({ running: stuck.includes(id) ? true : running }),
			stop: async () => {
				log.push(`stop ${id}`);
				running = false;
				return 0;
			},
			start: async () => {
				log.push(`start ${id}`);
				running = true;
				return 0;
			},
		};
	});
}

function fakeValkey(log) {
	let running = true;
	return {
		kind: "docker",
		describe: "the test Valkey",
		volume: "pi-dispatch-valkey-data",
		image: "valkey/valkey:8.1",
		isRunning: async () => running,
		stop: async () => {
			log.push("stop valkey");
			running = false;
			return true;
		},
		start: async () => {
			log.push("start valkey");
			running = true;
			return true;
		},
		othersOnVolume: async () => [],
		archive: async (to) => {
			writeFileSync(to, "volume-bytes");
			return { ok: true };
		},
		restore: async (from) => {
			log.push(`restore valkey ${readFileSync(from, "utf8")}`);
			return { ok: true };
		},
	};
}

function fakeLive(log, { jobs = [[]], facts = { valkey: "0123456789abcdef", dollarWindows: {}, held: [] }, heldNow = new Set() } = {}) {
	let call = 0;
	return {
		runningJobs: async () => jobs[Math.min(call++, jobs.length - 1)],
		pause: async () => {
			log.push("pause");
			return { held: ["pi-jobs"], kept: [] };
		},
		resume: async (names) => log.push(`resume ${names.join(",")}`),
		facts: async () => facts,
		heldNow: async () => heldNow,
		ready: async () => true,
	};
}

/** The deps of one command run: everything injected, its output, its log and its context (`run.ctx.ending`) kept. */
function deps(d, log, over = {}) {
	const printed = { out: "", err: "" };
	const run = {
		printed,
		ctx: null,
		// A signal source of the run's own: a test emits SIGTERM on it, never on this process.
		signals: over.signals ?? new EventEmitter(),
	};
	run.deps = {
			onContext: (c) => (run.ctx = c),
			signals: run.signals,
			env: d.env,
			cwd: d.cwd,
			home: d.home,
			platform: "linux",
			now: () => NOW,
			sleep: async () => {},
			isTTY: false,
			// A question asked where none may be is answered no, so a refusal taken out fails a test instead of waiting.
			ask: async () => "n",
			stopWaitMs: 0,
			pollMs: 0,
			out: (s) => (printed.out += s),
			err: (s) => (printed.err += s),
			writers: fakeWriters(log),
			processes: async () => [],
			processCwd: async () => null,
			valkeyHost: async () => fakeValkey(log),
			live: () => fakeLive(log),
			runDoctor: async () => {
				log.push("doctor");
				return 0;
			},
			versions: () => ({ "pi-dispatch": "5.6.1", receiver: "5.6.1", console: null }),
			judgeWindows: async () => [],
			...over,
	};
	return run;
}

async function backedUp(d, over = {}) {
	const log = over.log ?? [];
	const folder = over.folder ?? join(d.root, "backup");
	const run = deps(d, log, over);
	const code = await runBackup([folder, ...(over.argv ?? [])], run.deps);
	return { code, folder, log, printed: run.printed, ending: run.ctx?.ending ?? null, manifest: code === 0 ? JSON.parse(readFileSync(join(folder, MANIFEST_NAME), "utf8")) : null };
}

test("a backup stops the writers in order, copies every store with its timestamps and checksums, and starts all in reverse", async () => {
	const d = deployment();
	seed(d);
	const { code, folder, log, printed, manifest } = await backedUp(d);
	assert.equal(code, 0, printed.err);
	assert.deepEqual(log, ["stop worker", "stop receiver", "stop console", "stop sandbox-gateway", "stop valkey", "start valkey", "start sandbox-gateway", "start console", "start receiver", "start worker"]);
	assert.equal(manifest.format, BACKUP_FORMAT);
	assert.equal(manifest.scope, "full");
	assert.equal(manifest.at, new Date(NOW).toISOString());
	assert.equal(manifest.versions["pi-dispatch"], "5.6.1");
	assert.equal(manifest.versions.triggersFile, 1);
	assert.equal(manifest.versions.valkeyImage, "valkey/valkey:8.1");
	const names = manifest.entries.map((e) => e.name);
	for (const want of ["files/env/.env", "files/run-history/job-1.json", "files/run-history/job-2.json", "files/run-history/console-audit/2026-11.jsonl", "files/settings/settings.json", "files/triggers/triggers.json", "files/forge-keys/github-app-test.pem", "files/forge-keys/merge-app-test.pem", "files/host-seal-key/host-seal.key", "files/upgrade-record/.pi-dispatch-upgrade.json", "files/console-tokens/console-tokens.json", `files/seal-pins/${SEAL_PINS_FILE}`, "files/model-endpoints-rendered/model-endpoints.conf", "files/egress-private/endpoint-grant", "files/subscription-auth/openai.json", "files/agent-auth/antigravity.json", "files/artifacts/job-1/manifest.json", "files/resident-counters/desk/inbox.seq", "valkey.tgz"]) assert.ok(names.includes(want), want);
	// Never a backup source: a record's temp file, the gateway's journal of open attachments, a resident's heartbeat.
	assert.ok(!names.some((n) => n.includes(".tmp") || n.includes("sandbox-gateway-active") || n.includes("heartbeat")), names.join(" "));
	for (const e of manifest.entries) assert.deepEqual(hashFile(join(folder, ...e.name.split("/"))), { size: e.size, sha256: e.sha256 }, e.name);
	const record = manifest.entries.find((e) => e.name === "files/run-history/job-2.json");
	assert.equal(record.mtimeMs, OLD + 60_000);
	assert.equal(statSync(join(folder, "files", "run-history", "job-2.json")).mtimeMs, OLD + 60_000);
	assert.deepEqual(manifest.secret.sort(), ["files/agent-auth/antigravity.json", "files/console-tokens/console-tokens.json", "files/env/.env", "files/forge-keys/github-app-test.pem", "files/forge-keys/merge-app-test.pem", "files/host-seal-key/host-seal.key", "files/subscription-auth/openai.json"]);
	assert.equal(manifest.entries.find((e) => e.store === "host-seal-key").mode, 0o600);
	assert.equal(manifest.entries.find((e) => e.store === "egress-private").mode, 0o755);
	assert.match(printed.out, /SECRET, keep these encrypted and never in a repository: .*files\/env\/\.env/);
	assert.equal(statSync(folder).mode & 0o777, 0o700);
});

test("backup then restore into a clean deployment keeps the run records with their times, every checksum matching, then runs doctor", async () => {
	const d = deployment();
	seed(d);
	const { code, folder, manifest } = await backedUp(d);
	assert.equal(code, 0);
	// A clean deployment elsewhere: a new folder and new state paths, nothing in either.
	const clean = deployment();
	const log = [];
	const run = deps(clean, log);
	assert.equal(await runRestore([folder, "--yes"], run.deps), 0, run.printed.err);
	assert.deepEqual(log, ["stop worker", "stop receiver", "stop console", "stop sandbox-gateway", "stop valkey", "restore valkey volume-bytes", "start valkey", "start sandbox-gateway", "start console", "start receiver", "start worker", "doctor"]);
	// Issue #1416: its lists came back by rename, which a running proxy does not see.
	assert.match(run.printed.out, /keeps the lists from before the restore until it is started again.*docker restart pi-dispatch-egress-proxy.*systemctl --user restart pi-dispatch-egress-proxy\.service/);
	const stores = resolveStores({ env: clean.env, cwd: clean.cwd, home: clean.home });
	const { entries } = collectEntries(stores);
	const back = new Map(entries.map((e) => [e.name, e]));
	for (const e of manifest.entries.filter((x) => x.store !== "valkey")) {
		const got = back.get(e.name);
		assert.ok(got, `${e.name} restored`);
		assert.deepEqual(hashFile(got.path), { size: e.size, sha256: e.sha256 }, e.name);
		assert.equal(got.mtimeMs, e.mtimeMs, `${e.name} keeps its modification time`);
	}
	assert.equal(statSync(join(clean.state, "logs", "job-1.json")).mtimeMs, OLD);
	assert.equal(readFileSync(join(clean.cwd, "portfolio-manager", "skills", "portfolio-manager", "priorities.md"), "utf8"), "# Priorities\n");
	assert.equal(readFileSync(join(clean.cwd, ".env"), "utf8"), "PI_JOB_IMAGE=pi-job:ci\n");
	assert.equal(statSync(join(clean.cwd, ".env")).mode & 0o777, statSync(join(d.cwd, ".env")).mode & 0o777);
});

test("the seal key goes back only on its own host; the upgrade record, the seal pins and the forge keys go back anywhere", async () => {
	const d = deployment();
	seed(d);
	// A key path outside the folder goes back to that path, which the backup's .env names, as a deployment names it.
	const outside = join(d.root, "keys", "github-app-moved.pem");
	put(outside, "-----BEGIN MOVED KEY-----\n");
	put(join(d.cwd, ".env"), `PI_JOB_IMAGE=pi-job:ci\nGITHUB_APP_PRIVATE_KEY_PATH=${outside}\n`);
	const { code, folder, manifest } = await backedUp(d);
	assert.equal(code, 0);
	assert.ok(manifest.secret.includes("files/forge-keys/github-app-moved.pem"), manifest.secret.join(" "));
	// The same host in a clean folder: its seal key comes back with its bytes and its 0600, so the console's pin holds.
	const same = deployment();
	const run = deps(same, []);
	assert.equal(await runRestore([folder, "--yes"], run.deps), 0, run.printed.err);
	assert.equal(readFileSync(join(same.cwd, "host-seal.key"), "utf8"), "-----BEGIN PRIVATE KEY-----\nhost-a\n");
	assert.equal(statSync(join(same.cwd, "host-seal.key")).mode & 0o777, 0o600);
	assert.equal(readFileSync(join(same.cwd, ".pi-dispatch-upgrade.json"), "utf8"), '{"v":1,"from":[],"to":[]}\n');
	assert.equal(statSync(join(same.cwd, ".pi-dispatch-upgrade.json")).mode & 0o777, 0o600);
	assert.equal(readFileSync(join(same.cwd, ".pi-dispatch-images.json"), "utf8"), '{"version":1,"images":{}}\n');
	assert.match(readFileSync(join(same.cwd, SEAL_PINS_FILE), "utf8"), /0123456789abcdef/);
	assert.equal(readFileSync(join(same.cwd, "merge-app-test.pem"), "utf8"), "-----BEGIN MERGE KEY-----\n");
	assert.equal(readFileSync(outside, "utf8"), "-----BEGIN MOVED KEY-----\n");
	assert.doesNotMatch(run.printed.out, /left out:.*host-seal/);
	// Another host: its seal key is left out and named, so two hosts never hold one key; the rest goes back.
	const other = deployment();
	other.env.PI_WORKER_NAME = "host-b";
	// The console's state moved with PI_CONSOLE_TOKENS_FILE: the pins follow the tokens file.
	other.env.PI_CONSOLE_TOKENS_FILE = join(other.root, "console", "tokens.json");
	const elsewhere = deps(other, []);
	assert.equal(await runRestore([folder, "--yes"], elsewhere.deps), 0, elsewhere.printed.err);
	assert.ok(!existsSync(join(other.cwd, "host-seal.key")), "no second host holds host-a's key");
	assert.match(elsewhere.printed.out, /left out: files\/host-seal-key\/host-seal\.key \(it is host-a's seal key, and this host is host-b: it makes its own at its next start\)/);
	assert.ok(existsSync(join(other.cwd, ".pi-dispatch-upgrade.json")));
	assert.ok(!existsSync(join(other.cwd, ".pi-dispatch-images.json")), "no second host may remove what a person ticked on host-a");
	assert.match(elsewhere.printed.out, /\.pi-dispatch-images\.json \(it is host-a's list of the images it may remove, and this host is host-b: it keeps its own\)/);
	assert.match(readFileSync(join(other.root, "console", SEAL_PINS_FILE), "utf8"), /0123456789abcdef/);
	assert.ok(existsSync(join(other.root, "console", "tokens.json")));
});

test("the seal pins' file name is the console's own", () => {
	// The worker never imports the console, so its copy of the name is held to admin/src/seal-pins.mjs here.
	const source = readFileSync(new URL("../../admin/src/seal-pins.mjs", import.meta.url), "utf8");
	assert.ok(source.includes(`export const SEAL_PINS_FILE = ${JSON.stringify(SEAL_PINS_FILE)};`));
	assert.equal(BACKUP_STORES.find((s) => s.id === "seal-pins").secret, undefined, "public key ids, no secret");
	assert.equal(BACKUP_STORES.find((s) => s.id === "host-seal-key").secret, true);
});

test("restore --check on a backup taken before a one-shot fired names it, and changes nothing", async () => {
	const d = deployment();
	seed(d);
	const { folder } = await backedUp(d);
	// The one-shot fires after the backup: the worker writes its disarm mark into the entry.
	const spent = { triggers: [{ on: { type: "issue", action: ["closed"], number: 40, once: true, disarmed: { at: "2026-12-10T10:00:00.000Z", jobId: "job-9" } }, run: { kind: "github", flow: "deploy" } }] };
	put(join(d.cwd, "triggers.json"), `${JSON.stringify(spent)}\n`, NOW);
	const log = [];
	const run = deps(d, log);
	assert.equal(await runRestore([folder, "--check"], run.deps), 0, run.printed.err);
	assert.match(run.printed.out, /one-shots that FIRE AGAIN .*trigger 1 \(issue #40, flow deploy\), spent 2026-12-10T10:00:00.000Z by job job-9/);
	assert.match(run.printed.out, /--check: nothing was changed/);
	assert.deepEqual(log, []);
	assert.deepEqual(JSON.parse(readFileSync(join(d.cwd, "triggers.json"), "utf8")), spent);
	// The same pair the other way (spent in the backup too) is no finding.
	assert.deepEqual(oneShotsFiringAgain(JSON.stringify(spent), JSON.stringify(spent)), []);
	// One that is off here stays off through the restore, and one that is off in the backup comes back off: neither fires (#1359).
	const offIn = (doc) => JSON.stringify({ ...doc, triggers: doc.triggers.map((t) => ({ ...t, off: true })) });
	const armed = { ...spent, triggers: spent.triggers.map(({ on: { disarmed: _mark, ...on }, ...rest }) => ({ ...rest, on })) };
	assert.equal(oneShotsFiringAgain(JSON.stringify(spent), JSON.stringify(armed)).length, 1);
	const named = { ...spent, triggers: spent.triggers.map((t) => ({ name: "Deploy on close", ...t })) };
	assert.match(oneShotsFiringAgain(JSON.stringify(named), JSON.stringify(armed))[0], /^trigger 1 \("Deploy on close", issue #40, flow deploy\), spent /, "by the name it has here");
	assert.deepEqual([oneShotsFiringAgain(offIn(spent), JSON.stringify(armed)), oneShotsFiringAgain(JSON.stringify(spent), offIn(armed))], [[], []]);
});

test("a restore leaves off what a person switched off since the backup, names it at the check, and puts everything else back as it was (#1359)", async () => {
	const label = (flow) => ({ on: { type: "label", any: [`pi:${flow}`] }, run: { kind: "github", flow } });
	const d = deployment();
	seed(d);
	const path = join(d.cwd, "triggers.json");
	put(path, `${JSON.stringify({ version: 21, triggers: [label("triage"), { ...label("docs"), off: true }, label("fix")] })}\n`);
	const { folder } = await backedUp(d);
	// Since: the first was named and switched off, the second switched on, and a row came before them.
	put(path, `${JSON.stringify({ version: 21, triggers: [label("ops"), { name: "Triage desk", ...label("triage"), off: true }, label("docs"), label("fix")] })}\n`, NOW);
	const checked = deps(d, []);
	assert.equal(await runRestore([folder, "--check"], checked.deps), 0, checked.printed.err);
	assert.match(checked.printed.out, /automations that STAY OFF \(off now, on in the backup; [^)]*\): label trigger #1\n/);
	const json = deps(d, []);
	assert.equal(await runRestore([folder, "--check", "--json"], json.deps), 0, json.printed.err);
	const line = JSON.parse(json.printed.out);
	assert.deepEqual([line.staysOff, line.staysOffMore], [[{ row: 1, flow: "triage", name: null }], 0]);
	assert.ok(!("offUnmatched" in line));
	// One that is off here and nowhere in the backup is said too, since the backup may hold it under another name or row.
	const here = JSON.parse(readFileSync(path, "utf8"));
	put(path, `${JSON.stringify({ ...here, triggers: [...here.triggers, { name: "Tidy", ...label("tidy"), off: true }] })}\n`, NOW);
	const more = deps(d, []);
	assert.equal(await runRestore([folder, "--check"], more.deps), 0, more.printed.err);
	assert.match(more.printed.out, /automations that are off now and could NOT BE TOLD FOR CERTAIN in the backup \([^)]*it comes back ON\): "Tidy" \(trigger #5\)\n/);
	const said = deps(d, []);
	assert.equal(await runRestore([folder, "--check", "--json"], said.deps), 0, said.printed.err);
	assert.deepEqual([JSON.parse(said.printed.out).offUnmatched, JSON.parse(said.printed.out).offUnmatchedMore], [[{ row: 5, flow: "tidy", name: "Tidy" }], 0]);
	const run = deps(d, []);
	assert.equal(await runRestore([folder, "--yes"], run.deps), 0, run.printed.err);
	assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { version: 21, triggers: [{ ...label("triage"), off: true }, { ...label("docs"), off: true }, label("fix")] });
});

test("a backup a newer release wrote is refused before anything changes", async () => {
	const d = deployment();
	seed(d);
	const { folder } = await backedUp(d);
	put(join(d.state, "settings.json"), '{"dailyCap":2}\n', NOW);
	for (const argv of [[folder, "--yes"], [folder, "--check"]]) {
		const log = [];
		const run = deps(d, log, { versions: () => ({ "pi-dispatch": "5.6.0" }) });
		assert.equal(await runRestore(argv, run.deps), 1);
		assert.match(run.printed.err, /a newer pi-dispatch wrote this backup \(5\.6\.1; this is 5\.6\.0\): upgrade this host first, then restore\. Nothing was changed/);
		assert.deepEqual(log, [], "no writer stopped, no volume touched");
	}
	assert.equal(readFileSync(join(d.state, "settings.json"), "utf8"), '{"dailyCap":2}\n');
	// A manifest format this release does not know is a newer release's too.
	const manifest = JSON.parse(readFileSync(join(folder, MANIFEST_NAME), "utf8"));
	writeFileSync(join(folder, MANIFEST_NAME), JSON.stringify({ ...manifest, format: BACKUP_FORMAT + 1 }));
	assert.match(readManifest(folder, { own: "5.6.1" }).refused, /a newer pi-dispatch wrote this backup/);
});

test("a manifest whose checksums do not match is refused before anything changes", async () => {
	const d = deployment();
	seed(d);
	const { folder } = await backedUp(d);
	// The same size, other bytes: only the sha256 tells.
	writeFileSync(join(folder, "files", "run-history", "job-1.json"), '{"jobId":"job-1","outcome":"COMPLETED"}\n');
	const log = [];
	const run = deps(d, log);
	assert.equal(await runRestore([folder, "--yes"], run.deps), 1);
	assert.match(run.printed.err, /1 entry does not match the manifest: files\/run-history\/job-1\.json \(its sha256 differs\)/);
	assert.deepEqual(log, []);
	writeFileSync(join(folder, "files", "run-history", "job-1.json"), "x");
	assert.match(readManifest(folder, { own: "5.6.1" }).refused, /job-1\.json \(size 1, the manifest says \d+\)/);
});

test("a writer that still runs after its stop refuses the backup, copies nothing and starts what it stopped again", async () => {
	const d = deployment();
	seed(d);
	const log = [];
	const { code, folder, printed } = await backedUp(d, { writers: fakeWriters(log, { stuck: ["console"] }) });
	assert.equal(code, 1);
	assert.match(printed.err, /the console still runs 0 s after its stop, so nothing was copied/);
	assert.ok(!existsSync(folder), "no folder, so no partial backup");
	assert.deepEqual(log, ["stop worker", "stop receiver", "stop console", "start console", "start receiver", "start worker"]);
});

test("a writer run by hand refuses the backup by its pid; the restore refuses the same way and changes nothing", async () => {
	const d = deployment();
	seed(d);
	const hand = async () => [{ pid: 4242, command: "node /srv/pd/worker/src/cli.mjs worker" }, { pid: 99, command: "node cli.mjs backup /b" }];
	const refused = await backedUp(d, { processes: hand });
	assert.equal(refused.code, 1);
	assert.match(refused.printed.err, /writers still run: worker \(pid 4242\)/);
	assert.ok(!existsSync(refused.folder));
	const { folder } = await backedUp(d);
	put(join(d.state, "settings.json"), '{"dailyCap":2}\n', NOW);
	const log = [];
	const run = deps(d, log, { processes: hand });
	assert.equal(await runRestore([folder, "--yes"], run.deps), 1);
	assert.match(run.printed.err, /writers still run: worker \(pid 4242\).* Nothing was changed/);
	assert.ok(!log.includes("restore valkey volume-bytes"));
	assert.equal(readFileSync(join(d.state, "settings.json"), "utf8"), '{"dailyCap":2}\n');
});

test("a writer this command may not stop (a system unit) refuses the backup before anything stops", async () => {
	const d = deployment();
	seed(d);
	const log = [];
	const writers = fakeWriters(log);
	writers[2] = { ...writers[2], state: async () => ({ running: true, cannot: "a system unit runs it (pi-dispatch-console.service), and this command never runs a root command" }) };
	const { code, folder, printed } = await backedUp(d, { writers });
	assert.equal(code, 1);
	assert.match(printed.err, /the console: a system unit runs it \(pi-dispatch-console\.service\).*Nothing was copied/);
	assert.ok(!existsSync(folder));
	assert.deepEqual(log, ["stop worker", "stop receiver", "start receiver", "start worker"]);
	// A service manager that cannot be asked is never taken as stopped: the backup refuses there too.
	const unread = [];
	const blind = fakeWriters(unread);
	blind[1] = { ...blind[1], state: async () => ({ running: null }) };
	const refused = await backedUp(d, { writers: blind });
	assert.equal(refused.code, 1);
	assert.match(refused.printed.err, /whether the receiver runs could not be read from its service manager, so nothing was copied/);
	assert.ok(!existsSync(refused.folder));
	assert.deepEqual(unread, ["stop worker", "start worker"]);
});

test("a manifest naming a path outside its folder is refused", async () => {
	const d = deployment();
	seed(d);
	const { folder, manifest } = await backedUp(d);
	for (const name of ["files/run-history/../../../escape.json", "/etc/passwd", "files/x", "settings.json"]) {
		writeFileSync(join(folder, MANIFEST_NAME), JSON.stringify({ ...manifest, entries: [...manifest.entries, { ...manifest.entries[0], name }] }));
		assert.match(readManifest(folder, { own: "5.6.1" }).refused ?? "", /names 1 archive path\(s\) outside its folder/, name);
	}
});

test("running jobs are listed and, with no terminal to ask, refuse unless --yes or --drain", async () => {
	const d = deployment();
	seed(d);
	const jobs = [{ id: "77", what: "github, acme/web#3, flow fix" }];
	const log = [];
	const refused = await backedUp(d, { live: () => fakeLive(log, { jobs: [jobs] }) });
	assert.equal(refused.code, 1);
	assert.match(refused.printed.out, /1 job\(s\) run on this host now: 77 \(github, acme\/web#3, flow fix\)/);
	assert.match(refused.printed.err, /nothing was stopped: there is no terminal to ask whether to interrupt them\. Pass --drain .* or --yes/);
	assert.deepEqual(log, []);
	assert.ok(!existsSync(refused.folder));
	// A person who says no on a terminal is a refusal too, and yes goes on.
	const no = await backedUp(d, { isTTY: true, ask: async () => "n", live: () => fakeLive([], { jobs: [jobs] }) });
	assert.equal(no.code, 1);
	const yes = await backedUp(deployment(), { argv: ["--yes"], live: () => fakeLive([], { jobs: [jobs] }) });
	assert.equal(yes.code, 0, yes.printed.err);
	// --drain pauses this host's queues, waits for the jobs and resumes the queues it paused after the start.
	const dl = [];
	const drained = await backedUp(deployment(), { argv: ["--drain"], writers: fakeWriters(dl), valkeyHost: async () => ({ none: "test" }), live: () => fakeLive(dl, { jobs: [jobs, jobs, []] }) });
	assert.equal(drained.code, 0, drained.printed.err);
	// Valkey first where it was stopped (none here), then the queues the drain paused, then the writers in reverse.
	assert.deepEqual(dl, ["pause", "stop worker", "stop receiver", "stop console", "stop sandbox-gateway", "resume pi-jobs", "start sandbox-gateway", "start console", "start receiver", "start worker"]);
	assert.equal(drained.manifest.scope, "files-only");
});

test("issue #1567: a job that only waits in a paused sandbox is no running job: it is said, never asked about and never waited for, and one that goes on meanwhile is", async () => {
	const waits = { id: "78", what: "github, acme/web#4, flow fix", waits: true };
	const works = { ...waits, waits: undefined };
	const run = async (argv, jobs) => {
		let at = NOW;
		return backedUp(deployment(), { argv, now: () => at, sleep: async (ms) => void (at += ms), live: () => fakeLive([], { jobs }) });
	};
	const plain = await run([], [[waits]]);
	assert.equal(plain.code, 0, plain.printed.err);
	assert.match(plain.printed.out, /note: 1 job\(s\) wait in a paused sandbox for an answer\. Stopping the worker closes them; their questions stay open/);
	assert.doesNotMatch(plain.printed.out, /run on this host now/);
	const drained = await run(["--drain", "--drain-timeout", "4"], [[waits]]);
	assert.equal(drained.code, 0, drained.printed.err);
	assert.doesNotMatch(drained.printed.out, /running, waiting/);
	const wakes = await run(["--drain", "--drain-timeout", "4"], [[waits], [waits], [works], []]);
	assert.equal(wakes.code, 0, wakes.printed.err);
	assert.match(wakes.printed.out, /1 running, waiting/, "looked at once more, since it may have been about to go on");
	const works2 = await run(["--drain", "--drain-timeout", "4"], [[works]]);
	assert.equal(works2.code, 1);
	assert.match(works2.printed.err, /the drain timed out after 4 s/);
});

test("sessions and checkpoints are copied only with --with-sessions", async () => {
	const d = deployment({ sessions: true });
	seed(d);
	const without = await backedUp(d);
	assert.ok(!without.manifest.entries.some((e) => e.store === "sessions" || e.store === "checkpoints" || e.name.includes("transcript")));
	assert.equal(without.manifest.withSessions, false);
	const d2 = deployment({ sessions: true });
	seed(d2);
	const withIt = await backedUp(d2, { argv: ["--with-sessions"] });
	const names = withIt.manifest.entries.map((e) => e.name);
	assert.ok(names.includes(`files/sessions/${"a".repeat(32)}/session.jsonl`), names.join(" "));
	assert.ok(names.includes(`files/checkpoints/${"b".repeat(32)}/cp-1/manifest.json`), names.join(" "));
	// The checkpoints live inside the session store, and are copied once, as their own store.
	assert.ok(!names.some((n) => n.startsWith("files/sessions/.checkpoints")), names.join(" "));
});

test("a restore keeps a run record newer than the backup, and --check lists it, the held jobs that come back and the windows", async () => {
	const d = deployment();
	seed(d);
	const facts = { valkey: "0123456789abcdef", dollarWindows: { "budget:usd:2026-12-10": "1500000" }, held: [{ id: "h1", target: "acme/web#7", label: "waits for CI" }, { id: "h2", target: "acme/web#8", label: null }] };
	const { folder } = await backedUp(d, { live: () => fakeLive([], { facts }) });
	put(join(d.state, "logs", "job-1.json"), '{"jobId":"job-1","outcome":"completed","newer":true}\n', NOW + 3_600_000);
	let asked = null;
	const judgeWindows = async (args) => {
		asked = await args.seams.readDollarCounters({ keys: ["budget:usd:2026-12-10", "budget:usd:w:2026-12-07"] });
		return [{ id: "dollars.window-reset", label: "today's (budget:usd:2026-12-10) holds $1.50 while this host's own run records settled $4.00 into it" }];
	};
	const log = [];
	const check = deps(d, log, { judgeWindows, live: () => fakeLive(log, { heldNow: new Set(["h2"]) }) });
	assert.equal(await runRestore([folder, "--check"], check.deps), 0, check.printed.err);
	assert.deepEqual(asked, ["1500000", null], "the backup's counters, an absent key as absent");
	assert.match(check.printed.out, /spend windows that UNDER-COUNT once the backup's counters are back: today's/);
	assert.match(check.printed.out, /held jobs that COME BACK \(held in the backup, not held now\): h1 \(acme\/web#7, waits for CI\)\n/);
	assert.match(check.printed.out, /run records newer than the backup, kept as they are: 1 \(job-1\)/);
	const run = deps(d, [], { judgeWindows });
	assert.equal(await runRestore([folder, "--yes"], run.deps), 0, run.printed.err);
	assert.match(readFileSync(join(d.state, "logs", "job-1.json"), "utf8"), /"newer":true/);
	assert.equal(readFileSync(join(d.state, "logs", "job-2.json"), "utf8"), '{"jobId":"job-2","outcome":"infra"}\n');
	assert.match(run.printed.out, /kept 1 run record\(s\) newer than the backup/);
});

test("a restore that puts Valkey back marks it for the councils before a worker starts, whatever comes of the rest, and --files-only and --check mark nothing (issue #1241)", async () => {
	const d = deployment();
	seed(d);
	const seen = join(d.state, "logs", "councils", "seen.json");
	put(seen, '{"n":40}\n');
	const { folder, manifest } = await backedUp(d);
	assert.ok(!manifest.entries.some((e) => e.name.includes("councils/seen.json")), "what this host saw of Valkey is no part of a backup: it says which of the two is the older");
	for (const argv of [["--check"], ["--yes", "--files-only"]]) {
		assert.equal(await runRestore([folder, ...argv], deps(d, []).deps), 0);
		assert.equal(readFileSync(seen, "utf8"), '{"n":40}\n', argv.join(" "));
	}
	const log = [];
	let atStart = null;
	const writers = fakeWriters(log).map((w) => ({ ...w, start: async () => { atStart ??= readFileSync(seen, "utf8"); return w.start(); } }));
	assert.equal(await runRestore([folder, "--yes"], deps(d, log, { writers }).deps), 0);
	assert.deepEqual([JSON.parse(atStart), JSON.parse(readFileSync(seen, "utf8"))], [{ restored: true }, { restored: true }], "there before the first writer started");
	// Half a volume is an older one as well, and nothing after it went back.
	put(seen, '{"n":41}\n');
	const broken = { ...fakeValkey([]), restore: async () => ({ ok: false, why: "tar" }) };
	assert.notEqual(await runRestore([folder, "--yes"], deps(d, [], { valkeyHost: async () => broken }).deps), 0);
	assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), { restored: true });
});

test("a restore closes the credit of a plan until a person sets its count, wherever the later count is not here to be believed (issue #1606)", async () => {
	const count = (id, more = {}) => ({ v: 1, id, host: "host-a", epoch: 0, seq: 5, at: OLD, cycles: [{ start: OLD - 1, end: OLD + 1_000, spent: 4_000_000, late: null, holds: { h: 2_000_000 } }], settled: [], closed: null, ...more });
	const text = (doc) => JSON.stringify({ generation: doc.seq, count: doc, version: 1, id: doc.id });
	const made = async () => {
		const d = deployment();
		seed(d);
		const file = (id) => join(d.state, "subscription-auth", "plan-credit", `${id}.json`);
		put(file("claude-a"), text(count("claude-a")), OLD, 0o600);
		put(join(d.cwd, "auth-connections.json"), JSON.stringify({ version: 2, connections: [{ id: "claude-a", ownerHost: "host-a", credit: {} }, { id: "claude-b", ownerHost: "host-a", credit: {} }, { id: "claude-c", ownerHost: "host-b", credit: {} }, { id: "claude-d", ownerHost: "host-a" }] }));
		d.env.PI_AUTH_CONNECTIONS_FILE = join(d.cwd, "auth-connections.json");
		const { folder } = await backedUp(d);
		const read = (id) => JSON.parse(readFileSync(file(id), "utf8")).count;
		return { d, folder, file, read };
	};
	const closed = (doc, at = NOW) => assert.deepEqual([doc.closed?.why, doc.epoch >= Math.floor(at / 1000), creditDocument(doc) !== null], ["count-unknown", true, true]);
	const all = await made();
	put(all.file("claude-a"), text(count("claude-a", { seq: 9, cycles: [{ ...count("x").cycles[0], spent: 9_000_000, holds: {} }] })), OLD, 0o600);
	const check = deps(all.d, []);
	assert.equal(await runRestore([all.folder, "--check"], check.deps), 0);
	assert.match(check.printed.out, /included credit of a plan that CLOSES until you say what was spent of it .*auth credit-count <login> --spent <amount>.*: claude-a\n/);
	assert.equal(all.read("claude-a").closed, null, "a look changes nothing");
	// The files alone: Valkey keeps its count, and so does the journal that is here, which is the later one.
	const files = deps(all.d, []);
	assert.equal(await runRestore([all.folder, "--yes", "--files-only"], files.deps), 0, files.printed.err);
	assert.doesNotMatch(files.printed.out, /credit of a plan that CLOSES/);
	assert.deepEqual([all.read("claude-a").seq, all.read("claude-a").closed], [9, null]);
	let atStart = null;
	const writers = fakeWriters([]).map((w) => ({ ...w, start: async () => { atStart ??= all.read("claude-a").closed?.why; return w.start(); } }));
	assert.equal(await runRestore([all.folder, "--yes"], deps(all.d, [], { writers }).deps), 0);
	closed(all.read("claude-a"));
	assert.deepEqual([atStart, all.read("claude-a").seq, all.read("claude-a").cycles[0].spent], ["count-unknown", 10, 9_000_000], "before a worker starts, and what was counted is kept for a person to see");
	closed(all.read("claude-b"));
	for (const other of ["claude-c", "claude-d"]) assert.equal(existsSync(all.file(other)), false, "another host's, and one without a credit");
	// A machine that has nothing yet: whether its Valkey has the later count is not known here.
	const fresh = await made();
	rmSync(join(fresh.d.state, "subscription-auth"), { recursive: true });
	assert.equal(await runRestore([fresh.folder, "--yes", "--files-only"], deps(fresh.d, []).deps), 0);
	closed(fresh.read("claude-a"));
	// The volume went back only half, and no file after it: the journal that is here keeps its higher count.
	const half = await made();
	put(half.file("claude-a"), text(count("claude-a", { seq: 9 })), OLD, 0o600);
	assert.notEqual(await runRestore([half.folder, "--yes"], deps(half.d, [], { valkeyHost: async () => ({ ...fakeValkey([]), restore: async () => ({ ok: false, why: "tar" }) }) }).deps), 0);
	assert.deepEqual([half.read("claude-a").seq, half.read("claude-a").closed], [9, null]);
	// One that is here and damaged says nothing.
	const odd = await made();
	put(odd.file("claude-a"), "{", OLD, 0o600);
	assert.equal(await runRestore([odd.folder, "--yes", "--files-only"], deps(odd.d, []).deps), 0);
	closed(odd.read("claude-a"));
	// One that cannot be written is said, and the restore is no success.
	const shut = await made();
	rmSync(join(shut.d.state, "subscription-auth"), { recursive: true });
	put(join(shut.d.state, "subscription-auth", "plan-credit"), "x", OLD, 0o600);
	const { folder } = await backedUp(shut.d, { folder: join(shut.d.root, "second") });
	const said = deps(shut.d, []);
	assert.equal(await runRestore([folder, "--yes"], said.deps), 1);
	assert.match(said.printed.err, /the credit of a plan could not be closed .*auth credit-count <login> --spent <amount>/);
});

test("a restore without a terminal or --yes is refused, and one whose volume has no Valkey here asks for --files-only", async () => {
	const d = deployment();
	seed(d);
	const { folder } = await backedUp(d);
	const log = [];
	const noTty = deps(d, log);
	assert.equal(await runRestore([folder], noTty.deps), 1);
	assert.match(noTty.printed.err, /there is no terminal to confirm the restore/);
	const none = deps(d, log, { valkeyHost: async () => ({ none: "no Valkey container of this deployment runs on this host" }) });
	assert.equal(await runRestore([folder, "--yes"], none.deps), 1);
	assert.match(none.printed.err, /the backup holds a Valkey volume, and no Valkey container .* pass --files-only/);
	assert.deepEqual(log, []);
	const filesOnly = deps(d, log, { valkeyHost: async () => ({ none: "x" }) });
	assert.equal(await runRestore([folder, "--yes", "--files-only"], filesOnly.deps), 0, filesOnly.printed.err);
	assert.ok(!log.some((l) => l.includes("valkey")));
});

test("a backup makes its own new folder, 0700, refusing any that exists (an empty one too), and never one inside a store", async () => {
	const d = deployment();
	seed(d);
	const log = [];
	put(join(d.root, "used", "x"), "x");
	mkdirSync(join(d.root, "empty"));
	for (const taken of ["used", "empty"]) {
		const busy = deps(d, log);
		assert.equal(await runBackup([join(d.root, taken)], busy.deps), 1);
		assert.match(busy.printed.err, /already exists: a backup makes a new folder of its own \(0700\), even where an empty one is there/);
		assert.equal(busy.ctx.ending.reason, "folder-exists");
	}
	// A folder that appears between the look and the make (another account racing the run) is refused by the make itself,
	// which is exclusive: the look is only the early word.
	const raced = join(d.root, "raced");
	mkdirSync(raced);
	let looked = false;
	const racing = { ...nodeFs, lstatSync: (path, ...rest) => (path === raced && !looked ? ((looked = true), nodeFs.lstatSync(join(d.root, "absent-on-purpose"), ...rest)) : nodeFs.lstatSync(path, ...rest)) };
	const race = deps(d, log, { fs: racing });
	assert.equal(await runBackup([raced], race.deps), 1);
	assert.match(race.printed.err, /already exists: a backup makes a new folder of its own\. Nothing was stopped/);
	assert.equal(race.ctx.ending.reason, "folder-exists");
	const made = await backedUp(d, { folder: join(d.root, "new", "b1") });
	assert.equal(made.code, 0, made.printed.err);
	assert.equal(statSync(made.folder).mode & 0o777, 0o700);
	assert.deepEqual(made.ending, { state: "completed", reason: null });
	const inside = deps(d, log);
	assert.equal(await runBackup([join(d.state, "logs", "backup")], inside.deps), 1);
	assert.match(inside.printed.err, /overlaps a store it copies: run-history/);
	assert.deepEqual(log, []);
});

test("a writer of another deployment folder is left running, and one whose folder cannot be told counts as this one's", async () => {
	const d = deployment();
	const found = [{ pid: 1, writer: "worker" }, { pid: 2, writer: "worker" }, { pid: 3, writer: "worker" }, { pid: 4, writer: "console", deployment: d.cwd }, { pid: 5, writer: "console", deployment: "/srv/other" }];
	const cwds = { 1: d.cwd, 2: "/srv/other", 3: null, 4: "/", 5: "/srv/other" };
	const { ours, others } = await ownWriterProcesses(found, { cwd: d.cwd, cwdOf: async (pid) => cwds[pid] });
	assert.deepEqual(ours.map((p) => p.pid), [1, 3, 4]);
	assert.deepEqual(others.map((p) => p.pid), [2, 5]);
	// Wired: the other folder's worker is named and left, this folder's refuses.
	const seeded = deployment();
	seed(seeded);
	const run = await backedUp(seeded, { processes: async () => [{ pid: 7, command: "node /x/cli.mjs worker" }], processCwd: async () => "/srv/other" });
	assert.equal(run.code, 0, run.printed.err);
	assert.match(run.printed.out, /note: left running, another deployment folder's: worker \(pid 7\)/);
});

test("writerProcesses names the four writers, a hand-run one too, and never this process", () => {
	const listing = [
		{ pid: 10, command: "/usr/bin/node /opt/pd/node_modules/@edgehero/pi-dispatch/src/cli.mjs worker" },
		{ pid: 11, command: "/bin/sh /opt/pd/deploy/worker-env-wrapper.sh /usr/bin/node /x/cli.mjs worker" },
		{ pid: 12, command: "node /x/receiver/src/start.mjs" },
		{ pid: 13, command: "/usr/bin/node /x/dist/console.mjs serve --deployment /srv/pd" },
		{ pid: 14, command: "node /usr/lib/node_modules/@edgehero/pi-dispatch-sandbox-gateway/dist/cli.mjs --config g.json" },
		{ pid: 15, command: "node /x/cli.mjs workers" },
		{ pid: 16, command: "node /x/cli.mjs backup /b" },
		{ pid: 17, command: "node /x/cli.mjs worker" },
	];
	assert.deepEqual(writerProcesses(listing, 17), [
		{ pid: 10, writer: "worker" },
		{ pid: 11, writer: "worker" },
		{ pid: 12, writer: "receiver" },
		{ pid: 13, writer: "console", deployment: "/srv/pd" },
		{ pid: 14, writer: "sandbox gateway" },
	]);
});

/** A spawn that answers each command from `answers(cmd, args)`: `{ code, stdout, stderr }`. */
function fakeSpawn(answers, calls = []) {
	return (cmd, args) => {
		calls.push([cmd, ...args].join(" "));
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		const a = answers(cmd, args) ?? { code: 1, stderr: "Error: No such container" };
		setImmediate(() => {
			if (a.stdout) child.stdout.emit("data", a.stdout);
			if (a.stderr) child.stderr.emit("data", a.stderr);
			child.emit("close", a.code);
		});
		return child;
	};
}

test("findValkeyHost finds this deployment's container and its volume, and leaves another deployment's alone", async () => {
	const d = deployment();
	const ours = { Name: "/pi-dispatch-valkey", Config: { Image: "valkey/valkey:8.1", Labels: { "com.pi-dispatch.deployment": d.cwd } }, Mounts: [{ Type: "volume", Name: "pi-dispatch-valkey-data", Destination: "/data" }] };
	const theirs = { ...ours, Config: { ...ours.Config, Labels: { "com.pi-dispatch.deployment": "/srv/other" } } };
	const inspect = (info) => (cmd, args) => (args[0] === "container" && args[2] === "pi-dispatch-valkey" ? { code: 0, stdout: JSON.stringify([info]) } : { code: 1, stderr: "Error: No such object" });
	const host = await findValkeyHost({ env: d.env, cwd: d.cwd, home: d.home, spawn: fakeSpawn(inspect(ours)), realpath: (p) => p });
	assert.equal(host.kind, "docker");
	assert.equal(host.volume, "pi-dispatch-valkey-data");
	assert.equal(host.image, "valkey/valkey:8.1");
	const other = await findValkeyHost({ env: d.env, cwd: d.cwd, home: d.home, spawn: fakeSpawn(inspect(theirs)), realpath: (p) => p });
	assert.equal(other.none, "no Valkey container of this deployment runs on this host");
	const remote = await findValkeyHost({ env: { ...d.env, VALKEY_URL: "redis://queue.lan:6379" }, cwd: d.cwd, home: d.home, spawn: fakeSpawn(() => null) });
	assert.match(remote.none, /VALKEY_URL names queue\.lan, so this host keeps files only/);
	put(join(d.home, ".config", "containers", "systemd", "pi-dispatch-valkey.container"), "[Container]\nImage=docker.io/valkey/valkey:8.1\n");
	const podman = await findValkeyHost({ env: d.env, cwd: d.cwd, home: d.home, spawn: fakeSpawn(() => null) });
	assert.equal(podman.kind, "podman");
	assert.equal(podman.image, "docker.io/valkey/valkey:8.1");
	const calls = [];
	await podman.stop();
	await findValkeyHost({ env: d.env, cwd: d.cwd, home: d.home, spawn: fakeSpawn(() => ({ code: 0 }), calls) }).then((h) => h.stop());
	assert.deepEqual(calls, ["systemctl --user stop pi-dispatch-valkey.service"]);
});

test("serviceUnitState reads systemd's and launchd's answer, and a running system unit as one this command may not stop", async () => {
	const d = deployment();
	put(join(d.home, ".config", "systemd", "user", "pi-dispatch-worker.service"), "[Unit]\n");
	const linux = (state) => fakeSpawn((cmd, args) => (cmd === "systemctl" ? { code: 0, stdout: `ActiveState=${state}\n` } : null));
	assert.deepEqual(await serviceUnitState({ which: "worker", platform: "linux", home: d.home, spawn: linux("active") }), { which: "worker", name: "pi-dispatch-worker.service", system: false, installed: true, running: true });
	assert.equal((await serviceUnitState({ which: "worker", platform: "linux", home: d.home, spawn: linux("inactive") })).running, false);
	assert.equal((await serviceUnitState({ which: "worker", platform: "linux", home: d.home, spawn: linux("deactivating") })).running, true);
	assert.equal((await serviceUnitState({ which: "receiver", platform: "linux", home: d.home, spawn: linux("active") })).installed, false);
	const etc = { existsSync: (p) => p === "/etc/systemd/system/worker.service" || existsSync(p) };
	assert.equal((await serviceUnitState({ which: "worker", platform: "linux", home: d.home, spawn: linux("active"), fs: etc })).system, "worker.service");
	assert.equal((await serviceUnitState({ which: "worker", platform: "linux", home: d.home, spawn: linux("inactive"), fs: etc })).system, false);
	put(join(d.home, "Library", "LaunchAgents", "com.pi-dispatch.console.plist"), "<plist/>");
	const mac = (stdout, code = 0) => fakeSpawn((cmd) => (cmd === "launchctl" ? { code, stdout } : null));
	assert.equal((await serviceUnitState({ which: "console", platform: "darwin", home: d.home, euid: 501, spawn: mac("\tstate = running\n\tpid = 812\n") })).running, true);
	assert.equal((await serviceUnitState({ which: "console", platform: "darwin", home: d.home, euid: 501, spawn: mac("\tstate = not running\n") })).running, false);
	assert.equal((await serviceUnitState({ which: "console", platform: "darwin", home: d.home, euid: 501, spawn: mac("", 113) })).running, false);
	// Windows: nssm installs every service, so no nssm is no service; one nssm knows is read off its status.
	const none = await serviceUnitState({ which: "worker", platform: "win32", home: d.home, spawn: () => { throw new Error("spawn nssm ENOENT"); } });
	assert.deepEqual([none.installed, none.running], [false, false]);
	const win = (stdout) => fakeSpawn((cmd) => (cmd === "nssm" ? { code: 0, stdout } : null));
	assert.equal((await serviceUnitState({ which: "worker", platform: "win32", home: d.home, spawn: win("SERVICE_RUNNING\r\n") })).running, true);
	assert.equal((await serviceUnitState({ which: "worker", platform: "win32", home: d.home, spawn: win("SERVICE_STOPPED\r\n") })).running, false);
});

// ---------------------------------------------------------------------------------------------------------------------
// The security review of #1293 PR 11 (issue #1322): what a restore trusts, the backup folder, and a run stopped part way.
// ---------------------------------------------------------------------------------------------------------------------

const sha256Of = (text) => createHash("sha256").update(text).digest("hex");
/** The same bytes count, other content: only a checksum tells them apart. */
const sameSize = (text) => text.replace(/[a-z]/, (c) => (c === "z" ? "y" : String.fromCharCode(c.charCodeAt(0) + 1)));

test("every closed reason the commands write is one BACKUP_SAFETY_REASONS lists, and the console's run deadline is 5 h 45 min", () => {
	assert.equal(REPORT_DEADLINE_MS, 20_700_000);
	const source = readFileSync(new URL("../src/backup.mjs", import.meta.url), "utf8");
	// On a line that refuses or names a reason, every double-quoted word that is neither compared with nor a fallback
	// (`?? "error"`) is a reason or a state: messages are template literals.
	const lines = source.split("\n").filter((l) => /refuse\(ctx|why = "|reason: "|reason = "/.test(l));
	const written = new Set(lines.flatMap((l) => [...l.matchAll(/(?<!(?:[=!]==|\?\?) )"([a-z]{3,}(?:-[a-z]+)*)"/g)].map((m) => m[1])));
	// A state word (`refused`, `failed`, `completed`) beside a reason is not one.
	// Issue #1293 (PR 11): the console's run records every refusal's reason, so the older refusals' own reasons
	// (`BACKUP_ENDING_REASONS`, the record's closed list) are written too.
	for (const r of written) if (!["usage", "doctor-failed", "refused", "failed", "completed"].includes(r)) assert.ok(BACKUP_ENDING_REASONS.includes(r), r);
	// And every safety reason is one the console's run record takes and says (`BACKUP_ENDING_REASONS`, its words).
	for (const r of BACKUP_SAFETY_REASONS) assert.ok(BACKUP_ENDING_REASONS.includes(r), r);
	for (const r of ["folder-exists", "folder-unsafe", "entry-unsafe", "manifest-changed", "entry-changed", "key-path-refused", "tokens-unreadable", "interrupted"]) assert.ok(written.has(r), `${r} is written somewhere`);
});

test("a source in the backup that is a link, or not a regular file, is refused before anything changes, even with matching bytes", async () => {
	const d = deployment();
	seed(d);
	const { folder } = await backedUp(d);
	// The very same bytes behind a link: the checksum alone would pass it.
	const settings = join(folder, "files", "settings", "settings.json");
	const elsewhere = join(d.root, "elsewhere.json");
	writeFileSync(elsewhere, readFileSync(settings));
	nodeFs.rmSync(settings);
	symlinkSync(elsewhere, settings);
	for (const argv of [[folder, "--check"], [folder, "--yes"]]) {
		const log = [];
		const run = deps(d, log);
		assert.equal(await runRestore(argv, run.deps), 1);
		assert.match(run.printed.err, /settings\.json is a symbolic link.*never reads through a link/);
		assert.deepEqual(run.ctx.ending, { state: "refused", reason: "entry-unsafe" });
		assert.deepEqual(log, []);
	}
	assert.match(readManifest(folder, { own: "5.6.1" }).refused, /is a symbolic link/);
});

test("a restore re-reads the manifest before its first write: one changed during the drain, or not the expected one, changes nothing", async () => {
	const d = deployment();
	seed(d);
	const { folder } = await backedUp(d);
	const text = readFileSync(join(folder, MANIFEST_NAME), "utf8");
	const digest = sha256Of(text);
	put(join(d.state, "settings.json"), '{"dailyCap":2}\n', NOW);
	// Swapped while the writers stop (the drain's minutes, in life): refused before the volume or any file is touched.
	const log = [];
	const writers = fakeWriters(log);
	const stop = writers[0].stop;
	writers[0].stop = async () => {
		writeFileSync(join(folder, MANIFEST_NAME), `${text} `);
		return stop();
	};
	const swapped = deps(d, log, { writers });
	assert.equal(await runRestore([folder, "--yes"], swapped.deps), 1);
	assert.match(swapped.printed.err, /manifest\.json changed since it was checked .*so nothing was put back/);
	assert.equal(swapped.ctx.ending.reason, "manifest-changed");
	assert.equal(swapped.ctx.ending.state, "refused");
	assert.ok(!log.some((l) => l.startsWith("restore valkey")), log.join(", "));
	assert.ok(log.includes("start worker"), "every writer started again");
	assert.equal(readFileSync(join(d.state, "settings.json"), "utf8"), '{"dailyCap":2}\n');
	writeFileSync(join(folder, MANIFEST_NAME), text);
	// --expect-manifest: the console's digest, checked at once (both runs) and again before the first write.
	for (const argv of [["--check"], ["--yes"]]) {
		const wrong = deps(d, []);
		assert.equal(await runRestore([folder, ...argv, "--expect-manifest", "0".repeat(64)], wrong.deps), 1);
		assert.match(wrong.printed.err, /is not the manifest expected/);
		assert.equal(wrong.ctx.ending.reason, "manifest-changed");
	}
	const bad = deps(d, []);
	assert.equal(await runRestore([folder, "--check", "--expect-manifest", "ABC"], bad.deps), 2);
	const right = deps(d, []);
	assert.equal(await runRestore([folder, "--yes", "--expect-manifest", digest], right.deps), 0, right.printed.err);
	assert.equal(readFileSync(join(d.state, "settings.json"), "utf8"), '{"dailyCap":5}\n');
});

test("each file put back is hashed as it is copied: one changed after the check is never renamed into place, and nothing after it is put back", async () => {
	const d = deployment();
	seed(d);
	const { folder, manifest } = await backedUp(d);
	put(join(d.state, "settings.json"), '{"dailyCap":2}\n', NOW);
	// The swap lands after the manifest's second read (Valkey's stop, here), the same size: only the copy's own hash tells.
	const log = [];
	const valkey = fakeValkey(log);
	const stop = valkey.stop;
	valkey.stop = async () => {
		const at = join(folder, "files", "settings", "settings.json");
		writeFileSync(at, sameSize(readFileSync(at, "utf8")));
		return stop();
	};
	const run = deps(d, log, { valkeyHost: async () => valkey });
	assert.equal(await runRestore([folder, "--yes"], run.deps), 1);
	assert.match(run.printed.err, /settings\.json is not what the manifest says \(its sha256 differs\) since it was checked, so nothing more was put back \(\d+ file\(s\) were\)/);
	assert.deepEqual([run.ctx.ending.state, run.ctx.ending.reason], ["failed", "entry-changed"]);
	assert.equal(readFileSync(join(d.state, "settings.json"), "utf8"), '{"dailyCap":2}\n', "the changed file is not put back");
	assert.ok(!nodeFs.readdirSync(d.state).some((n) => n.endsWith(".tmp")), "and its temp file is gone");
	const after = manifest.entries.findIndex((e) => e.store === "settings");
	assert.ok(after > 0);
	assert.ok(log.includes("start worker") && !log.includes("doctor"), log.join(", "));
	// The volume's archive the same way: hashed through the very descriptor tar is then given, so a changed one never reaches
	// tar, and nothing is put back.
	const fresh = deployment();
	seed(fresh);
	const again = await backedUp(fresh);
	const vlog = [];
	const v = fakeValkey(vlog);
	const vstop = v.stop;
	v.stop = async () => {
		writeFileSync(join(again.folder, "valkey.tgz"), sameSize("volume-bytes"));
		return vstop();
	};
	const changed = deps(fresh, vlog, { valkeyHost: async () => v });
	assert.equal(await runRestore([again.folder, "--yes"], changed.deps), 1);
	assert.match(changed.printed.err, /valkey\.tgz is not what the manifest says since it was checked, so nothing was put back/);
	assert.deepEqual([changed.ctx.ending.state, changed.ctx.ending.reason], ["refused", "entry-changed"]);
	assert.ok(!vlog.some((l) => l.startsWith("restore valkey")), vlog.join(", "));
	assert.ok(vlog.includes("start valkey") && vlog.includes("start worker"));
});

test("a forge key goes back only as a *.pem of the folder or where a .env names a key path; any other path in the manifest refuses", async () => {
	const d = deployment();
	seed(d);
	const { folder } = await backedUp(d);
	const manifest = JSON.parse(readFileSync(join(folder, MANIFEST_NAME), "utf8"));
	const key = manifest.entries.find((e) => e.name === "files/forge-keys/github-app-test.pem");
	for (const path of [join(d.root, "home", ".ssh", "authorized_keys"), "/etc/cron.d/x", join(d.cwd, ".env"), join(d.cwd, "sub", "x.pem"), "relative.pem"]) {
		writeFileSync(join(folder, MANIFEST_NAME), JSON.stringify({ ...manifest, entries: manifest.entries.map((e) => (e === key ? { ...e, path } : e)) }));
		for (const argv of [["--check"], ["--yes"]]) {
			const log = [];
			const run = deps(d, log);
			assert.equal(await runRestore([folder, ...argv], run.deps), 1, path);
			assert.match(run.printed.err, /would put forge key\(s\) back where neither its \.env nor this deployment's names a key path/);
			assert.equal(run.ctx.ending.reason, "key-path-refused");
			assert.deepEqual(log, [], "refused before anything stops");
		}
	}
	// Named by this deployment's .env, the same path goes back.
	const named = join(d.root, "keys", "app.pem");
	writeFileSync(join(folder, MANIFEST_NAME), JSON.stringify({ ...manifest, entries: manifest.entries.map((e) => (e === key ? { ...e, path: named } : e)) }));
	const run = deps(d, [], { env: { ...d.env, GITHUB_APP_PRIVATE_KEY_PATH: named } });
	assert.equal(await runRestore([folder, "--yes"], run.deps), 0, run.printed.err);
	assert.equal(readFileSync(named, "utf8"), "-----BEGIN KEY-----\n");
});

test("a console token revoked since the backup stays revoked: --check names it by name and role, the restore leaves it out", async () => {
	const d = deployment();
	seed(d);
	const entry = (name, role, n) => ({ name, role, sha256: String(n).repeat(64).slice(0, 64), createdAt: "2026-11-01T00:00:00.000Z" });
	put(join(d.cwd, "console-tokens.json"), `${JSON.stringify({ version: 1, generation: 1, tokens: [entry("rob", "operator", 1), entry("ci", "agent", 2), entry("old-viewer", "viewer", 3)] })}\n`);
	const { folder } = await backedUp(d);
	// Since the backup: old-viewer revoked, ci rotated (a new secret), every session ended once more.
	put(join(d.cwd, "console-tokens.json"), `${JSON.stringify({ version: 1, generation: 4, tokens: [entry("rob", "operator", 1), entry("ci", "agent", 5)] })}\n`, NOW);
	const check = deps(d, []);
	assert.equal(await runRestore([folder, "--check"], check.deps), 0, check.printed.err);
	assert.match(check.printed.out, /console tokens that STAY REVOKED \(in the backup, revoked or rotated since; not put back\): ci \(agent\); old-viewer \(viewer\)\n/);
	assert.doesNotMatch(check.printed.out, /2222|3333/, "never a hash");
	const run = deps(d, []);
	assert.equal(await runRestore([folder, "--yes"], run.deps), 0, run.printed.err);
	const back = JSON.parse(readFileSync(join(d.cwd, "console-tokens.json"), "utf8"));
	assert.deepEqual(back.tokens.map((t) => t.name), ["rob"]);
	assert.equal(back.generation, 4, "an end of all sessions since the backup stays");
	// A clean folder has no revocation to keep: the backup's file goes back whole.
	const clean = deployment();
	const into = deps(clean, []);
	assert.equal(await runRestore([folder, "--yes"], into.deps), 0, into.printed.err);
	assert.equal(JSON.parse(readFileSync(join(clean.cwd, "console-tokens.json"), "utf8")).tokens.length, 3);
	// A tokens file that cannot be read as one: what was revoked cannot be told, so nothing is restored.
	put(join(d.cwd, "console-tokens.json"), "{", NOW);
	const log = [];
	const unread = deps(d, log);
	assert.equal(await runRestore([folder, "--yes"], unread.deps), 1);
	assert.equal(unread.ctx.ending.reason, "tokens-unreadable");
	assert.deepEqual(log, []);
});

test("under PI_BACKUP_DIR (or for the console's run, anywhere) the folder and every folder above it must be this account's alone", async () => {
	const d = deployment();
	seed(d);
	const dir = join(d.root, "backups");
	mkdirSync(dir, { mode: 0o700 });
	const env = { ...d.env, PI_BACKUP_DIR: dir };
	const ok = await backedUp(d, { env, folder: join(dir, "b1") });
	assert.equal(ok.code, 0, ok.printed.err);
	assert.equal(backupFolderProblem(join(dir, "b1")), null);
	chmodSync(dir, 0o770);
	const log = [];
	const loose = await backedUp(d, { env, folder: join(dir, "b2"), log });
	assert.equal(loose.code, 1);
	assert.match(loose.printed.err, /can be changed by another account.*Nothing was stopped/);
	assert.equal(loose.ending.reason, "folder-unsafe");
	assert.deepEqual(log, []);
	assert.ok(!existsSync(join(dir, "b2")), "the folder it made is gone again");
	const restore = deps(d, [], { env });
	assert.equal(await runRestore([join(dir, "b1"), "--check"], restore.deps), 1);
	assert.equal(restore.ctx.ending.reason, "folder-unsafe");
	// Outside PI_BACKUP_DIR a person's run takes the same folder; the console's run (`strictFolders`) does not.
	const person = deps(d, []);
	assert.equal(await runRestore([join(dir, "b1"), "--check"], person.deps), 0, person.printed.err);
	const consoleRun = deps(d, [], { strictFolders: true });
	assert.equal(await runRestore([join(dir, "b1"), "--check"], consoleRun.deps), 1);
	chmodSync(dir, 0o700);
	// A link as the folder itself is refused too.
	symlinkSync(join(dir, "b1"), join(d.root, "via-link"));
	assert.match(backupFolderProblem(join(d.root, "via-link")), /is a symbolic link/);
});

test("a SIGTERM during the drain resumes the queues the drain paused, stops nothing, removes the folder it made and ends interrupted", async () => {
	const d = deployment();
	seed(d);
	const signals = new EventEmitter();
	const log = [];
	const job = [{ id: "77", what: "github, acme/web#3, flow fix" }];
	let reads = 0;
	const live = fakeLive(log, { jobs: [job] });
	const runningJobs = live.runningJobs;
	live.runningJobs = async () => {
		reads += 1;
		if (reads === 3) signals.emit("SIGTERM");
		return runningJobs();
	};
	const run = await backedUp(d, { argv: ["--drain"], signals, log, live: () => live });
	assert.equal(run.code, 1);
	assert.match(run.printed.err, /stopped by a SIGTERM before it finished: it was waiting for the running jobs, so nothing was stopped, and the queues it paused were resumed/);
	assert.deepEqual(log, ["pause", "resume pi-jobs"]);
	assert.deepEqual(run.ending, { state: "refused", reason: "interrupted", did: { folderRemoved: true, valkeyStarted: false, queuesResumed: 1, servicesStarted: 0 } });
	assert.ok(!existsSync(run.folder));
	assert.equal(signals.listenerCount("SIGTERM"), 0, "the handlers are taken away at the end");
});

test("a SIGTERM during a backup's copy: nothing more is copied, the half-written folder goes, then Valkey, the queues and the writers start again", async () => {
	const d = deployment();
	seed(d);
	const signals = new EventEmitter();
	const log = [];
	const folder = join(d.root, "backup");
	let copies = 0;
	// The third file copied into the backup raises the signal, as a service manager's stop would mid-copy.
	const fs = {
		...nodeFs,
		openSync: (path, flags, mode) => {
			if (flags === "wx" && String(path).startsWith(join(folder, "files"))) {
				copies += 1;
				if (copies === 3) signals.emit("SIGTERM");
			}
			return nodeFs.openSync(path, flags, mode);
		},
	};
	const run = await backedUp(d, { argv: ["--drain"], signals, log, fs, live: () => fakeLive(log) });
	assert.equal(run.code, 1);
	assert.equal(copies, 3, "nothing more was copied after the signal");
	assert.match(run.printed.err, /stopped by a SIGTERM before it finished: everything it stopped was started again\. .* written only in part, was removed/);
	assert.ok(!existsSync(folder), "no half-written backup is left");
	assert.deepEqual(log, ["pause", "stop worker", "stop receiver", "stop console", "stop sandbox-gateway", "stop valkey", "start valkey", "resume pi-jobs", "start sandbox-gateway", "start console", "start receiver", "start worker"]);
	assert.deepEqual(run.ending, { state: "failed", reason: "interrupted", did: { folderRemoved: true, valkeyStarted: true, queuesResumed: 1, servicesStarted: 4 } });
	assert.equal(signals.listenerCount("SIGTERM") + signals.listenerCount("SIGINT"), 0);
});

test("a SIGINT during a restore's copy, and the run's own --deadline-ms, stop it the same way: the writers back, doctor not run", async () => {
	const d = deployment();
	seed(d);
	const { folder } = await backedUp(d);
	const signals = new EventEmitter();
	const log = [];
	let puts = 0;
	const fs = {
		...nodeFs,
		openSync: (path, flags, mode) => {
			if (flags === "wx" && String(path).endsWith(".tmp")) {
				puts += 1;
				if (puts === 2) signals.emit("SIGINT");
			}
			return nodeFs.openSync(path, flags, mode);
		},
	};
	const run = deps(d, log, { signals, fs });
	assert.equal(await runRestore([folder, "--yes"], run.deps), 1);
	assert.equal(puts, 2);
	assert.match(run.printed.err, /stopped by a SIGINT before it finished, with 2 file\(s\) put back: run the restore again before relying on this host; everything this stopped was started again/);
	assert.deepEqual([run.ctx.ending.state, run.ctx.ending.reason, run.ctx.ending.did.servicesStarted, run.ctx.ending.did.valkeyStarted], ["failed", "interrupted", 4, true]);
	assert.ok(!log.includes("doctor"));
	// The deadline: its timer fires while the writers stop, and the run ends the same way, nothing changed.
	let fire = null;
	const writers = fakeWriters([]);
	const stop = writers[1].stop;
	writers[1].stop = async () => {
		fire();
		return stop();
	};
	const late = deps(d, [], { writers, setTimer: (ms, fn) => ((fire = fn), () => {}) });
	assert.equal(await runRestore([folder, "--yes", "--deadline-ms", "60000"], late.deps), 1);
	assert.match(late.printed.err, /stopped by its deadline \(--deadline-ms 60000\) before it finished\. Nothing was changed; everything this stopped was started again/);
	assert.deepEqual([late.ctx.ending.state, late.ctx.ending.reason], ["refused", "interrupted"]);
	const bad = deps(d, []);
	assert.equal(await runRestore([folder, "--yes", "--deadline-ms", "0"], bad.deps), 2);
});

test("a real SIGTERM to the process (the default wiring) during the drain ends the run gracefully: the queues resumed, exit 1, not killed", async () => {
	const { spawn } = await import("node:child_process");
	const root = tempDir("pd-backup-signal-");
	const cwd = join(root, "deploy");
	mkdirSync(cwd);
	const script = join(root, "child.mjs");
	// The child's fakes: a job that never ends (so the drain waits, its real two-second sleeps between reads), and queues
	// that say when they are paused and resumed. Its signals are this process's own: no `signals` seam is passed.
	writeFileSync(script, `
import { runBackup } from ${JSON.stringify(new URL("../src/backup.mjs", import.meta.url).href)};
const say = (line) => process.stdout.write(line + "\\n");
const live = {
	runningJobs: async () => [{ id: "77", what: "a job" }],
	pause: async () => { say("paused"); return { held: ["pi-jobs"], kept: [] }; },
	resume: async (names) => say("resumed " + names.join(",")),
	facts: async () => ({}), heldNow: async () => new Set(), ready: async () => true,
};
const code = await runBackup([${JSON.stringify(join(root, "backup"))}, "--drain"], {
	env: { PI_LOGS_DIR: ${JSON.stringify(join(root, "logs"))}, PI_SETTINGS_FILE: ${JSON.stringify(join(root, "settings.json"))}, PI_WORKER_NAME: "host-a", VALKEY_URL: "redis://127.0.0.1:6532" },
	cwd: ${JSON.stringify(cwd)}, home: ${JSON.stringify(root)}, platform: "linux", isTTY: false, writers: [],
	processes: async () => [], processCwd: async () => null, valkeyHost: async () => ({ none: "test" }), live: () => live,
	versions: () => ({ "pi-dispatch": "5.6.1" }), out: () => {}, err: (s) => process.stderr.write(s),
});
say("exit " + code);
process.exitCode = code;
`);
	const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "pipe"] });
	let out = "";
	let err = "";
	child.stdout.on("data", (d) => {
		out += d;
		if (out.includes("paused") && !child.signalled) {
			child.signalled = true;
			child.kill("SIGTERM");
		}
	});
	child.stderr.on("data", (d) => (err += d));
	const ended = await new Promise((resolveEnd) => {
		const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
		child.on("close", (code, signal) => {
			clearTimeout(timer);
			resolveEnd({ code, signal });
		});
	});
	assert.deepEqual(ended, { code: 1, signal: null }, `${out}\n${err}`);
	assert.match(out, /paused\nresumed pi-jobs\nexit 1\n/);
	assert.match(err, /stopping on a SIGTERM/);
	assert.ok(!existsSync(join(root, "backup")), "the folder it made is gone");
});
