import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeLogSink } from "../../../worker/src/run-history.mjs";
import { put, runRealJob } from "./helpers/real-job.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1136, end to end: a resident on the real run-job.mjs with the real pi (helpers/real-job.mjs), and no model,
 * no key and no provider auth anywhere in its tree. A pure test says what resident.mjs decides; only this says that the
 * pinned pi dispatches a command with no model pinned, that only the image's own extensions load, and what the line
 * says on each way a resident ends.
 *
 * The image's own tier is the agent dir's `extensions/` under HOME (`<root>/home/.pi/agent/extensions` here,
 * `/home/pi/.pi/agent/extensions` in the image), which the harness does not move: it is not a mount.
 *
 * Gated like loader.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`resident mode is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const KEY = "fedcba9876543210".repeat(4);

/**
 * A resident's tree: no /job, no session, no overlay, no models.json and no auth.json, only the guardrails the image
 * bakes and the image's extension, whose commands record what they saw in `marks/`. `serve` runs until it is stopped and
 * holds a timer, as a resident's heartbeat does; `once` returns; `boom` throws.
 */
function residentTree() {
	const root = tempDir("pi-dispatch-resident-");
	for (const dir of ["home/.pi/agent/extensions", "workspace", "opt/pi-dispatch", "tmp", "marks"]) mkdirSync(join(root, dir), { recursive: true });
	writeFileSync(join(root, "opt", "pi-dispatch", "HARD_RULES.md"), "## HARD_RULES.md\n");
	const marks = join(root, "marks");
	writeFileSync(
		join(root, "home", ".pi", "agent", "extensions", "resident.js"),
		[
			`import { writeFileSync } from "node:fs";`,
			`const mark = (name, value) => writeFileSync(${JSON.stringify(marks)} + "/" + name, JSON.stringify(value));`,
			`// A heartbeat, started when the module loads: a resident's code holds a timer from its first moment.`,
			`setInterval(() => {}, 1000);`,
			`export default function (pi) {`,
			`	pi.registerCommand("serve", { description: "runs until stopped", handler: async (args, ctx) => {`,
			`		mark("serve", { args, name: process.env.PI_RESIDENT_NAME ?? null, heartbeat: process.env.PI_RESIDENT_HEARTBEAT ?? null, model: ctx.model?.provider ?? null });`,
			`		await new Promise(() => {});`,
			`	} });`,
			`	pi.registerCommand("once", { description: "returns", handler: async () => mark("once", true) });`,
			`	pi.registerCommand("boom", { description: "throws", handler: async () => { throw new Error("resident handler boom"); } });`,
			`}`,
		].join("\n"),
	);
	return root;
}

/** The environment the worker gives a resident that lists no models: no PI_PROVIDER, no PI_MODEL, a cap of 0. */
const residentEnv = (overrides = {}) => ({
	PI_PROVIDER: undefined,
	PI_MODEL: undefined,
	PI_RESIDENT: "1",
	PI_RESIDENT_NAME: "triage",
	PI_RESIDENT_HEARTBEAT: "/run/pi-dispatch/heartbeat/beat",
	PI_RESIDENT_SEGMENT_END_MS: String(Date.now() + 3_600_000),
	PI_MAX_COST_MICROS: "0",
	PI_JOB_ID: "pi-resident-triage",
	...overrides,
});

