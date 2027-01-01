import { test } from "node:test";
import assert from "node:assert/strict";
import childProcess, { exec, execFile, execFileSync, execSync, fork, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { watchProgramStarts } from "../src/program-start.mjs";

const NODE = process.execPath, QUIET = ["-e", ""];
const required = createRequire(import.meta.url)("node:child_process");

test("every way to start a program is told before it starts, by import and by require, and the program runs as it would (#1864)", async () => {
	const before = childProcess.spawnSync;
	let told = 0;
	const stop = watchProgramStarts(() => { told += 1; });
	const ways = {
		spawnSync: () => assert.equal(spawnSync(NODE, ["-p", "6*7"]).stdout.toString().trim(), "42"),
		execSync: () => assert.equal(execSync("echo hi").toString().trim(), "hi"),
		execFileSync: () => assert.equal(execFileSync(NODE, ["-p", "1"]).toString().trim(), "1"),
		required: () => assert.equal(required.spawnSync(NODE, QUIET).status, 0),
		spawn: async () => assert.deepEqual(await once(spawn(NODE, ["-e", "process.exit(3)"]), "exit"), [3, null]),
		exec: async () => assert.deepEqual(await once(exec("exit 4"), "exit"), [4, null]),
		execFile: async () => assert.deepEqual(await once(execFile(NODE, QUIET), "exit"), [0, null]),
		fork: async () => assert.deepEqual(await once(fork("none.mjs", { execPath: NODE, execArgv: ["-e", "0"] }), "exit"), [0, null]),
	};
	for (const [name, start] of Object.entries(ways)) {
		const was = told;
		const going = start();
		assert.equal(told, was + 1, name);
		await going;
	}
	assert.throws(() => execFileSync(NODE, ["-e", "process.exit(5)"], { stdio: "ignore" }), { status: 5 });
	stop();
	const was = told;
	assert.equal(spawnSync(NODE, QUIET).status, 0);
	await once(spawn(NODE, QUIET), "exit");
	assert.equal(told, was, "and no more once it is stopped");
	assert.equal(childProcess.spawnSync, before);
});

test("what it calls can throw, and a wrapper that somebody put over it stays (#1864)", () => {
	const real = childProcess.spawnSync;
	const stop = watchProgramStarts(() => { throw new Error("no"); });
	assert.equal(spawnSync(NODE, QUIET).status, 0);
	const mine = childProcess.spawnSync;
	const over = (...args) => mine(...args);
	childProcess.spawnSync = over;
	stop();
	assert.equal(childProcess.spawnSync, over);
	assert.equal(childProcess.spawnSync(NODE, QUIET).status, 0);
	childProcess.spawnSync = real;
});
