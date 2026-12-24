import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseForkEnv, parseRunnerEnv, parseRunThinkingLevel, THINKING_LEVELS } from "../src/config.mjs";
import { createJobModelRuntime } from "../src/model-runtime.mjs";
import { EXIT_POLICY } from "../src/outcome.mjs";
import { recordRunThinkingLevel, requestedThinkingLevel, thinkingExitField, transcriptThinkingLevel } from "../src/thinking.mjs";
import { RESIDENT_REFUSED_ENV } from "../src/resident.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { sessionFixture, scriptedSession } from "./helpers/recover-session.mjs";

// Issue #1409: a trigger's `run.thinkingLevel` reaches the runner as PI_RUN_THINKING_LEVEL, a REQUEST pi clamps to the
// attempt's model, where a fork's PI_THINKING_LEVEL is a choice the runner refuses a model for. These hold the parse, the
// clamp on a real pinned session, the transcript's record of a level that differs on a resume, the exit line's field, and
// the image's declaration of the capability with its verification.

let deps;
let importError;
try {
	deps = { pi: await import("@earendil-works/pi-coding-agent"), piAi: await import("@earendil-works/pi-ai"), loaderModule: await import("../src/loader.mjs"), createJobModelRuntime };
} catch (error) { importError = error; }
if (!deps && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`thinking level tests require pinned pi: ${importError}`);
const skip = deps ? false : "pi not installed; CI runs the pinned tests";
const base = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-x", PI_MAX_TURNS: "10" };
const policy = (error) => error.piDispatchExit === EXIT_POLICY;

test("PI_RUN_THINKING_LEVEL is read as one of pi's seven, absent is null, and it never rides beside a fork's level", () => {
	assert.equal(parseRunnerEnv(base).runThinkingLevel, null, "absent: pi's own default, as before");
	assert.equal(parseRunnerEnv(base).thinkingLevel, null);
	for (const level of THINKING_LEVELS) {
		const cfg = parseRunnerEnv({ ...base, PI_RUN_THINKING_LEVEL: level });
		assert.deepEqual([cfg.runThinkingLevel, cfg.thinkingLevel, requestedThinkingLevel(cfg)], [level, null, level], level);
	}
	for (const bad of ["", "HIGH", " high", "auto", "ultra"]) assert.throws(() => parseRunnerEnv({ ...base, PI_RUN_THINKING_LEVEL: bad }), policy, JSON.stringify(bad));
	assert.throws(() => parseRunnerEnv({ ...base, PI_THINKING_LEVEL: "high", PI_RUN_THINKING_LEVEL: "high" }), policy, "one level per job, never a choice between two");
	assert.equal(parseRunThinkingLevel({}), null);
	assert.equal(requestedThinkingLevel(parseForkEnv({ PI_THINKING_LEVEL: "low" })), "low", "a fork's chosen level is still the one it asks for");
	assert.equal(requestedThinkingLevel({ thinkingLevel: null, runThinkingLevel: null }), null);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_RUN_THINKING_LEVEL"), "a resident is no trigger's job: the variable is refused there, as a fork's is");
});

test("the exit line's field is the level the session started at, and only on a job that asked for one", () => {
	assert.deepEqual(thinkingExitField("xhigh", "high"), { thinkingLevel: "high" });
	assert.deepEqual(thinkingExitField(null, "medium"), {}, "a job that asked for none writes the line it always wrote");
	assert.deepEqual(thinkingExitField("xhigh", undefined), {});
});

test("a resumed transcript gets a trigger's level written down when it differs, and nothing when it is the same or holds none", () => {
	const appended = [];
	const manager = (entries, level) => ({ getBranch: () => entries, buildSessionContext: () => ({ thinkingLevel: level }), appendThinkingLevelChange: (l) => appended.push(l) });
	assert.equal(transcriptThinkingLevel(manager([{ type: "thinking_level_change", thinkingLevel: "medium" }], "medium")), "medium");
	assert.equal(transcriptThinkingLevel(manager([{ type: "message" }], "off")), null, "no entry: pi records the level itself");
	assert.equal(recordRunThinkingLevel(manager([], "medium"), { before: "medium", effective: "high" }), true);
	assert.equal(recordRunThinkingLevel(manager([], "high"), { before: "high", effective: "high" }), false);
	assert.equal(recordRunThinkingLevel(manager([], null), { before: null, effective: "high" }), false);
	assert.deepEqual(appended, ["high"]);
});

test("on a real pinned session a trigger's level runs at the nearest one the model has: never refused, up first, off without reasoning", { skip }, async () => {
	const cases = [
		// A reasoning model with no xhigh mapping: pi's own search finds no higher level, so the nearest below.
		[{ reasoning: true }, "xhigh", "high"],
		// A model that has it runs at it.
		[{ reasoning: true }, "low", "low"],
		// Up first when both a higher and a lower level exist: the residual the design calls out.
		[{ reasoning: true, thinkingLevelMap: { xhigh: null, max: "max" } }, "xhigh", "max"],
		// A model without reasoning runs with it off.
		[{ reasoning: false }, "xhigh", "off"],
	];
	for (const [model, requested, effective] of cases) {
		const f = sessionFixture(tempDir("run-thinking-"));
		const sessionManager = deps.pi.SessionManager.open(f.sessionFile, join(f.root, "session"), f.workspace);
		const active = await scriptedSession(deps, f, { api: `pi-dispatch-thinking-${requested}-${effective}`, script: [[{ type: "text", text: "done" }]], sessionManager, ...model, thinkingLevel: requested });
		try {
			assert.equal(active.session.thinkingLevel, effective, `${requested} on reasoning=${model.reasoning}`);
			assert.deepEqual(thinkingExitField(requested, active.session.thinkingLevel), { thinkingLevel: effective });
			await active.session.prompt("go");
			if (model.reasoning) assert.equal(active.contexts[0].reasoning, effective, "the provider receives the clamped level");
		} finally { active.session.dispose(); }
	}
});

