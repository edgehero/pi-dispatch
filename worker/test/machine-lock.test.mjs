import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { freeJournalLock, readJournal, writeJournal } from "../src/machine-journal.mjs";
import { renameBeforeStart, runMachineFinish } from "../src/machine-wiring.mjs";
import { SETUP_LOCK_FILE, acquireSetupLock, removeDeadSetupLock } from "../src/setup-lock.mjs";
import { deploymentValkeyContext, valkeyPasswordFor } from "../src/valkey-endpoint.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): a worker ended in the middle of a rename or a retirement leaves the setup lock
// it held. Found in the lab with a real SIGKILL: the next start could not take the lock, and did nothing without a word.

const dead = () => spawnSync(process.execPath, ["-e", ""]).pid;
const rename = { v: 1, op: "rename", from: "old", to: "new", at: 1_800_000_000_000, by: "ann", tried: false };
function site({ name = "old", pid = dead(), journal = rename } = {}) {
	const dir = tempDir("machine-lock-");
	writeFileSync(join(dir, ".env"), `PI_WORKER_NAME=${name}\n`, { mode: 0o600 });
	const { text } = acquireSetupLock(dir, { pid });
	writeJournal(dir, { ...journal, lock: text });
	return { dir, text, lock: join(dir, SETUP_LOCK_FILE), env: () => readFileSync(join(dir, ".env"), "utf8") };
}
const start = async (w, name) => { const said = []; return { said, got: await renameBeforeStart({ env: { PI_WORKER_NAME: name }, dir: w.dir, connect: () => ({}), log: (event, f) => said.push([event, f.why]) }) }; };

test("a worker ended while it wrote the name: the next start frees its lock and goes on, under either name", async () => {
	const before = site();
	assert.deepEqual([(await start(before, "old")).got, existsSync(before.lock)], ["restart", false]);
	assert.match(before.env(), /^PI_WORKER_NAME=new$/m);
	const after = site({ name: "new" });
	assert.deepEqual([(await start(after, "new")).got, existsSync(after.lock)], ["go-on", false]);
	const retire = site({ journal: { v: 1, op: "retire", host: "old", jobs: "none", until: 1_800_000_000_000, at: 1_800_000_000_000, by: "ann" } });
	assert.deepEqual([(await start(retire, "old")).got, existsSync(retire.lock)], ["none", false]);
});

test("a rename that is dropped gives the name back, and the machine's mark; without Valkey the worker goes on all the same", async () => {
	const gone = [];
	const redis = { del: async (...keys) => gone.push(...keys), eval: async (_script, _n, key, token) => gone.push(`${key} ${token}`) };
	const token = "b".repeat(32);
	const go = async (w, connect) => renameBeforeStart({ env: { PI_WORKER_NAME: "old", VALKEY_URL: "redis://127.0.0.1:1" }, dir: w.dir, connect });
	const tried = { ...rename, tried: true, token };
	const w = site({ journal: tried });
	assert.deepEqual([await go(w, () => redis), gone.sort(), readJournal(w.dir).journal], ["dropped", ["host:changing:old", `host:name:new ${token}`], null]);
	const away = site({ journal: tried });
	assert.deepEqual([await go(away, null), readJournal(away.dir).journal], ["dropped", null]);
});

test("a lock the journal does not name, or whose holder runs, stays, and the start says why it waits", async () => {
	const other = site();
	writeJournal(other.dir, rename);
	const seen = await start(other, "old");
	assert.deepEqual([seen.got, seen.said, existsSync(other.lock)], ["none", [["machine_rename_waits", "setup-lock-stale"]], true]);
	const runs = site({ pid: process.ppid });
	assert.deepEqual([(await start(runs, "old")).said, existsSync(runs.lock)], [[["machine_rename_waits", "setup-busy"]], true]);
	assert.equal(removeDeadSetupLock(runs.dir, `${dead()}:${"0".repeat(32)}`), false);
	const own = site({ pid: process.pid });
	assert.equal(freeJournalLock(own.dir), true, "a pid comes again: this process holds none yet");
});

test("the named command says which file is in its way", async () => {
	const w = site({ name: "new" });
	writeJournal(w.dir, rename);
	for (const name of ["new", "old"]) {
		const out = [];
		assert.equal(await runMachineFinish({ env: { PI_WORKER_NAME: name, VALKEY_URL: "redis://127.0.0.1:1" }, dir: w.dir, out: (t) => out.push(t) }), 1);
		assert.ok(out.join("").includes(`Remove ${w.lock}, then run`), out.join(""));
	}
	assert.equal(readJournal(w.dir).journal.op, "rename");
});

test("the run that finishes sends the .env's password to the .env's own Valkey on another machine, and to no other", () => {
	const dir = tempDir("machine-lock-");
	writeFileSync(join(dir, ".env"), "VALKEY_URL=redis://hub:6379\nVALKEY_PASSWORD=0123456789abcdef\n", { mode: 0o600 });
	const sent = (env, url) => valkeyPasswordFor(url, deploymentValkeyContext({ env, cwd: dir })).password;
	assert.equal(sent({}, "redis://hub:6379"), "0123456789abcdef");
	assert.equal(sent({ VALKEY_URL: "redis://hub:6379" }, "redis://hub:6379"), "0123456789abcdef");
	assert.equal(sent({ VALKEY_URL: "redis://other:6379" }, "redis://other:6379"), null);
	assert.equal(sent({ VALKEY_PASSWORD: "the shell's own" }, "redis://hub:6379"), "the shell's own");
	writeFileSync(join(dir, ".env"), "VALKEY_PASSWORD=0123456789abcdef\n", { mode: 0o600 });
	assert.equal(sent({ VALKEY_URL: "redis://other:6379" }, "redis://other:6379"), null);
});

test("a Valkey that does not answer: nothing is removed, and the journal stays", async () => {
	const w = site({ journal: { v: 1, op: "retire", host: "old", jobs: "none", until: 1_800_000_000_000, at: 1_800_000_000_000, by: "ann", drained: true } });
	const ran = [], out = [];
	const service = async () => ({ serviceUnitState: async () => ({ installed: true, running: true }), runService: async (argv) => { ran.push(argv); return 0; } });
	assert.equal(await runMachineFinish({ env: { PI_WORKER_NAME: "old", VALKEY_URL: "redis://127.0.0.1:1" }, dir: w.dir, home: w.dir, backends: ["local"], spawnFn: () => { throw new Error("no program here"); }, service, out: (t) => out.push(t) }), 1);
	assert.deepEqual([ran, readJournal(w.dir).journal.op, existsSync(w.lock)], [[], "retire", false]);
	assert.match(out.join(""), /^It stopped: /);
});

test("a journal with a lock that is none does not read", () => {
	const w = site();
	assert.throws(() => writeJournal(w.dir, { ...rename, lock: "x" }));
	assert.equal(readJournal(w.dir).journal.lock, w.text);
});
