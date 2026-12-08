import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NON_SECRET_ENV_KEYS } from "../src/redact-secrets.mjs";
import { RESIDENT_REFUSED_ENV } from "../../image/runner/src/resident.mjs";

// Issue #1254's central lists: where PI_ROADMAP_LISTS sits, and which projects' jobs the worker arms for a list.

test("PI_ROADMAP_LISTS carries no secret, and a resident is never handed it (its own file's \"list\" op is the resident's way)", () => {
	assert.ok(NON_SECRET_ENV_KEYS.has("PI_ROADMAP_LISTS"), "a flag, never redacted as a secret value");
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_ROADMAP_LISTS"), "refused for a resident, as PI_ROADMAP_EDIT and PI_ROADMAP_BOARD are");
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_ROADMAP_EDIT") && RESIDENT_REFUSED_ENV.includes("PI_ROADMAP_BOARD"));
});

test("the worker arms a job for a list only where a list names its project, and reads each list's lanes through the list store (start.mjs)", () => {
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const gate = src.slice(src.indexOf("const roadmapEditOf = async"), src.indexOf("const roadmapEditOf = async") + 900);
	assert.match(gate, /const lists = await roadmapListsOf\(project\);/);
	assert.match(gate, /if \(!editable && lists\.length === 0\) return null;/, "a project neither editable nor listed arms nothing");
	const of = src.slice(src.indexOf("const roadmapListsOf = async"), src.indexOf("const roadmapListsOf = async") + 700);
	assert.match(of, /\.filter\(\(l\) => !l\.corrupt && l\.projects\.includes\(project\)\)/, "only the lists that name this project");
	// The worker's own reader never writes a dropped project: another host may hold an older projects.json.
	const made = src.slice(src.indexOf("const roadmapLists = makeRoadmapLists("), src.indexOf("const roadmapLists = makeRoadmapLists(") + 200);
	assert.doesNotMatch(made, /keepDrops:\s*true/);
});
