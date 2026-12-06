import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { MINTED_TOKEN_VARS } from "../src/forges.mjs";
import { applyRoadmapPlan, emptyRoadmap, parseRoadmapPlan, roadmapId } from "../src/roadmap-plan.mjs";
import { buildRoadmapSnapshot } from "../src/roadmap-snapshot.mjs";
import { parseTriggers } from "../src/triggers.mjs";

// The roadmap example (issue #1254) is copied by operators, so what it ships must load through the worker's own parsers.

const root = new URL("../../examples/roadmap/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("the example's trigger parses through the shared parser, keeps one project's roadmap, and holds no deployment credential (#1254)", () => {
	const [entry, ...rest] = parseTriggers(read("triggers.roadmap.example.json"), "triggers.roadmap.example.json");
	assert.equal(rest.length, 0);
	assert.equal(entry.on.type, "cron");
	assert.deepEqual(entry.run.roadmap, { project: "web" });
	assert.equal(entry.run.flow, "roadmap-keeper");
	assert.equal("github" in JSON.parse(read("triggers.roadmap.example.json")).triggers[0].run, false, "the flow reads with its own token");
	for (const name of Object.keys(entry.run.secrets)) assert.equal(MINTED_TOKEN_VARS.has(name), false, `${name} is a reserved forge token name`);
	for (const flow of ["roadmap-keeper", "roadmap-fixture"]) assert.match(read(`.pi/skills/${flow}/SKILL.md`), new RegExp(`^---\\nname: ${flow}\\n`));
});

test("the fixture keeps every lane, adds new items to Later, and its update judges with nothing for a person to answer (#1254)", () => {
	const R = (n) => `github:acme/web#${n}`;
	const items = [1, 2, 3, 4, 5].map((n) => ({ ref: R(n), kind: "issue", updatedAt: 0, draft: false, blockedBy: [], blocks: [], parent: null, children: [], closes: [] }));
	const current = { ...emptyRoadmap("web"), lanes: { now: [R(2)], next: [R(1)], later: [R(3)], notPlanned: [{ ref: R(4), why: "Not this year." }] } };
	const settings = { mode: "keep", goals: null, nowLimit: 2, movesPerUpdate: 3, alone: ["reorder", "next-later", "add-later"] };
	const dir = tempDir("roadmap-example-");
	writeFileSync(join(dir, "roadmap.json"), buildRoadmapSnapshot({ project: "web", settings, current: { id: roadmapId(current), roadmap: current }, read: { items } }).body);
	const script = fileURLToPath(new URL(".pi/skills/roadmap-fixture/keep.mjs", root));
	const said = execFileSync(process.execPath, [script, join(dir, "roadmap.json"), join(dir, "out.json")], { encoding: "utf8" });
	assert.match(said, /1 in Now, 1 in Next, 2 in Later \(1 new\)/);
	const parsed = parseRoadmapPlan(readFileSync(join(dir, "out.json"), "utf8"), { project: "web", items });
	assert.equal(parsed.ok, true, JSON.stringify(parsed));
	assert.equal(parsed.plan.basis, roadmapId(current));
	const applied = applyRoadmapPlan({ plan: parsed.plan, current, items, settings });
	assert.deepEqual(applied.requests, []);
	assert.deepEqual(applied.roadmap.lanes, { now: [R(2)], next: [R(1)], later: [R(3), R(5)], notPlanned: [{ ref: R(4), why: "Not this year." }] });
	// With no snapshot it writes nothing and says so.
	assert.match(execFileSync(process.execPath, [script, join(dir, "absent.json"), join(dir, "none.json")], { encoding: "utf8" }), /nothing written/);
});
