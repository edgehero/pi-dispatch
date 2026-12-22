import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createSkillsUsed, PI_UNICODE_SPACES, readCandidates, resolveReadArg, SKILL_USED_TYPE, SKILLS_REPORTED_TYPE, SKILLS_USED_FACTORY } from "../src/skills-used.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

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
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "/opt/pi-global/skills/deploy/SKILL.md" } });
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
	// pi 1.11.0 reads "@/job/..." as written, under the working folder: not the skill's file.
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "@/job/pi/skills/fix/SKILL.md" } });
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
	// pi 1.11.0 reads the path as written: a leading @ is part of the name (before 1.11.0 it was dropped).
	assert.equal(resolveReadArg("@a/b.md", "/workspace"), "/workspace/@a/b.md");
	assert.equal(resolveReadArg("~/x/SKILL.md", "/workspace"), `${homedir()}/x/SKILL.md`);
	assert.equal(resolveReadArg("/x/../y/SKILL.md", "/workspace"), "/y/SKILL.md");
	assert.equal(resolveReadArg("file:///job/pi/skills/fix/SKILL.md", "/workspace"), "/job/pi/skills/fix/SKILL.md");
	assert.equal(resolveReadArg("", "/workspace"), null);
	assert.equal(resolveReadArg(null, "/workspace"), null);
	assert.equal(resolveReadArg("file:///tmp/%2Fslash", "/workspace"), null, "a file URL pi cannot place is no path");
});

test("readCandidates is pi's own, place for place and in its order, and the read names the first that exists (pi 1.11.0)", async () => {
	const dist = dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
	const source = readFileSync(join(dist, "core", "tools", "path-utils.js"), "utf8");
	assert.ok(source.includes(`const UNICODE_SPACES = ${PI_UNICODE_SPACES.toString()};`), "the Unicode space class is pi's, character for character");
	assert.match(readFileSync(join(dist, "core", "tools", "read.js"), "utf8"), /const lookup = await findFile\(readCandidates\(path, ctx\?\.cwd \|\| cwd\), /, "the read tool opens one of readCandidates' places");
	const pi = await import(pathToFileURL(join(dist, "core", "tools", "path-utils.js")).href);
	const answer = (fn) => { try { return fn(); } catch (error) { return error.code ?? "error"; } };
	const inputs = ["a/b.md", "@a/b.md", "~", "~/x/SKILL.md", "/x/../y/SKILL.md", "a\u00A0b.md", "a\u2003b\u202Fc.md", "a\u3000.md", "Screenshot 2026-12-22 at 10.03.04 AM.png", "Capture d'\u00e9cran.png", "cafe\u0301 d'or 9.00 pm.txt", "file:///tmp/e%20x.md", "file:///tmp/a%E3%80%80b.md", "file:///tmp/it's%20here/10.03%20AM.png", "file:///tmp/%2Fslash", "file:///tmp/bad%E0.md", " x.md", "~user/x.md"];
	for (const input of inputs) assert.deepEqual(answer(() => readCandidates(input, "/workspace")), answer(() => pi.readCandidates(input, "/workspace").map((c) => c.absolutePath)), JSON.stringify(input));
	// A skill whose folder holds a plain space, read by a spelling with a Unicode one: pi opens the skill's own file (the
	// path as written names nothing), so it is noted.
	const root = tempDir("pi-skills-read-");
	const file = join(root, "skills", "fix it", "SKILL.md");
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, "---\nname: fix-it\n---\n");
	assert.equal(resolveReadArg("skills/fix\u3000it/SKILL.md", root), file);
	assert.equal(pi.resolveReadPath("skills/fix\u3000it/SKILL.md", root), file, "pi's own lookup agrees");
	const s = createSkillsUsed({ cwd: root });
	const api = fakeApi();
	s.factories[0].factory(api);
	s.setSkills([{ name: "fix-it", filePath: file }], { workspace: root });
	api.handlers.tool_result({ toolName: "read", isError: false, input: { path: "skills/fix\u3000it/SKILL.md" } });
	assert.deepEqual(api.entries, [[SKILL_USED_TYPE, { name: "fix-it", tier: "repository" }]]);
	// The spelling as written wins where it names an entry of its own, as in pi: then the skill was not read.
	const other = join(root, "skills", "fix\u3000it", "SKILL.md");
	mkdirSync(dirname(other));
	writeFileSync(other, "other");
	assert.equal(resolveReadArg("skills/fix\u3000it/SKILL.md", root), other);
	assert.equal(pi.resolveReadPath("skills/fix\u3000it/SKILL.md", root), other);
});