test("Astra's pinned API and ChatGPT maps clamp every trigger level on a real session, including their different minimums", { skip }, async () => {
	// Read the published artifact: the cost fixtures deliberately omit thinking maps, and a copied map could go stale
	// while the job's actual model changed. The scripted transport keeps every call offline and free.
	for (const provider of ["openai", "openai-codex"]) {
		const path = new URL(`./providers/data/${provider}.json`, import.meta.resolve("@earendil-works/pi-ai"));
		const catalog = JSON.parse(readFileSync(path, "utf8"));
		const model = Object.values(catalog).flatMap(Object.values).find((row) => row.id === "gpt-6.3-astra");
		assert.ok(model, `${provider}'s pinned Astra row`);
		for (const requested of THINKING_LEVELS) {
			const effective = requested === "off" || requested === "minimal"
				? provider === "openai" ? "low" : "minimal"
				: requested;
			const f = sessionFixture(tempDir("astra-thinking-"));
			const sessionManager = deps.pi.SessionManager.open(f.sessionFile, join(f.root, "session"), f.workspace);
			const active = await scriptedSession(deps, f, { api: `pi-dispatch-astra-${provider}-${requested}`, script: [[{ type: "text", text: "done" }]], sessionManager, reasoning: model.reasoning, thinkingLevelMap: model.thinkingLevelMap, thinkingLevel: requested });
			try {
				assert.equal(active.session.thinkingLevel, effective, `${provider}: ${requested}`);
				await active.session.prompt("go");
				assert.equal(active.contexts[0].reasoning, effective);
				assert.deepEqual(thinkingExitField(requested, active.session.thinkingLevel), { thinkingLevel: effective });
			} finally { active.session.dispose(); }
		}
	}
});

test("on a real resumed transcript pi runs a trigger's level but writes nothing, so the runner writes the level that ran", { skip }, async () => {
	const f = sessionFixture(tempDir("run-thinking-resume-"));
	const first = deps.pi.SessionManager.open(f.sessionFile, join(f.root, "session"), f.workspace);
	first.appendThinkingLevelChange("medium");
	first.appendMessage({ role: "user", content: "earlier request", timestamp: 1 });
	const sessionManager = deps.pi.SessionManager.open(f.sessionFile, join(f.root, "session"), f.workspace);
	const before = transcriptThinkingLevel(sessionManager);
	assert.equal(before, "medium");
	const active = await scriptedSession(deps, f, { api: "pi-dispatch-thinking-resume", script: [[{ type: "text", text: "done" }]], sessionManager, reasoning: true, thinkingLevel: "high" });
	try {
		assert.equal(active.session.thinkingLevel, "high", "the explicit level wins over the transcript's");
		assert.equal(transcriptThinkingLevel(sessionManager), "medium", "and pi wrote nothing of it: the gap this closes");
		assert.equal(recordRunThinkingLevel(sessionManager, { before, effective: active.session.thinkingLevel }), true);
		assert.equal(deps.pi.SessionManager.open(f.sessionFile, join(f.root, "session"), f.workspace).buildSessionContext().thinkingLevel, "high", "the next resume reads the level that ran");
	} finally { active.session.dispose(); }
});

test("the image declares runThinkingLevel and verify-image.sh proves it offline with the baked parser and pi's clamp", () => {
	const docker = readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8");
	const script = readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8");
	assert.match(docker, /LABEL dev\.pi-dispatch\.capabilities="[^"\n]*\brunThinkingLevel\b/);
	assert.match(script, /\n\t\t\trunThinkingLevel\)[\s\S]*?--network none[\s\S]*?parseRunThinkingLevel[\s\S]*?clampThinkingLevel[\s\S]*?\|\| fail "the image declares runThinkingLevel/);
	const runJob = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	// The level rides the session's options as asked, and only a fork's is asserted against the model.
	assert.match(runJob, /\.\.\.\(requestedThinkingLevel\(cfg\) !== null && \{ thinkingLevel: requestedThinkingLevel\(cfg\) \}\)/);
	assert.match(runJob, /assertThinkingLevel\(model, cfg\.thinkingLevel\)/);
	assert.doesNotMatch(runJob, /assertThinkingLevel\(model, cfg\.runThinkingLevel\)|assertThinkingLevel\(model, requestedThinkingLevel/);
	// Every line written once the session exists carries the field: the decided one, SIGTERM's, the catch path's, and the one a
	// wait begins with, which is what the run ended with if it is closed there (issue #1567).
	assert.equal(runJob.split("...thinkingExitFields()").length - 1, 4);
	// A trigger's level on a resumed transcript is written down: the transcript's level is read BEFORE pi opens the session,
	// and the level that ran is recorded after it, for a trigger's level only (a fork records its own settings).
	const before = runJob.indexOf("const thinkingBefore = cfg.runThinkingLevel !== null && !cfg.fork && sessionResumed ? transcriptThinkingLevel(sessionManager) : null;");
	const session = runJob.indexOf("({ session } = await createAgentSession({");
	const recorded = runJob.indexOf("if (cfg.runThinkingLevel !== null && !cfg.fork) recordRunThinkingLevel(sessionManager, { before: thinkingBefore, effective });");
	assert.ok(before !== -1 && session !== -1 && recorded !== -1, "the read, the session and the record are all there");
	assert.ok(before < session && session < recorded, "read before the session opens, recorded after it");
});
