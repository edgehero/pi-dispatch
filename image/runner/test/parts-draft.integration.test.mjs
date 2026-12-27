/**
 * Issue #1668: a proposal of a project's parts on a real runner and a real pi model runtime, behind the real guard at the catalog's real
 * prices, with a stand-in at the providers' own addresses (fixtures/draft-provider.mjs).
 *
 * Gated like loaded.integration.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { PARTS_INPUT, partsDraftJob, verifyPartsDraft } from "./fixtures/parts-draft-smoke.mjs";
import { CAP_MICROS, INPUT as TASK_INPUT } from "./fixtures/task-draft-smoke.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

let pi = null;
let importError = null;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`a proposal of parts is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;
const job = (over = {}) => partsDraftJob({ root: tempDir("parts-draft-job-"), ownProcesses: true, ...over });

test("the image's own proof of the capability holds on this source", { skip }, async () => {
	await verifyPartsDraft({ ownProcesses: true });
	assert.match(readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8"), /\n\t\t\tpartsDraft\)[\s\S]*?--network none[\s\S]*?\/fixtures\/parts-draft-smoke\.mjs[\s\S]*?'\^parts draft capability holds\$'/, "and the image's own check runs it");
});

test("the largest input there can be fits the five cents a draft ships with, at three models' real prices", { skip }, async () => {
	const one = (n) => ({ key: `repo-${n}`, name: `acme/r${n}`, folders: Array.from({ length: 400 }, (_, i) => `src/a-folder-with-a-name/number-${i}/ (${i} files)`), labels: Array.from({ length: 100 }, (_, i) => `area/label-${i}`), readme: "A shop that sells things. ".repeat(300) });
	const input = { ...PARTS_INPUT, repositories: [1, 2, 3, 4, 5].map(one) };
	await Promise.all([["anthropic", "claude-sonnet-5-5"], ["anthropic", "claude-haiku-4-5"], ["google", "gemini-2.5-flash"]].map(async ([provider, model]) => {
		const got = await job({ provider, model, input });
		assert.deepEqual([got.code, got.signed, got.line?.answerDraftDigest, got.draft?.parts.length], [0, true, got.digest, 2], `${model}: ${got.out.slice(-1500)}`);
		assert.ok(got.line.tokens.cost * 1e6 <= CAP_MICROS && got.line.tokens.costRefused === 0 && got.line.tokens.boundExceeded === 0, `${model}: ${JSON.stringify(got.line.tokens)}`);
	}));
});

test("no cap, another mode beside it or an input of another shape refuses it before any call", { skip }, async () => {
	const beside = async (path, text) => {
		const root = tempDir("parts-draft-job-");
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
		return partsDraftJob({ root, ownProcesses: true });
	};
	for (const got of await Promise.all([job({ env: { PI_MAX_COST_MICROS: undefined } }), beside("job/task-draft.json", JSON.stringify(TASK_INPUT)), job({ input: { ...PARTS_INPUT, version: 2 } })])) {
		assert.deepEqual([got.code, got.line?.reason, got.requests.length, got.draft], [2, "task-draft-invalid", 0, null], got.out.slice(-1500));
	}
});
