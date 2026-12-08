import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRunnerEnv } from "../src/config.mjs";
import { EXIT_POLICY } from "../src/outcome.mjs";
import { ROADMAP_DRIVE_TOOL, ROADMAP_MOVE_TOOL, ROADMAP_PIN_TOOL, createRoadmapMove, moveArgsError, pinArgsError } from "../src/roadmap-move.mjs";

// Central lists, the container's half: PI_ROADMAP_LISTS (set by a worker that applies a list's edits, where a list names
// the job's project) gives roadmap_move and roadmap_pin a `list` argument; without it their schemas and words are what
// they were, so a newer runner under an older worker offers nothing that worker refuses.

const BASE = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-4-5-20250929", PI_MAX_TURNS: "10" };

test("PI_ROADMAP_LISTS: absent is off, \"1\" beside both roadmap flags is on, alone or anything else is a config error", () => {
	assert.equal(parseRunnerEnv({ ...BASE, PI_ROADMAP_EDIT: "1", PI_ROADMAP_BOARD: "1" }).roadmapLists, false);
	assert.equal(parseRunnerEnv({ ...BASE, PI_ROADMAP_EDIT: "1", PI_ROADMAP_BOARD: "1", PI_ROADMAP_LISTS: "1" }).roadmapLists, true);
	const policy = (error) => error.piDispatchExit === EXIT_POLICY;
	assert.throws(() => parseRunnerEnv({ ...BASE, PI_ROADMAP_LISTS: "1" }), policy, "alone");
	assert.throws(() => parseRunnerEnv({ ...BASE, PI_ROADMAP_EDIT: "1", PI_ROADMAP_LISTS: "1" }), policy, "without the board tools it widens");
	for (const bad of ["0", "2", "true"]) assert.throws(() => parseRunnerEnv({ ...BASE, PI_ROADMAP_EDIT: "1", PI_ROADMAP_BOARD: "1", PI_ROADMAP_LISTS: bad }), policy, bad);
});

const toolsOf = (options) => {
	const tools = [];
	createRoadmapMove(options).factories[0].factory({ registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => [] });
	return Object.fromEntries(tools.map((t) => [t.name, t]));
};

test("with lists, roadmap_move and roadmap_pin take a list's id, roadmap_drive never; without, nothing of theirs changes", async () => {
	const plain = toolsOf({ board: true });
	const listed = toolsOf({ board: true, lists: true });
	assert.equal("list" in plain[ROADMAP_MOVE_TOOL].parameters.properties, false);
	assert.equal("list" in plain[ROADMAP_PIN_TOOL].parameters.properties, false);
	assert.doesNotMatch(plain[ROADMAP_MOVE_TOOL].description, /central list/);
	assert.equal(listed[ROADMAP_MOVE_TOOL].parameters.properties.list.type, "string");
	assert.equal(listed[ROADMAP_PIN_TOOL].parameters.properties.list.type, "string");
	assert.equal("list" in listed[ROADMAP_DRIVE_TOOL].parameters.properties, false, "a list has no drive");
	assert.match(listed[ROADMAP_MOVE_TOOL].description, /central list's id/);
	assert.deepEqual({ ...listed[ROADMAP_MOVE_TOOL].parameters, properties: { ...listed[ROADMAP_MOVE_TOOL].parameters.properties, list: undefined } }, { ...plain[ROADMAP_MOVE_TOOL].parameters, properties: { ...plain[ROADMAP_MOVE_TOOL].parameters.properties, list: undefined } }, "only list is added");
	assert.deepEqual(Object.keys(toolsOf({ board: false, lists: true })), [ROADMAP_MOVE_TOOL], "never without the board tools");
	assert.equal("list" in toolsOf({ board: false, lists: true })[ROADMAP_MOVE_TOOL].parameters.properties, false);
	// Asked: the answer says the list; refused: an error result, which the worker never counts.
	assert.match((await listed[ROADMAP_MOVE_TOOL].execute("1", { item: "#2", lane: "now", list: "launch" })).content[0].text, /#2 to the end of now on list launch/);
	assert.match((await listed[ROADMAP_PIN_TOOL].execute("2", { item: "#2", pinned: true, list: "launch" })).content[0].text, /pin #2 where it is on list launch/);
	assert.equal((await plain[ROADMAP_MOVE_TOOL].execute("3", { item: "#2", lane: "now", list: "launch" })).isError, true, "a worker that set no PI_ROADMAP_LISTS applies no list");
	assert.equal((await listed[ROADMAP_MOVE_TOOL].execute("4", { item: "#2", lane: "now", list: "Launch!" })).isError, true);
	assert.match(moveArgsError({ item: "#2", lane: "now", list: "launch" }, { board: true }), /unknown argument "list"/);
	assert.equal(moveArgsError({ item: "#2", lane: "now", list: "launch" }, { board: true, lists: true }), null);
	assert.match(moveArgsError({ item: "#2", lane: "now", list: "a:b" }, { board: true, lists: true }), /central list's id/);
	assert.match(moveArgsError({ item: "#2", lane: "now", list: 7 }, { board: true, lists: true }), /central list's id/);
	assert.equal(pinArgsError({ item: "#2", pinned: false, list: "launch" }, { lists: true }), null);
	assert.match(pinArgsError({ item: "#2", pinned: false, list: "launch" }), /unknown argument "list"/);
});
