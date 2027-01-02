import assert from "node:assert/strict";
import { test } from "node:test";
import { roadmapCommandChecks, roadmapCommandsOf } from "../src/roadmap-doctor.mjs";
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";

// Issue #1848: a schedule whose command writes a roadmap: what the triggers file takes, and what doctor says before its first run.
const entry = (run) => ({ on: { type: "cron", id: "plan-web", pattern: "0 6 * * *" }, run: { kind: "local", folder: "/srv/roadmap", ...run } });
const read = (version, ...triggers) => parseTriggersDocument(JSON.stringify({ version, triggers }), "t").triggers;
const PLAN = entry({ command: "plan web", roadmap: { project: "web" } });

test("the triggers file takes run.roadmap beside run.command at version 30, and at no lower one; neither alone needs it", () => {
	const [t] = read(30, PLAN);
	assert.deepEqual([t.run.command, t.run.roadmap], ["plan web", { project: "web" }]);
	assert.equal(triggersFileVersionFor({ triggers: [PLAN] }), 30);
	assert.throws(() => read(29, PLAN), /version 30/);
	for (const run of [{ command: "plan web" }, { flow: "keep", task: "Keep it.", roadmap: { project: "web" } }]) assert.equal(triggersFileVersionFor({ triggers: [entry(run)] }), 1);
	assert.throws(() => read(30, entry({ command: "plan", portfolio: true, roadmap: { project: "web" } })), /run\.portfolio/);
});

test("doctor says of each such schedule whether its project names the command, and nothing where the projects did not load", () => {
	const commands = roadmapCommandsOf(read(30, PLAN, { ...entry({ command: "sweep" }), on: { type: "cron", id: "b", pattern: "0 6 * * *" } }, { ...entry({ flow: "keep", task: "Keep it.", roadmap: { project: "web" } }), on: { type: "cron", id: "c", pattern: "0 6 * * *" } }), (_t, i) => `automation ${i}`);
	assert.deepEqual(commands, [{ label: "automation 0", project: "web", command: "plan web" }]);
	const said = (projects) => roadmapCommandChecks({ commands, projects });
	assert.deepEqual(said([{ id: "web", roadmap: { mode: "keep", command: "plan" } }]), [{ ok: true, label: 'automation 0: the command "plan" writes the roadmap of web' }]);
	for (const [projects, words] of [[[{ id: "web", roadmap: { mode: "keep" } }], /web does not let the command "plan" write its roadmap/], [[{ id: "web", roadmap: null }], /does not let/], [[{ id: "web", roadmap: { mode: "keep", command: "other" } }], /does not let/], [[], /no project web/]]) {
		const [line] = said(projects);
		assert.deepEqual([line.ok, line.warn], [false, true]);
		assert.match(line.label, words);
		assert.match(line.fix, /add "command": "plan" to the roadmap of web/);
	}
	assert.deepEqual(said(null), []);
	// A name projects.json takes none of: advice to add it would leave a file that does not load.
	const [odd] = roadmapCommandChecks({ commands: [{ label: "automation 0", project: "web", command: "wf:plan web" }], projects: [{ id: "web", roadmap: { mode: "keep" } }] });
	assert.match(odd.fix, /^give the command a name of letters, digits/);
	assert.doesNotMatch(odd.fix, /"wf:plan"/);
});
