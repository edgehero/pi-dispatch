/**
 * Issue #1358 part 2: a draft of a task on a real runner and a real pi model runtime, behind the real guard at the catalog's real
 * prices, with a stand-in at the providers' own addresses (fixtures/draft-provider.mjs). The repository tries every way in that pi knows.
 *
 * Gated like loaded.integration.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { ANSWER, CAP_MICROS, INPUT, LOOK, PICTURES_CAP_MICROS, PICTURES_INPUT, draftJob, fencesOf, pictureBytes, shownIn, verifyTaskDraft, verifyTaskDraftPictures } from "./fixtures/task-draft-smoke.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

let pi = null;
let importError = null;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`a draft of a task is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;
const job = (over = {}) => draftJob({ root: tempDir("task-draft-job-"), ownProcesses: true, ...over });

test("the image's own proof of the capability holds on this source", { skip }, async () => {
	await verifyTaskDraft({ ownProcesses: true });
	assert.match(readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8"), /\n\t\t\ttaskDraft\)[\s\S]*?--network none[\s\S]*?\/fixtures\/task-draft-smoke\.mjs[\s\S]*?'\^task draft capability holds\$'/, "and the image's conformance script runs it");
});

test("the image's own proof that a draft sees its pictures holds on this source, and an input that names one that is not there is refused (issue #1697)", { skip }, async () => {
	await verifyTaskDraftPictures({ ownProcesses: true });
	assert.match(readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8"), /\n\t\t\ttaskDraftPictures\)[\s\S]*?--network none[\s\S]*?\/fixtures\/task-draft-smoke\.mjs pictures[\s\S]*?'\^task draft pictures capability holds\$'/);
	const missing = await job({ capMicros: PICTURES_CAP_MICROS, input: PICTURES_INPUT, pictures: { "task-picture-1.jpg": pictureBytes(1) } });
	assert.deepEqual([missing.code !== 0, missing.requests.length, missing.draft], [true, 0, null], missing.out.slice(-1500));
	// What the most dear of the models New task may name leaves out is said, and never sent.
	const dear = await job({ model: "claude-opus-5-6", capMicros: PICTURES_CAP_MICROS, input: PICTURES_INPUT, pictures: { "task-picture-1.jpg": pictureBytes(1), "task-picture-2.jpg": pictureBytes(2) }, env: { DRAFT_PROVIDER_TOKENS: JSON.stringify({ input: 6_000, output: 200 }) } });
	assert.equal(dear.code, 0, dear.out.slice(-1500));
	assert.deepEqual([shownIn(dear.requests.at(-1)).length, dear.draft.pictures], [dear.draft.pictures.seen, { seen: dear.draft.pictures.seen, ...(dear.draft.pictures.seen < 2 && { why: "cost" }) }]);
	assert.ok(dear.line.tokens.cost * 1e6 <= PICTURES_CAP_MICROS && dear.line.tokens.costRefused === 0, JSON.stringify(dear.line.tokens));
});

test("on each of five models at its real price, five cents read two files and make a draft, signed", { skip }, async () => {
	const files = { "src/export/button.js": `BUTTON-SOURCE\n${"const a = 1; // a line of it\n".repeat(400)}`, "src/export/rows.js": `ROWS-SOURCE\n${"const b = 2; // a line of it\n".repeat(400)}` };
	for (const [provider, model] of [["anthropic", "claude-sonnet-5-5"], ["anthropic", "claude-haiku-4-5"], ["anthropic", "claude-haiku-5-5"], ["openai", "gpt-6-luna"], ["google", "gemini-2.5-flash"]]) {
		const got = await job({ provider, model, files });
		assert.deepEqual([got.code, got.signed, got.line?.answerDraftDigest, got.draft?.automation], [0, true, got.digest, "automation-2"], `${model}: ${got.out.slice(-1500)}`);
		assert.ok(fencesOf(got.requests.at(-1)).inside.includes("BUTTON-SOURCE") && fencesOf(got.requests.at(-1)).inside.includes("ROWS-SOURCE"), model);
		assert.deepEqual([got.requests.at(-1).max, got.line.tokens.costRefused, got.line.tokens.boundExceeded, got.line.tokens.costUnanswered], [2048, 0, 0, 0], model);
		assert.ok(got.line.tokens.cost * 1e6 <= CAP_MICROS && got.line.tokens.calls === got.requests.length, `${model}: ${JSON.stringify(got.line.tokens)}`);
	}
});

test("a call billed past its bound ends the draft: nothing is handed in, and the line says so", { skip }, async () => {
	const got = await job({ model: "claude-haiku-5-5", env: { DRAFT_PROVIDER_TOKENS: JSON.stringify({ input: 60_000, output: 40 }) } });
	assert.deepEqual([got.code, got.line.reason, got.line.answerDraftDigest, got.draft, got.requests.length], [2, "cost-cap", undefined, null, 1], got.out.slice(-1500));
	assert.equal(got.line.tokens.boundExceeded, 1);
});

test("an answer that is no draft, and a provider that refuses, hand in nothing; the refusal's own words, which quote the person's, are not on the line", { skip }, async () => {
	const talks = await job({ model: "claude-haiku-5-5", look: ["NONE"], answers: ["I would start with the button."] });
	assert.deepEqual([talks.code, talks.line.reason, talks.line.answerDraftDigest, talks.draft, talks.requests.map((r) => r.look)], [0, "stop", undefined, null, [true, false, false]]);
	const refused = await job({ env: { DRAFT_PROVIDER_STATUS: "400" } });
	assert.ok(refused.code !== 0 && refused.line.answerDraftDigest === undefined && refused.draft === null, refused.out.slice(-1500));
	assert.ok(!refused.out.includes("clicked twice"), "no word of the person's in the job's log");
});

test("no cap, another mode beside it or an input of another shape refuses the draft before any call", { skip }, async () => {
	const beside = async (path, text) => {
		const root = tempDir("task-draft-job-");
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
		return draftJob({ root, ownProcesses: true });
	};
	const council = JSON.stringify({ version: 1 });
	for (const got of [await job({ env: { PI_MAX_COST_MICROS: undefined } }), await beside("job/merge-review.json", JSON.stringify({ version: 1, head: "a".repeat(40) })), await job({ input: { ...INPUT, version: 2 } })]) {
		assert.deepEqual([got.code, got.line?.reason, got.requests.length, got.draft], [2, "task-draft-invalid", 0, null], got.out.slice(-1500));
	}
	const both = await beside("job/council.json", council);
	assert.deepEqual([both.code, both.requests.length, both.draft], [2, 0, null]);
	assert.ok(LOOK && ANSWER);
});
