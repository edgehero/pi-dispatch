import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createJobModelRuntime } from "../src/model-runtime.mjs";
import { createSkillsUsed, SKILL_USED_TYPE, SKILLS_REPORTED_TYPE } from "../src/skills-used.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { trackPiRefreshes } from "./helpers/track-pi-refreshes.mjs";

// Issue #1201 on a real pi session: a scripted offline model reads a repository skill's file with pi's own read tool,
// and the session file holds the runner's marker and its note of the skill, as the worker's tail will read them. Skips
// where pi cannot load, as report-progress.test.mjs does, and fails instead under PI_DISPATCH_REQUIRE_LOADER_TESTS=1.

let loaderModule;
let pi;
let piAi;
let importError;
try {
	loaderModule = await import("../src/loader.mjs");
	pi = await import("@earendil-works/pi-coding-agent");
	trackPiRefreshes(pi.ModelRuntime);
	piAi = await import("@earendil-works/pi-ai");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`skills-used integration tests are REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const PROVIDER = "pd-notes-fake";
const MODEL_ID = "fake-1";
const USAGE = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

async function scriptedRuntime(root, api, script) {
	const agentDir = join(root, "agent");
	mkdirSync(agentDir, { recursive: true });
	const modelsPath = join(agentDir, "models.json");
	const definition = { id: MODEL_ID, name: "fake", api, reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 };
	writeFileSync(modelsPath, `${JSON.stringify({ providers: { [PROVIDER]: { apiKey: "pd-notes-fake-key", baseUrl: "http://127.0.0.1:1", api, models: [definition] } } })}\n`);
	const modelRuntime = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, agentDir, modelsPath });
	let n = 0;
	modelRuntime.registerProvider(PROVIDER, {
		api,
		streamSimple(model) {
			const content = script[Math.min(n, script.length - 1)];
			n += 1;
			const stopReason = content.some((part) => part.type === "toolCall") ? "toolUse" : "stop";
			const stream = piAi.createAssistantMessageEventStream();
			queueMicrotask(() => stream.push({ type: "done", reason: stopReason, message: { role: "assistant", content, api: model.api, provider: model.provider, model: model.id, usage: USAGE, stopReason, timestamp: Date.now() } }));
			return stream;
		},
	});
	await modelRuntime.refresh({ allowNetwork: false });
	return { agentDir, modelRuntime, model: modelRuntime.getModel(PROVIDER, MODEL_ID) };
}

test("a real session: reading a repository skill's file appends the marker and one note of it; reading it again adds none", { skip }, async () => {
	const root = tempDir("pd-notes-");
	const workspace = join(root, "workspace");
	const jobPi = join(root, "job", "pi");
	mkdirSync(workspace, { recursive: true });
	mkdirSync(join(jobPi, "skills", "fix"), { recursive: true });
	const skillFile = join(jobPi, "skills", "fix", "SKILL.md");
	writeFileSync(skillFile, "---\nname: fix\ndescription: Fix the issue the job was given.\n---\n\nRead the issue, change the code, run the tests.\n");
	const guardrailsPath = join(root, "HARD_RULES.md");
	writeFileSync(guardrailsPath, "## Operating rules\n");
	const outboxProtocolPath = join(root, "OUTBOX_PROTOCOL.md");
	writeFileSync(outboxProtocolPath, "## Outbox\n");

	const skillsUsed = createSkillsUsed({ cwd: workspace });
	const loader = await loaderModule.buildLoadedResourceLoader({ cwd: workspace, jobPiDir: jobPi, guardrailsPath, outboxProtocolPath, packagePaths: [], extensionFactories: skillsUsed.factories });
	const { skills } = loader.getSkills();
	assert.ok(skills.some((s) => s.name === "fix"), "the fixture's skill loaded");
	skillsUsed.setSkills(skills, { packages: [], jobPi, triggerSkills: join(root, "job", "trigger-skills"), overlay: join(root, "pi-global"), workspace });

	const read = (id) => ({ type: "toolCall", id, name: "read", arguments: { path: skillFile } });
	const runtime = await scriptedRuntime(root, "pd-notes-api-1", [[read("r1")], [read("r2")], [{ type: "text", text: "done" }]]);
	const sessionManager = pi.SessionManager.create(workspace, join(root, "sessions"));
	const { session } = await pi.createAgentSession({ cwd: workspace, agentDir: runtime.agentDir, modelRuntime: runtime.modelRuntime, model: runtime.model, settingsManager: pi.SettingsManager.inMemory({}), sessionManager, resourceLoader: loader });
	try {
		await session.prompt("fix it");
		const lines = readFileSync(sessionManager.getSessionFile(), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
		const custom = lines.filter((entry) => entry.type === "custom").map((entry) => [entry.customType, entry.data]);
		assert.deepEqual(custom, [[SKILLS_REPORTED_TYPE, { reporting: true }], [SKILL_USED_TYPE, { name: "fix", tier: "repository" }]], "the marker first, then the skill once");
		const sent = JSON.stringify(lines.filter((entry) => entry.type === "message").map((entry) => entry.message));
		assert.ok(!sent.includes(SKILL_USED_TYPE) && !sent.includes(SKILLS_REPORTED_TYPE), "no note is a message the model reads");
		assert.ok(!lines.some((entry) => entry.type === "message" && entry.message?.role === "custom"), "and none became a custom message");
		assert.deepEqual(skillsUsed.used(), [{ name: "fix", tier: "repository" }]);
	} finally {
		session.dispose();
	}
});
