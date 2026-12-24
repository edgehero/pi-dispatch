import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { RENAME_WAITS } from "../src/machine-contract.mjs";
import { machineChangeChecks } from "../src/machine-doctor.mjs";
import { MACHINE_JOURNAL_FILE, writeJournal } from "../src/machine-journal.mjs";
import { runDoctor } from "./helpers/doctor.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): a worker that takes no job while it waits for its name is said by doctor too.

const rename = { v: 1, op: "rename", from: "old", to: "new", at: 1_800_000_000_000, by: "ann", tried: false, on: true };

test("each thing a rename waits for is a failure that says why no job is taken, and the command that ends it", () => {
	const lines = RENAME_WAITS.map((waits) => machineChangeChecks({ journal: { ...rename, waits } }));
	for (const [i, checks] of lines.entries()) {
		assert.equal(checks.length, 1, RENAME_WAITS[i]);
		assert.deepEqual([checks[0].ok, checks[0].warn], [false, undefined]);
		assert.match(checks[0].label, /^old is taking the name new, and its worker takes no job: ./, RENAME_WAITS[i]);
		assert.match(checks[0].fix, /pi-dispatch (?:service (?:stop|restart)|machine finish)/, RENAME_WAITS[i]);
	}
	assert.equal(new Set(lines.map(([c]) => c.label)).size, RENAME_WAITS.length);
});

test("one that goes on is a warning, a retirement too, a record that does not read a failure, and nothing under way nothing", () => {
	const got = [{ journal: rename }, { journal: { op: "retire", host: "old" } }, { unread: true }, { journal: null }].map((read) => machineChangeChecks(read).map((c) => [c.ok, c.warn === true]));
	assert.deepEqual(got, [[[false, true]], [[false, true]], [[false, false]], []]);
});

test("doctor reads it from this folder, without a Valkey", async () => {
	const dir = tempDir("machine-doctor-");
	const quiet = () => { const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { write() {}, end() {}, on() {} }, kill() {} }); setImmediate(() => { child.emit("exit", 0, null); child.emit("close", 0, null); }); return child; };
	const said = async () => { const out = []; await runDoctor({ PI_WORKER_NAME: "new" }, { cwd: dir, spawn: quiet, probeValkey: async () => false, out: (t) => out.push(t) }); return out.join(""); };
	assert.doesNotMatch(await said(), /taking the name/);
	writeJournal(dir, { ...rename, waits: "name-in-use" });
	assert.match(await said(), /✗ old is taking the name new, and its worker takes no job: another worker is connected under the name new/);
	writeFileSync(join(dir, MACHINE_JOURNAL_FILE), "{}");
	assert.match(await said(), /✗ The record of a rename or a retirement of this machine does not read/);
});
