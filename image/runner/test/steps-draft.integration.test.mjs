/**
 * Issue #1743: a request's steps written on a real runner and a real pi model runtime, behind the real guard at the catalog's real
 * prices, with a stand-in at the providers' own addresses (fixtures/draft-provider.mjs).
 *
 * Gated like loaded.integration.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { STEPS_CAP_MICROS, STEPS_INPUT, stepsDraftJob, verifyStepsDraft } from "./fixtures/steps-draft-smoke.mjs";
import { INPUT as TASK_INPUT } from "./fixtures/task-draft-smoke.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

let pi = null;
let importError = null;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`a request's steps are REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;
const job = (over = {}) => stepsDraftJob({ root: tempDir("steps-draft-job-"), ownProcesses: true, ...over });

test("the image's own proof of the capability holds on this source", { skip }, async () => {
	await verifyStepsDraft({ ownProcesses: true });
	assert.match(readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8"), /\n\t\t\tstepsDraft\)[\s\S]*?--network none[\s\S]*?\/fixtures\/steps-draft-smoke\.mjs[\s\S]*?'\^steps draft capability holds\$'/, "and the image's own check runs it");
});

test("the largest input there can be fits the twenty cents it ships with, at three models' real prices, and still shows the command", { skip }, async () => {
	const [file] = STEPS_INPUT.files;
	const filler = "A line that says nothing about it at all.\n".repeat(700);
	const input = { ...STEPS_INPUT, request: { text: "Words. ".repeat(4000), summary: "More. ".repeat(4000), details: [] }, steps: ["Run the command from docs/live-test.md, it copies EMAIL and PASSWORD", STEPS_INPUT.steps[1]], files: [{ ...file, text: `${filler}${file.text}${filler}` }, { path: "docs/b.md", text: filler }, { path: "docs/c.md", text: filler }], item: { title: "T", text: filler } };
	await Promise.all([["anthropic", "claude-sonnet-5-5"], ["anthropic", "claude-haiku-4-5"], ["google", "gemini-2.5-flash"]].map(async ([provider, model]) => {
		const got = await job({ provider, model, input });
		assert.deepEqual([got.code, got.signed, got.line?.answerDraftDigest, got.draft?.steps.length], [0, true, got.digest, 1], `${model}: ${got.out.slice(-1500)}`);
		assert.ok(got.line.tokens.cost * 1e6 <= STEPS_CAP_MICROS && got.line.tokens.costRefused === 0 && got.line.tokens.boundExceeded === 0, `${model}: ${JSON.stringify(got.line.tokens)}`);
		assert.ok(got.requests[0].raw.includes("op read"), `${model}: the part of a long file that the step's own words lead to`);
	}));
});

test("no cap, another mode beside it or an input of another shape refuses it before any call", { skip }, async () => {
	const beside = async (path, text) => {
		const root = tempDir("steps-draft-job-");
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
		return stepsDraftJob({ root, ownProcesses: true });
	};
	for (const got of await Promise.all([job({ env: { PI_MAX_COST_MICROS: undefined } }), beside("job/task-draft.json", JSON.stringify(TASK_INPUT)), job({ input: { ...STEPS_INPUT, version: 2 } })])) {
		assert.deepEqual([got.code, got.line?.reason, got.requests.length, got.draft], [2, "task-draft-invalid", 0, null], got.out.slice(-1500));
	}
});
