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

const forward = { ...rename, on: true, token: "b".repeat(32) };
/** Valkey with one name's reservation, and who is connected under the name: by turns, the last one for good. */
const valkey = (holds) => ({ eval: async () => (holds.length > 1 ? holds.shift() : holds[0]), hget: async () => null, del: async () => 1 });

test("a worker that only goes forward takes no job until the name is its own: it looks again and says so once, for as long as it takes", async () => {
	const w = site({ name: "new", journal: forward });
	const said = [], waits = [];
	let clock = 0;
	const redis = valkey([0, 0, 0, 0, 1]);
	const got = await renameBeforeStart({
		env: { PI_WORKER_NAME: "new", VALKEY_URL: "redis://127.0.0.1:1" }, dir: w.dir, connect: () => redis, now: () => clock,
		look: { open: () => ({ getWorkers: async () => [], close: async () => {} }) },
		wait: async (ms) => { waits.push(ms); clock += waits.length === 3 ? 600_000 : ms; }, log: (event, f) => said.push([event, f.why]),
	});
	assert.equal(got, "go-on");
	assert.equal(waits.length, 4);
	assert.deepEqual(said.filter(([e]) => e === "machine_rename_waits"), [["machine_rename_waits", "name-reserved"], ["machine_rename_waits", "name-reserved"]], "at once, and again after ten minutes");
	assert.deepEqual([readJournal(w.dir).journal.on, readJournal(w.dir).journal.waits, /^PI_WORKER_NAME=new$/m.test(w.env())], [true, undefined, true]);
});

test("under another name than the one it goes forward to, this process ends after a minute and the next one looks: it takes no job", async () => {
	const w = site({ name: "new", journal: forward });
	const waits = [];
	assert.equal(await renameBeforeStart({ env: { PI_WORKER_NAME: "old" }, dir: w.dir, connect: () => { throw new Error("nothing is asked of Valkey"); }, wait: async (ms) => waits.push(ms) }), "restart");
	assert.deepEqual([waits, readJournal(w.dir).journal.waits, /^PI_WORKER_NAME=new$/m.test(w.env())], [[60_000], "name-shadowed", true]);
});

test("dropped under a third name somebody wrote: it starts again under its own, whose queue has its jobs", async () => {
	const w = site({ name: "third", journal: { ...rename, token: "b".repeat(32) } });
	assert.equal(await renameBeforeStart({ env: { PI_WORKER_NAME: "third" }, dir: w.dir, connect: () => valkey([1]) }), "restart");
	assert.deepEqual([readJournal(w.dir).journal, /^PI_WORKER_NAME=old$/m.test(w.env())], [null, true]);
});

test("a worker ended between its lock and its journal: the next one frees that lock, and no other kind's", async () => {
	const dir = tempDir("machine-lock-");
	const path = join(dir, SETUP_LOCK_FILE);
	for (const [by, there] of [["worker", false], ["setup", true]]) {
		assert.ok(acquireSetupLock(dir, { pid: dead(), by }).text);
		await renameBeforeStart({ env: { PI_WORKER_NAME: "old" }, dir });
		assert.equal(existsSync(path), there, by);
	}
});
