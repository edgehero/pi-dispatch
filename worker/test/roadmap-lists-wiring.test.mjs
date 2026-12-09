import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NON_SECRET_ENV_KEYS } from "../src/redact-secrets.mjs";
import { RESIDENT_REFUSED_ENV } from "../../image/runner/src/resident.mjs";
import { makeRoadmapEditOf } from "../src/roadmap-edit.mjs";

// Issue #1254's central lists: where PI_ROADMAP_LISTS sits, and which projects' jobs the worker arms for a list (issue
// #1346: never for a list whose declaration says projectEdits false).

test("PI_ROADMAP_LISTS carries no secret, and a resident is never handed it (its own file's \"list\" op is the resident's way)", () => {
	assert.ok(NON_SECRET_ENV_KEYS.has("PI_ROADMAP_LISTS"), "a flag, never redacted as a secret value");
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_ROADMAP_LISTS"), "refused for a resident, as PI_ROADMAP_EDIT and PI_ROADMAP_BOARD are");
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_ROADMAP_EDIT") && RESIDENT_REFUSED_ENV.includes("PI_ROADMAP_BOARD"));
});

test("the worker arms a job for a list only where a list names its project, and builds roadmapEditOf from makeRoadmapEditOf over its own reader (start.mjs)", () => {
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const at = src.indexOf("const roadmapEditOf = makeRoadmapEditOf(");
	assert.ok(at > 0, "start.mjs builds roadmapEditOf from the tested factory");
	const made = src.slice(at, src.indexOf("\n", at));
	assert.match(made, /lists: roadmapLists,/, "the worker's own reader of the declarations");
	assert.match(made, /listStore: roadmapListStore,/);
	assert.match(made, /store: roadmapStore,/);
	// The worker's own reader never writes a dropped project: another host may hold an older projects.json.
	const reader = src.slice(src.indexOf("const roadmapLists = makeRoadmapLists("), src.indexOf("const roadmapLists = makeRoadmapLists(") + 200);
	assert.doesNotMatch(reader, /keepDrops:\s*true/);
});

/** A worker's view of one deployment: projects.json's entries, the declared lists and drive's state, over fakes. */
function editOf({ projects, lists, failLists = false, logs = [] }) {
	const asked = [];
	return {
		asked,
		logs,
		roadmapEditOf: makeRoadmapEditOf({
			projects: () => projects,
			projectIds: () => projects.map((p) => p.id),
			store: { current: async () => null, pins: async () => ({}) },
			lists: { all: async (o) => (asked.push(o), failLists ? Promise.reject(Object.assign(new Error("down"), { code: "ECONNREFUSED" })) : lists) },
			listStore: { current: async (id) => (id === "broken" ? { corrupt: true } : null), pins: async () => ({}) },
			driveSwitch: { state: async () => null },
			driveStore: { comparedRows: async () => [] },
			log: (event, fields) => logs.push([event, fields]),
		}),
	};
}

test("a list whose declaration says projectEdits false grants its projects' jobs and residents nothing: no lanes, no list argument, and no tools where the project's own roadmap is off (#1346)", async () => {
	const off = { id: "launch", name: "Launch", projects: ["web", "api"], projectEdits: false };
	const on = { id: "q1", name: "Q1", projects: ["web"] };
	const projects = [{ id: "web", roadmap: { mode: "off" } }, { id: "api" }, { id: "shop", roadmap: { mode: "keep" } }, { id: "docs", roadmap: { mode: "advise" } }];
	// The project's own roadmap is off and its one list keeps its items from it: no roadmap tool at all.
	assert.equal(await editOf({ projects, lists: [off] }).roadmapEditOf({ project: "web", own: "github:acme/web" }), null);
	assert.equal(await editOf({ projects, lists: [off] }).roadmapEditOf({ project: "api", own: "github:acme/api" }), null, "no roadmap block at all is off");
	assert.equal(await editOf({ projects, lists: [{ ...off, projects: ["docs"] }] }).roadmapEditOf({ project: "docs", own: null }), null, "advise mode is not a grant either");
	// One list off and one on: only the one on, and its lanes alone.
	const both = await editOf({ projects, lists: [off, on] }).roadmapEditOf({ project: "web", own: "github:acme/web" });
	assert.deepEqual(both.lists.map((l) => l.id), ["q1"]);
	assert.equal(both.mode, "off", "the project's own moves are still answered off");
	// A project in keep mode is armed for its own roadmap, and the list that is off is left out of its lanes file.
	const kept = await editOf({ projects, lists: [{ ...off, projects: ["shop"] }] }).roadmapEditOf({ project: "shop", own: "github:acme/shop" });
	assert.equal(kept.project, "shop");
	assert.equal("lists" in kept, false, "no lists key: PI_ROADMAP_LISTS is not set (processor.mjs)");
	// With the switch on (absent), as before the switch: the list grants, whatever the project's own mode.
	const granted = await editOf({ projects, lists: [{ ...off, projectEdits: undefined }] }).roadmapEditOf({ project: "web", own: "github:acme/web" });
	assert.deepEqual(granted.lists.map((l) => [l.id, l.projects]), [["launch", ["web", "api"]]]);
});

test("makeRoadmapEditOf leaves out a list that does not decode, lanes that do not, and a list that names another project; a failed read of the lists is none", async () => {
	const projects = [{ id: "web", roadmap: { mode: "keep" } }, { id: "api" }];
	const lists = [{ id: "bad", corrupt: true }, { id: "broken", name: "B", projects: ["web"] }, { id: "other", name: "O", projects: ["api"] }, { id: "launch", name: "L", projects: ["web"] }];
	const w = editOf({ projects, lists });
	const got = await w.roadmapEditOf({ project: "web", own: "github:acme/web" });
	assert.deepEqual(got.lists.map((l) => l.id), ["launch"]);
	assert.deepEqual(w.asked, [{ projectIds: ["web", "api"] }], "read with the ids projects.json names now");
	assert.equal(await w.roadmapEditOf({ project: "gone", own: null }), null, "a project projects.json does not name");
	const failed = editOf({ projects, lists, failLists: true });
	const own = await failed.roadmapEditOf({ project: "web", own: "github:acme/web" });
	assert.equal("lists" in own, false, "the project's own edits are never held by its lists");
	assert.deepEqual(failed.logs, [["roadmap_lists_unread", { project: "web", code: "ECONNREFUSED" }]]);
	assert.equal(await editOf({ projects, lists, failLists: true }).roadmapEditOf({ project: "api", own: null }), null);
});