/** Resolve once `path` exists, polling; reject after `ms`. */
async function until(path, ms = 30_000) {
	const started = Date.now();
	while (!existsSync(path)) {
		if (Date.now() - started > ms) throw new Error(`${path} never appeared`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

/** Whether the worker's own sink verifies the run's line under `key`. */
async function verified(stdout, key = KEY) {
	const sink = makeLogSink({ logsDir: "/nonexistent", enabled: false, fs: { mkdirSync() {} } })("real", { exitKey: key });
	sink.write(Buffer.from(stdout));
	return (await sink.close()).exitAuth;
}

test("keyless: a resident with no model, no key and no provider auth dispatches its command, and SIGTERM ends it on a signed line, 143", { skip, timeout: 60_000 }, async () => {
	const root = residentTree();
	// The segment ends now, so the backstop is a minute away: the worker's SIGTERM, a few seconds in, comes first.
	const { code, signal, exit, lines, stdout, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "serve one two", PI_RESIDENT_SEGMENT_END_MS: String(Date.now()) }), {
		key: KEY,
		whenStarted: (child) => until(join(root, "marks", "serve")).then(() => child.kill("SIGTERM")),
	});
	assert.equal(signal, null, `the handler ran: ${stderr}`);
	assert.equal(code, 143, `${JSON.stringify(exit)}\n${stderr}`);
	assert.equal(exit.reason, "terminated", "not the backstop: its minute had not passed");
	assert.equal(exit.by, undefined, "the runner's own line, not the supervisor's");
	assert.equal(await verified(stdout), "verified");
	const seen = JSON.parse(readFileSync(join(root, "marks", "serve"), "utf8"));
	assert.deepEqual(seen, { args: "one two", name: "triage", heartbeat: "/run/pi-dispatch/heartbeat/beat", model: "unknown" }, "the arguments verbatim, the name and the beat file's path passed through, and pi's placeholder model");
	assert.ok(lines.some((line) => line.event === "command_dispatch" && line.command === "serve"));
	assert.ok(lines.some((line) => line.event === "resident_mode" && line.name === "triage"));
	assert.equal(lines.some((line) => line.event === "activity_watch"), false, "no activity watch");
	assert.equal(exit.tokens?.calls ?? 0, 0, "nothing was called");
});

test("a return is command-completed, exit 0, and the runner exits though the resident's code still holds a timer", { skip, timeout: 60_000 }, async () => {
	const root = residentTree();
	const { code, exit, stdout, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "once" }), { key: KEY });
	assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
	assert.equal(exit.reason, "command-completed");
	assert.equal(JSON.parse(readFileSync(join(root, "marks", "once"), "utf8")), true);
	assert.equal(await verified(stdout), "verified");
});

test("a thrown handler is command-error, exit 1", { skip, timeout: 60_000 }, async () => {
	const root = residentTree();
	const { code, exit, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "boom" }), { key: KEY });
	assert.equal(code, 1, `${JSON.stringify(exit)}\n${stderr}`);
	assert.equal(exit.reason, "command-error");
});

test("an unregistered command is refused before anything is spent: exit 2, command-unregistered", { skip, timeout: 60_000 }, async () => {
	const root = residentTree();
	const { code, exit, lines, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "nope" }), { key: KEY });
	assert.equal(code, 2, `${JSON.stringify(exit)}\n${stderr}`);
	assert.equal(exit.reason, "command-unregistered");
	assert.equal(lines.some((line) => line.event === "command_dispatch"), false);
});

test("only the image's own extensions load: not the repository's, the overlay's or the job tree's, nor any of their module bodies (a staged package is refused before, by PI_PACKAGES)", { skip, timeout: 60_000 }, async () => {
	const root = residentTree();
	const marks = join(root, "marks");
	const tier = (name) => `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(join(marks, `${name}-loaded`))}, "1");\nexport default function (pi) {\n\tpi.registerCommand(${JSON.stringify(`${name}-cmd`)}, { description: "t", handler: async () => {} });\n}\n`;
	put(root, "/workspace/.pi/extensions/repository.js", tier("repository"));
	put(root, "/opt/pi-global/extensions/overlay.js", tier("overlay"));
	put(root, "/job/pi/extensions/index.js", tier("job"));
	// A context file and a skill in the same tiers, which a resident reads no more than their extensions.
	put(root, "/workspace/AGENTS.md", "# context\n");
	put(root, "/job/pi/skills/flow/SKILL.md", "---\nname: flow\ndescription: a flow\n---\nDo it.\n");
	writeFileSync(join(root, "home", ".pi", "agent", "extensions", "list.js"), `import { writeFileSync } from "node:fs";\nexport default function (pi) {\n\tpi.registerCommand("list", { description: "t", handler: async (args, ctx) => { writeFileSync(${JSON.stringify(join(marks, "list"))}, JSON.stringify(pi.getCommands().map((c) => c.name).sort())); } });\n}\n`);
	for (const name of ["repository", "overlay", "job"]) {
		const { code, exit, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: `${name}-cmd` }), { key: KEY });
		assert.equal(code, 2, `${name}: ${JSON.stringify(exit)}\n${stderr}`);
		assert.equal(exit.reason, "command-unregistered", name);
	}
	const { code, exit, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "list" }), { key: KEY });
	assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
	assert.deepEqual(JSON.parse(readFileSync(join(marks, "list"), "utf8")).filter((name) => name.endsWith("-cmd") || ["serve", "once", "boom", "list"].includes(name)), ["boom", "list", "once", "serve"]);
	for (const name of ["repository", "overlay", "job"]) assert.equal(existsSync(join(marks, `${name}-loaded`)), false, `the ${name} tier's module never ran`);
	assert.equal(exit.loaded.at, "ready");
	assert.deepEqual(exit.loaded.tiers.other, [2, 0, 0, 0, 0, 0, 0, 0], "two extensions, both the image's, and no skill, prompt or theme anywhere");
});

