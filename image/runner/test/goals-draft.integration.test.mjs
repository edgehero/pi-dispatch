/**
 * Issue #1674: a look at the goals on a real runner and a real pi model runtime, behind the real guard at the catalog's real
 * prices, with a stand-in at the providers' own addresses (fixtures/draft-provider.mjs).
 *
 * Gated like loaded.integration.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { GOALS_CAP_MICROS, GOALS_INPUT, goalsDraftJob, verifyGoalsDraft } from "./fixtures/goals-draft-smoke.mjs";
import { INPUT as TASK_INPUT } from "./fixtures/task-draft-smoke.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

let pi = null;
let importError = null;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`a look at the goals is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;
const job = (over = {}) => goalsDraftJob({ root: tempDir("goals-draft-job-"), ownProcesses: true, ...over });

test("the image's own proof of the capability holds on this source", { skip }, async () => {
	await verifyGoalsDraft({ ownProcesses: true });
	assert.match(readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8"), /\n\t\t\tgoalsDraft\)[\s\S]*?--network none[\s\S]*?\/fixtures\/goals-draft-smoke\.mjs[\s\S]*?'\^goals draft capability holds\$'/, "and the image's own check runs it");
});

test("the largest input there can be fits the forty cents a look ships with, at three models' real prices", { skip }, async () => {
	const input = {
		...GOALS_INPUT,
		goals: Array.from({ length: 60 }, (_, i) => ({ key: `g${i + 1}`, name: `${"A goal with a long name ".repeat(4)}${i}`, why: "What it is for. ".repeat(30).trim(), day: "2027-01-15", helps: [], open: 5, done: 5 })),
		tasks: Array.from({ length: 200 }, (_, i) => ({ key: `t${i + 1}`, project: "shop", goal: null, title: `${"A task with a long title ".repeat(8)}${i}` })),
	};
	await Promise.all([["anthropic", "claude-sonnet-5-5"], ["anthropic", "claude-haiku-4-5"], ["google", "gemini-2.5-flash"]].map(async ([provider, model]) => {
		const got = await job({ provider, model, input });
		assert.deepEqual([got.code, got.signed, got.line?.answerDraftDigest, got.draft?.changes.length > 0], [0, true, got.digest, true], `${model}: ${got.out.slice(-1500)}`);
		assert.ok(got.line.tokens.cost * 1e6 <= GOALS_CAP_MICROS && got.line.tokens.costRefused === 0 && got.line.tokens.boundExceeded === 0, `${model}: ${JSON.stringify(got.line.tokens)}`);
	}));
});

test("no cap, another mode beside it or an input of another shape refuses it before any call", { skip }, async () => {
	const beside = async (path, text) => {
		const root = tempDir("goals-draft-job-");
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
		return goalsDraftJob({ root, ownProcesses: true });
	};
	for (const got of await Promise.all([job({ env: { PI_MAX_COST_MICROS: undefined } }), beside("job/task-draft.json", JSON.stringify(TASK_INPUT)), job({ input: { ...GOALS_INPUT, version: 2 } })])) {
		assert.deepEqual([got.code, got.line?.reason, got.requests.length, got.draft], [2, "task-draft-invalid", 0, null], got.out.slice(-1500));
	}
});
