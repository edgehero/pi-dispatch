import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { freeJournalLock, readJournal, writeJournal } from "../src/machine-journal.mjs";
import { renameBeforeStart, runMachineFinish } from "../src/machine-wiring.mjs";
import { SETUP_LOCK_FILE, acquireSetupLock, removeDeadSetupLock } from "../src/setup-lock.mjs";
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
const start = (w, name) => { const said = []; return { said, got: renameBeforeStart({ env: { PI_WORKER_NAME: name }, dir: w.dir, log: (event, f) => said.push([event, f.why]) }) }; };

test("a worker ended while it wrote the name: the next start frees its lock and goes on, under either name", () => {
	const before = site();
	assert.deepEqual([start(before, "old").got, existsSync(before.lock)], ["restart", false]);
	assert.match(before.env(), /^PI_WORKER_NAME=new$/m);
	const after = site({ name: "new" });
	assert.deepEqual([start(after, "new").got, existsSync(after.lock)], ["go-on", false]);
	const retire = site({ journal: { v: 1, op: "retire", host: "old", jobs: "none", until: 1_800_000_000_000, at: 1_800_000_000_000, by: "ann" } });
	assert.deepEqual([start(retire, "old").got, existsSync(retire.lock)], ["none", false]);
});

test("a lock the journal does not name, or whose holder runs, stays, and the start says why it waits", () => {
	const other = site();
	writeJournal(other.dir, rename);
	const seen = start(other, "old");
	assert.deepEqual([seen.got, seen.said, existsSync(other.lock)], ["none", [["machine_rename_waits", "setup-lock-stale"]], true]);
	const runs = site({ pid: process.ppid });
	assert.deepEqual([start(runs, "old").said, existsSync(runs.lock)], [[["machine_rename_waits", "setup-busy"]], true]);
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

test("a journal with a lock that is none does not read", () => {
	const w = site();
	assert.throws(() => writeJournal(w.dir, { ...rename, lock: "x" }));
	assert.equal(readJournal(w.dir).journal.lock, w.text);
});
