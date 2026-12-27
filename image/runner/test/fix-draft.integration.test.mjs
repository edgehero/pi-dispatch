/**
 * Issue #1314: a drafted fix on a real runner and a real pi model runtime, behind the real guard at the catalog's real prices, with a
 * stand-in at the providers' own addresses (fixtures/draft-provider.mjs).
 *
 * Gated like loaded.integration.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { FIX_CAP_MICROS, FIX_INPUT, fixDraftJob, verifyFixDraft } from "./fixtures/fix-draft-smoke.mjs";
import { INPUT as TASK_INPUT } from "./fixtures/task-draft-smoke.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

let pi = null;
let importError = null;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`a drafted fix is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;
const job = (over = {}) => fixDraftJob({ root: tempDir("fix-draft-job-"), ownProcesses: true, ...over });

test("the image's own proof of the capability holds on this source", { skip }, async () => {
	await verifyFixDraft({ ownProcesses: true });
	assert.match(readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8"), /\n\t\t\tfixDraft\)[\s\S]*?--network none[\s\S]*?\/fixtures\/fix-draft-smoke\.mjs[\s\S]*?'\^fix draft capability holds\$'/, "and the image's own check runs it");
});

test("the largest input there can be fits 20 cents on each of five models at its real price, with the end of every question in it", { skip }, async () => {
	const input = { ...FIX_INPUT, instructions: "i".repeat(1900), room: 99, skill: "s ".repeat(8000), excerpts: Array.from({ length: 8 }, (_, i) => ({ key: `r${i + 1}`, text: `${"a plan of it\n".repeat(1200)}QUESTION-${i + 1}?` })) };
	await Promise.all([["anthropic", "claude-opus-5-5"], ["anthropic", "claude-sonnet-5-5"], ["anthropic", "claude-haiku-4-5"], ["openai", "gpt-6-luna"], ["google", "gemini-2.5-flash"]].map(async ([provider, model]) => {
		const got = await job({ provider, model, input });
		assert.deepEqual([got.code, got.signed, got.line?.answerDraftDigest, got.draft?.runs], [0, true, got.digest, ["r1", "r2"]], `${model}: ${got.out.slice(-1500)}`);
		for (let i = 1; i <= 8; i += 1) assert.ok(got.requests[0].raw.includes(`QUESTION-${i}?`), `${model}: question ${i}`);
		assert.ok(got.line.tokens.cost * 1e6 <= FIX_CAP_MICROS && got.line.tokens.costRefused === 0 && got.line.tokens.boundExceeded === 0, `${model}: ${JSON.stringify(got.line.tokens)}`);
	}));
});

test("an answer that is no draft and a provider that refuses hand in nothing", { skip }, async () => {
	const talks = await job({ answers: ["I would use ISO dates."] });
	assert.deepEqual([talks.code, talks.line.reason, talks.line.answerDraftDigest, talks.draft, talks.requests.length], [0, "stop", undefined, null, 2]);
	const refused = await job({ env: { DRAFT_PROVIDER_STATUS: "400" } });
	assert.ok(refused.code !== 0 && refused.line.answerDraftDigest === undefined && refused.draft === null, refused.out.slice(-1500));
});

test("no cap, another mode beside it or an input of another shape refuses the draft before any call", { skip }, async () => {
	const beside = async (path, text) => {
		const root = tempDir("fix-draft-job-");
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
		return fixDraftJob({ root, ownProcesses: true });
	};
	for (const got of await Promise.all([job({ env: { PI_MAX_COST_MICROS: undefined } }), beside("job/task-draft.json", JSON.stringify(TASK_INPUT)), job({ input: { ...FIX_INPUT, version: 2 } })])) {
		assert.deepEqual([got.code, got.line?.reason, got.requests.length, got.draft], [2, "fix-draft-invalid", 0, null], got.out.slice(-1500));
	}
});
