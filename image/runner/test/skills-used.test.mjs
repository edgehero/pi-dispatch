import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { createSkillsUsed, resolveReadArg, SKILL_USED_TYPE, SKILLS_REPORTED_TYPE, SKILLS_USED_FACTORY } from "../src/skills-used.mjs";

// Issue #1201: the runner notes each skill the agent reads, once, as a custom session entry, and marks that it reports.

const ROOTS = { packages: ["/opt/pi-packages/acme"], jobPi: "/job/pi", triggerSkills: "/job/trigger-skills", overlay: "/opt/pi-global", workspace: "/workspace" };
const SKILLS = [
	{ name: "fix", filePath: "/job/pi/skills/fix/SKILL.md" },
	{ name: "deploy", filePath: "/opt/pi-global/skills/deploy/SKILL.md" },
	{ name: "lint", filePath: "/opt/pi-packages/acme/skills/lint/SKILL.md" },
	{ name: "triage", filePath: "/job/trigger-skills/triage/SKILL.md" },
	{ name: "Bad Name!", filePath: "/workspace/notes/SKILL.md" },
];

function fakeApi() {
	const handlers = {};
	const entries = [];
	return { handlers, entries, on: (event, fn) => { handlers[event] = fn; }, appendEntry: (type, data) => entries.push([type, data]) };
}

function armed() {
	const s = createSkillsUsed({ cwd: "/workspace" });
	assert.deepEqual(s.factories.map((f) => f.name), [SKILLS_USED_FACTORY]);
	const api = fakeApi();
	s.factories[0].factory(api);
	s.setSkills(SKILLS, ROOTS);
	return { s, api };
}

test("a successful read of a loaded skill's file is noted once, with its tier; the marker once at the first agent start", () => {
	const { s, api } = armed();
	api.handlers.agent_start({});
	api.handlers.agent_start({});
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "/job/pi/skills/fix/SKILL.md" } });
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "/job/pi/skills/fix/SKILL.md" } });
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "@/opt/pi-global/skills/deploy/SKILL.md" } });
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "../opt/pi-packages/acme/skills/lint/SKILL.md" } });
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "/job/trigger-skills/triage/SKILL.md" } });
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "notes/SKILL.md" } });
	assert.deepEqual(api.entries, [
		[SKILLS_REPORTED_TYPE, { reporting: true }],
		[SKILL_USED_TYPE, { name: "fix", tier: "repository" }],
		[SKILL_USED_TYPE, { name: "deploy", tier: "overlay" }],
		[SKILL_USED_TYPE, { name: "lint", tier: "package" }],
		[SKILL_USED_TYPE, { name: "triage", tier: "trigger" }],
		[SKILL_USED_TYPE, { name: "?", tier: "repository" }],
	]);
	assert.equal(s.used().length, 5);
});

test("a failed read, another tool, an unknown file, and arguments that are not a path note nothing; a throwing appendEntry is swallowed", () => {
	const { api } = armed();
	api.handlers.tool_result({ toolName: "read", isError: true, input: { path: "/job/pi/skills/fix/SKILL.md" } });
	api.handlers.tool_result({ toolName: "bash", isError: false, input: { command: "cat /job/pi/skills/fix/SKILL.md" } });
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "/job/pi/skills/fix/notes.md" } });
	for (const input of [{}, { path: 7 }, { path: "" }, null]) api.handlers.tool_result({ toolName: "read", isError: false, input });
	api.handlers.tool_result(null);
	assert.deepEqual(api.entries, []);
	api.appendEntry = () => { throw new Error("not now"); };
	assert.doesNotThrow(() => api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "/job/pi/skills/fix/SKILL.md" } }));
	assert.doesNotThrow(() => api.handlers.agent_start({}));
});

test("before the skills are known nothing is noted, and resolveReadArg resolves as pi's read tool does", () => {
	const s = createSkillsUsed({ cwd: "/workspace" });
	const api = fakeApi();
	s.factories[0].factory(api);
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "/job/pi/skills/fix/SKILL.md" } });
	assert.deepEqual(api.entries, []);
	assert.equal(resolveReadArg("a/b.md", "/workspace"), "/workspace/a/b.md");
	assert.equal(resolveReadArg("@a/b.md", "/workspace"), "/workspace/a/b.md");
	assert.equal(resolveReadArg("~/x/SKILL.md", "/workspace"), `${homedir()}/x/SKILL.md`);
	assert.equal(resolveReadArg("/x/../y/SKILL.md", "/workspace"), "/y/SKILL.md");
	assert.equal(resolveReadArg("", "/workspace"), null);
	assert.equal(resolveReadArg(null, "/workspace"), null);
});
