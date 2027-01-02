import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { NO_TURN_LIMIT_IN_CONTAINER, turnsForContainer } from "../../../worker/src/no-limit.mjs";
import { warningThreshold } from "../src/cost-warning.mjs";
import { parseRunnerEnv } from "../src/config.mjs";
import { NO_TURN_LIMIT } from "../src/turn-budget.mjs";
import { chatServer, jobTree, runRealJob } from "./helpers/real-job.mjs";

/**
 * Issue #1456, end to end: the real run-job.mjs with the real pi (helpers/real-job.mjs) and a scripted model, told what the
 * worker tells a job whose operator lifted the turn limit. A run goes past the default 30 turns and ends by what is left:
 * when it is done, when it is idle, and when it is stopped. The same script under a limit of 30 is the control.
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
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the lifted turn limit is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const TURNS = 35;
const step = { toolCall: { name: "ls", arguments: { path: "." } } };
const wire = String(turnsForContainer("none"));

async function run(replies, env, options = () => ({})) {
	const server = await chatServer({ replies });
	try {
		const root = jobTree({ base: server.base });
		writeFileSync(join(root, "session", "current.jsonl"), "");
		return { ...(await runRealJob(root, { PI_SESSION_FILE: "/session/current.jsonl", PI_DISPATCH_TEST_HIDE_PROBES: "1", ...env }, options(server))), calls: server.calls() };
	} finally {
		await server.close();
	}
}

test("the worker and the runner spell the number that stands for no turn limit alike, and every runner's parse takes it", () => {
	assert.equal(NO_TURN_LIMIT, NO_TURN_LIMIT_IN_CONTAINER);
	assert.equal(wire, "9007199254740991");
	// The parse every published runner does (`String(parseInt(raw)) === raw`, a safe integer of 1 or more), and the warning's
	// arithmetic, which is exact for it: a runner from before this change reads a limit it never reaches.
	assert.equal(parseRunnerEnv({ PI_PROVIDER: "anthropic", PI_MODEL: "claude-x", PI_MAX_TURNS: wire }).maxTurns, NO_TURN_LIMIT);
	assert.ok(Number.isSafeInteger(warningThreshold(NO_TURN_LIMIT)) && warningThreshold(NO_TURN_LIMIT) > 6e15);
	// The word itself never crosses: this runner refuses it as every one before it did.
	assert.throws(() => parseRunnerEnv({ PI_PROVIDER: "anthropic", PI_MODEL: "claude-x", PI_MAX_TURNS: "none" }), /invalid PI_MAX_TURNS/);
});

test("a run with no turn limit goes past 30 turns and stops when it is done, saying nothing of a limit", { skip, timeout: 120_000 }, async () => {
	const { code, exit, lines, stdout, stderr, calls } = await run([...Array(TURNS).fill(step), { content: "done" }], { PI_MAX_TURNS: wire });
	assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
	assert.deepEqual([exit.turns, calls], [TURNS + 1, TURNS + 1]);
	assert.equal(Object.hasOwn(exit.tokens, "turnsWarned"), false, "no limit was watched, so the line says nothing of a warning");
	assert.deepEqual(lines.filter((line) => line.event === "cost_warning" || line.event === "turn_budget_exceeded"), []);
	assert.equal(stdout.includes(wire), false, "the number that stands for it is printed nowhere");
});

test("the same run under a limit of 30 is stopped there", { skip, timeout: 120_000 }, async () => {
	const { code, exit, calls } = await run([...Array(TURNS).fill(step), { content: "done" }], { PI_MAX_TURNS: "30" });
	assert.deepEqual([code, exit.reason, calls], [2, "turn_budget", 30]);
	assert.equal(exit.tokens.turnsWarned, 1);
});

test("a run with no turn limit that goes quiet after 30 turns is stopped as idle, its hung command ended once before that", { skip, timeout: 120_000 }, async () => {
	const { exit, stderr, calls } = await run([...Array(32).fill(step), { toolCall: { name: "bash", arguments: { command: "sleep 60" } } }], { PI_MAX_TURNS: wire, PI_JOB_IDLE_MS: "3000" });
	// Issue #1850: the first command that hangs is ended alone and the model is asked again. It hangs the same way, and that ends the run.
	assert.deepEqual([exit?.code, exit?.reason, calls], [2, "idle", 34], `${JSON.stringify(exit)}\n${stderr}`);
	assert.ok(exit.turns > 30, `${exit.turns} turns`);
});

test("a run with no turn limit is stopped from outside after 30 turns, as Stop does", { skip, timeout: 120_000 }, async () => {
	const { code, exit, calls } = await run([...Array(32).fill(step), { toolCall: { name: "bash", arguments: { command: "sleep 15" } } }], { PI_MAX_TURNS: wire }, (server) => ({
		whenStarted: (child) => {
			const look = setInterval(() => {
				if (server.calls() < 33) return;
				clearInterval(look);
				child.kill("SIGTERM");
			}, 50);
			child.on("close", () => clearInterval(look));
		},
	}));
	assert.equal(code, 143, JSON.stringify(exit));
	assert.equal(calls, 33);
	assert.equal(exit.reason, "terminated");
});
