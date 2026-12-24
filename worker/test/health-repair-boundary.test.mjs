/**
 * The repair record starts nothing (issue #1316): what its module and all it imports can reach, and what start.mjs hands it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const codeOf = (name) => source(name).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
/** Every module of this package `entry` loads, itself included. */
function graph(entry) {
	const seen = new Set();
	const queue = [entry];
	while (queue.length > 0) {
		const name = queue.pop();
		if (seen.has(name)) continue;
		seen.add(name);
		for (const m of codeOf(name).matchAll(/(?:from|import)\s*\(?\s*["']\.\/([\w-]+\.mjs)["']/g)) queue.push(m[1]);
	}
	return seen;
}
const QUEUES = /\bfrom\s+["'](?:bullmq|\.\/queue\.mjs)["']|\benqueue\w*\s*\(|\.add\(\s*["'](?:run|watch|local|github)/;

test("no module the repair record loads makes a queue, a job or a forge write", () => {
	const loaded = graph("health-repair.mjs");
	assert.ok(loaded.has("roadmap-drive.mjs") && loaded.has("watch-issue.mjs") && loaded.size > 5, "the walk reaches what it should");
	for (const banned of ["queue.mjs", "roadmap-drive-start.mjs", "follow-up-start.mjs", "watch-issue-adapter.mjs", "new-task-taker.mjs"]) assert.equal(loaded.has(banned), false, banned);
	const reach = [...loaded].filter((name) => QUEUES.test(codeOf(name)));
	assert.deepEqual(reach, []);
	assert.ok(QUEUES.test(codeOf("roadmap-drive-start.mjs")), "the pattern finds a start where there is one");
});

test("start.mjs hands the record reads alone: no queue, no enqueue, no starter", () => {
	const built = /healthRepair = makeHealthRepair\((\{.*?\})\);/s.exec(codeOf("start.mjs"));
	assert.ok(built !== null);
	assert.deepEqual([...built[1].matchAll(/(?:^\{|,)\s*(\w+)\s*(?=[:,}])/g)].map((m) => m[1]).filter((k) => !["source"].includes(k)).sort(), ["busyRefs", "dayCapReached", "healthStates", "log", "now", "readItems", "redis", "runIdOf", "store", "triggersPath"]);
	assert.doesNotMatch(built[1], /[qQ]ueue|enqueue|[sS]tarter/);
	// The day cap it asks is the project row's own as it stands now, with the deployment's per-job cap as a pickup reads it.
	assert.match(built[1], /dayCapReached: projectDayCapReached\b/);
	assert.match(codeOf("start.mjs"), /const projectDayCapReached = makeProjectDayCap\(\{ redis, limits: \(\) => scopedLimits\.current, maxCostUsd: \(\) => \{\s*const settings = resolveSettings\(config, readOverlay\(config\.settingsFile\)\);/);
});

test("nothing starts a run on run.healthRepair: only the loader, the record and its reader name it", () => {
	const named = ["index.mjs", "processor.mjs", "queue.mjs", "schedules.mjs", "roadmap-drive.mjs", "roadmap-drive-start.mjs", "follow-up-start.mjs"].filter((name) => /healthRepair/.test(codeOf(name)));
	assert.deepEqual(named, []);
});
