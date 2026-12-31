import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SETTLE_KEY_LUA } from "../src/dollar-budget.mjs";

// Issue #1361. A restore of a lost spend counter is only safe while every step that takes money off a dollar counter goes through
// `settle_key`, which ends that restore and never leaves a counter below zero. A bare DECRBY somewhere else would do neither, and
// nothing would say so. So every command in the source that moves a number in Valkey is listed here, with what it moves: a new one
// fails this test until somebody has looked at which key it is.

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const FOLDERS = ["worker/src", "admin/src", "receiver/src"];
// A hash's or a sorted set's own commands (HINCRBY, ZINCRBY) cannot touch a counter, which is a plain value.
// As a client's method (`redis.incrby(`), and as a command's name in quotes: a script's `redis.call('INCRBY'` and a pipeline's.
const MOVES = /\.(incr|decr|incrby|decrby|incrbyfloat)\s*\(|["'`](incr|decr|incrby|decrby|incrbyfloat)["'`]/gi;

/** What each file moves, in the order it stands there, and on which key. Only the first two may touch a `budget:usd:*` key. */
const KNOWN = {
	"worker/src/dollar-budget.mjs": ["incrby", "incrby", "incrby"], // reserveDollars, then settle_key's own move and its clamp
	"worker/src/run-budget-ledger.mjs": ["incrby"], // reserveHold; its settle and release run settle_key
	"worker/src/budget.mjs": ["incr", "decr", "incrby"], // job counts, and the day's tokens
	"worker/src/dispatch-run.mjs": ["incr"], // runs asked for in an hour
	"worker/src/draft-store.mjs": ["incr"], // a day's drafts, of tasks and of fixes
	"worker/src/goal-store.mjs": ["incr"], // the count of the goals' writes
	"worker/src/goals-draft.mjs": ["incr"], // how many looks pi began by itself in a day
	"worker/src/knowledge-looks.mjs": ["incrby"], // what a day may read of the knowledge files
	"worker/src/protected-change-store.mjs": ["incr"], // tries at one protected change
	"worker/src/resident-lease.mjs": ["incr"], // a lease's generation
	"worker/src/resident-messages.mjs": ["incr", "incr", "incr"], // a thread's changes, and messages and reads in an hour
	"worker/src/roadmap-drive-start.mjs": ["incr"], // a drive's number
	"worker/src/roadmap-edit.mjs": ["incr", "incr"], // edits in an hour
	"worker/src/same-task-asks.mjs": ["incr"], // looks for a task that looks the same, asked of a forge in a minute
	"worker/src/scheduler-stall-guard.mjs": ["incr"], // stalls of one job
	"worker/src/updates.mjs": ["incr"], // the desired versions' generation
	"worker/src/watch-store.mjs": ["incr", "incr", "incrby"], // one source's findings, and lines cut from a trace
	"worker/src/work-record.mjs": ["incrby"], // looks at a forge in a minute
	"receiver/src/poller.mjs": ["incr"], // tries at who closed one item
};

const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*(?:\/\/|--).*$/gm, "");
function moves() {
	const found = {};
	for (const folder of FOLDERS) {
		for (const name of readdirSync(`${REPO}${folder}`, { recursive: true })) {
			if (!String(name).endsWith(".mjs")) continue;
			const hits = [...code(readFileSync(`${REPO}${folder}/${name}`, "utf8")).matchAll(MOVES)].map((m) => (m[1] ?? m[2]).toLowerCase());
			if (hits.length > 0) found[`${folder}/${name}`] = hits;
		}
	}
	return found;
}

test("every command that moves a number in Valkey is known, so none takes dollars off a counter beside settle_key", () => {
	assert.deepEqual(moves(), KNOWN, "a new one: look at which key it moves. Money comes off a budget:usd key through SETTLE_KEY_LUA alone (issue #1361); then name it here");
	assert.ok(!Object.values(KNOWN).slice(0, 2).flat().some((c) => c.startsWith("decr")), "and the two that move dollars never take any off by themselves");
});

test("what takes money off a dollar counter is one text, in the two modules that settle", () => {
	const users = Object.keys(moves()).filter((file) => /\bSETTLE_KEY_LUA\b/.test(code(readFileSync(`${REPO}${file}`, "utf8"))));
	assert.deepEqual(users, ["worker/src/dollar-budget.mjs", "worker/src/run-budget-ledger.mjs"]);
	assert.match(SETTLE_KEY_LUA, /redis\.call\('DEL', 'counter-restore:usd'\)\n\tif redis\.call\('EXISTS', key\) == 0 then return 1 end/, "it ends a restore before it looks whether the key is still there");
});

test("the walk sees a command however it is written", () => {
	for (const line of ["await redis.decrby(k, 1)", "m.multi().DECRBY (k, 1)", "redis.call('DECRBY', k, 1)", 'redis.call("incrbyfloat", k, 1)', '["DECRBY", k, "1"]']) assert.equal([...code(line).matchAll(MOVES)].length, 1, line);
	assert.equal([...code("// a bare .decrby( here\n/** or 'DECRBY' */").matchAll(MOVES)].length, 0, "and none in a comment");
});