test("the backstop: a segment that ended over a minute ago is closed by the runner itself, on a signed line, code 0", { skip, timeout: 60_000 }, async () => {
	const root = residentTree();
	const { code, exit, lines, stdout, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "serve", PI_RESIDENT_SEGMENT_END_MS: "1" }), { key: KEY });
	assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
	assert.equal(exit.reason, "resident-segment-backstop");
	assert.equal(await verified(stdout), "verified");
	assert.ok(lines.some((line) => line.event === "resident_segment_backstop" && line.segmentEndMs === 1));
});

test("a resident handed a job input is refused before anything loads: exit 2, naming the input", { skip, timeout: 60_000 }, async () => {
	const root = residentTree();
	for (const [key, value] of [["PI_SESSION_FILE", "/session/current.jsonl"], ["PI_JOB_IDLE_MS", "600000"], ["PI_PACKAGES", "/opt/pi-global/packages/lint"]]) {
		const { code, exit, lines, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "serve", [key]: value }), { key: KEY });
		assert.equal(code, 2, `${key}: ${JSON.stringify(exit)}\n${stderr}`);
		assert.match(exit.message, new RegExp(key), key);
		assert.equal(lines.some((line) => line.event === "resident_mode"), false, `${key}: refused before the mode was taken`);
		assert.equal(existsSync(join(root, "marks", "serve")), false, `${key}: the command never ran`);
	}
});

test("a HOME under one of a resident's own mounts is refused before pi reads its models, credentials or extensions from it", { skip, timeout: 60_000 }, async () => {
	const root = residentTree();
	const { code, exit, lines, stderr } = await runRealJob(root, residentEnv({ PI_COMMAND: "serve", HOME: "/state/home" }), { key: KEY });
	assert.equal(code, 2, `${JSON.stringify(exit)}\n${stderr}`);
	assert.match(exit.message, /under \/state$/);
	assert.ok(lines.some((line) => line.event === "resident_mode"), "refused as a resident, after the mode was taken");
	assert.equal(lines.some((line) => line.event === "usage_meter"), false, "before the model runtime, which reads auth.json and models.json from the agent dir, and so before the meter");
	assert.equal(existsSync(join(root, "marks", "serve")), false);
});

test("the resident loader: the image's extensions and nothing else, and none from under a resident's own mounts", { skip }, async () => {
	const { buildResidentResourceLoader } = await import("../src/loader.mjs");
	const root = tempDir("pi-dispatch-resident-loader-");
	const agentDir = join(root, "agent");
	const cwd = join(root, "cwd");
	const ext = (name) => `export default function (pi) {\n\tpi.registerCommand(${JSON.stringify(name)}, { description: "t", handler: async () => {} });\n}\n`;
	put(root, "/agent/extensions/own.js", ext("own"));
	put(root, "/agent/extensions/nested/index.js", ext("nested"));
	put(root, "/agent/skills/s/SKILL.md", "---\nname: s\ndescription: s\n---\nDo it.\n");
	put(root, "/agent/prompts/p.md", "---\ndescription: p\n---\nDo it.\n");
	put(root, "/agent/AGENTS.md", "# global context\n");
	put(root, "/cwd/.pi/extensions/repo.js", ext("repo"));
	put(root, "/cwd/AGENTS.md", "# context\n");
	put(root, "/rules.md", "## floor\n");
	const loader = await buildResidentResourceLoader({ agentDir, cwd, guardrailsPath: join(root, "rules.md"), settingsManager: pi.SettingsManager.inMemory({}), log: () => {} });
	assert.deepEqual(loader.getExtensions().extensions.map((extension) => extension.path).sort(), [join(agentDir, "extensions", "nested", "index.js"), join(agentDir, "extensions", "own.js")]);
	assert.deepEqual(loader.getSkills().skills, []);
	assert.deepEqual(loader.getPrompts().prompts, []);
	assert.deepEqual(loader.getAgentsFiles().agentsFiles, []);
	assert.deepEqual(loader.getAppendSystemPrompt(), ["## floor\n"], "the guardrails are the floor, as for a job");
	// A link the image bakes into its own extensions folder that points into /state is refused, not followed.
	await assert.rejects(
		buildResidentResourceLoader({ agentDir, cwd, guardrailsPath: join(root, "rules.md"), settingsManager: pi.SettingsManager.inMemory({}), log: () => {}, realpath: (path) => (path.endsWith("own.js") ? "/state/own.js" : path) }),
		(error) => error?.piDispatchExit === 2 && /under \/state$/.test(error.message),
	);
});
