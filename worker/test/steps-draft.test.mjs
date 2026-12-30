import assert from "node:assert/strict";
import { test } from "node:test";
import { JOB_DATA_VERSION, jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { REQUEST_TODO_STEPS_MAX, requestStepAsked, requestStepsWith } from "../src/request-contract.mjs";
import { STEPS_DRAFT_FILES, STEPS_DRAFT_FILE_BYTES, STEPS_DRAFT_ITEM_BYTES, STEPS_DRAFT_KEEP_MS, STEPS_DRAFT_RUN_MS, STEPS_DRAFT_WAIT_MS, stepsDraftDigest, stepsDraftMember, stepsDraftStands, stepsWanted, storedStepsDraft } from "../src/steps-draft.mjs";
import { filesNamed, pathNamed, readItemText } from "../src/steps-draft-read.mjs";
import { STEPS_DRAFT_MAX_TOKENS, stepsDraftRequestBytes } from "../src/task-draft-cost.mjs";
import { isPlanDraft, isStepsDraft, isTaskDraft, stepsDraftJobId } from "../src/task-draft-ref.mjs";
import { STEPS_DRAFT_MAX_TOKENS as RUNNER_TOKENS, STEPS_LIMITS, executeStepsDraft } from "../../image/runner/src/steps-draft.mjs";

// Issue #1743 (INT-STEPS-DRAFTS): which steps pi can be asked for, what it is shown for them and what is made of its answer.
const COMMAND = { do: "Copy the 2 values", where: { kind: "computer", name: "Terminal" }, command: "op read x | gh secret set X" };

test("a step can be asked for when it only names another place or lost what it held, and is still to do", () => {
	const todo = { steps: [
		{ text: "Run the command from docs/live-test.md", done: false },
		{ text: "Do what this issue says", done: false },
		{ text: "Order 2 batteries", done: false },
		{ text: "Run the command from docs/other.md", done: true },
		{ text: "Copy the values", done: false, where: { kind: "computer", name: "Terminal" }, lost: "command" },
		{ text: "Run it from docs/a.md", done: false, where: { kind: "computer", name: "Terminal" }, command: "ls" },
	] };
	assert.deepEqual(stepsWanted(todo), [1, 2, 5]);
	for (const none of [null, {}, { steps: [] }]) assert.deepEqual(stepsWanted(none), []);
	assert.equal(stepsDraftMember({ stands: { forge: "github", repo: "acme/web" } }), "github:acme/web");
	for (const none of [null, {}, { stands: {} }, { stands: { forge: "local", repo: "/srv/x" } }, { stands: { forge: "github" } }]) assert.equal(stepsDraftMember(none), null);
});

test("the new steps stand where the old ones were, and an answer for a step nobody asked for is none", () => {
	const steps = ["Run the command from docs/a.md", "Say it is done"];
	const second = { ...COMMAND, do: "Look at them" };
	assert.deepEqual(requestStepsWith(steps, [1], [{ for: 1, step: COMMAND }, { for: 1, step: second }]), { steps: [COMMAND, second, "Say it is done"], from: [null, null, 2], problems: [] });
	assert.ok(!JSON.stringify(requestStepsWith(steps, [1], [{ for: 1, step: { ...COMMAND, source: "pi", more: 1 } }]).steps).match(/more|source/), "a key it was not given is left out");
	const many = Array.from({ length: REQUEST_TODO_STEPS_MAX }, (_, i) => (i === 0 ? steps[0] : `Step ${i}`));
	for (const [had, said] of [[steps, []], [steps, null], [steps, [{ for: 2, step: COMMAND }]], [steps, [{ for: 1, step: "Run the command from docs/a.md" }]], [steps, [{ for: 1, step: COMMAND, more: 1 }]], [many, [{ for: 1, step: COMMAND }, { for: 1, step: second }]]]) {
		assert.ok(requestStepsWith(had, [1], said).problems.length > 0, JSON.stringify(said));
	}
	assert.deepEqual(requestStepAsked({ ...COMMAND, source: { path: "a", from: 1, to: 2 }, lost: undefined }), COMMAND, "what the worker added is not shown to the model");
});

test("a path is looked up among the commit's files, and a bare name only where one file has it", () => {
	const paths = ["docs/live-test.md", "README.md", "web/README.md", "ops/keys.md"];
	assert.deepEqual(filesNamed(["docs/live-test.md", "keys.md", "./README.md"], paths), ["docs/live-test.md", "ops/keys.md", "README.md"]);
	assert.deepEqual(filesNamed(["live-test.md", "docs/live-test.md", "gone.md"], paths), ["docs/live-test.md"]);
	assert.deepEqual(filesNamed(["README.md"], ["a/README.md", "b/README.md"]), [], "of two neither, since the wrong one holds another command");
	assert.equal(filesNamed(["a", "b", "c", "d"], ["a", "b", "c", "d"]).length, STEPS_DRAFT_FILES);
	for (const bad of ["../etc/passwd", "a/../b", "-rf", "a:b", "a\\b", "a\u202Eb", "a\nb", "", "x".repeat(201)]) assert.equal(pathNamed(bad), null, JSON.stringify(bad));
});

test("the item's own text is read by its forge, never more of it than the bound, and none where the forge keeps no plain text", async () => {
	const asked = [];
	const request = async (...args) => { asked.push(args); return asked.length === 1 ? { data: { title: "T", body: "é".repeat(STEPS_DRAFT_ITEM_BYTES) } } : { title: "T", body: "text", description: "words" }; };
	const long = await readItemText({ kind: "github", repo: "acme/web", number: 9, request });
	assert.ok(Buffer.byteLength(long.text) <= STEPS_DRAFT_ITEM_BYTES && !long.text.includes("\uFFFD"));
	assert.equal((await readItemText({ kind: "forgejo", repo: "acme/a b", number: 9, request })).text, "text");
	assert.equal((await readItemText({ kind: "gitlab", repo: "acme/sub/api", number: 9, change: true, request })).text, "words");
	assert.deepEqual(asked.map((a) => a.slice(0, 2).filter((x) => typeof x === "string")), [["GET /repos/{owner}/{repo}/issues/{issue_number}"], ["GET", "/repos/acme/a%20b/issues/9"], ["GET", "/projects/acme%2Fsub%2Fapi/merge_requests/9"]]);
	assert.equal(await readItemText({ kind: "azure", repo: "a/b/c", number: 9, request }), null);
	assert.equal(await readItemText({ kind: "github", repo: "acme/web", number: 9, request: async () => ({ data: { title: "T", body: " " } }) }), null);
	assert.equal(asked.length, 3);
});

test("the runner's limits are the worker's, and the bytes the console weighs hold the least request it makes, and not much more", async () => {
	assert.deepEqual([STEPS_LIMITS.files, STEPS_LIMITS.fileBytes, STEPS_LIMITS.itemBytes, STEPS_LIMITS.steps, RUNNER_TOKENS], [STEPS_DRAFT_FILES, STEPS_DRAFT_FILE_BYTES, STEPS_DRAFT_ITEM_BYTES, REQUEST_TODO_STEPS_MAX, STEPS_DRAFT_MAX_TOKENS]);
	const chat = { provider: "x", id: "m", api: "anthropic-messages", maxTokens: 9999, contextWindow: 1_000_000 };
	const long = "word \"quoted\" command\n".repeat(2000);
	for (const steps of [["Run the command from docs/a.md"], ["Run the command from docs/a.md", { ...COMMAND, command: "a \"b\"\n".repeat(200) }], Array(8).fill("Do ```what``` docs/a.md says, é")]) {
		let least = 0;
		const input = { version: 1, request: { text: long, summary: long, details: [] }, steps, wanted: [1], files: [1, 2, 3].map((n) => ({ path: `docs/${"p".repeat(190)}${n}.md`, text: long })), item: { title: "T".repeat(300), text: long } };
		const got = await executeStepsDraft({ input, provider: "x", model: "m", capMicros: 1, env: {}, runtime: { getModel: () => chat }, bound: (_call, _model, context) => { least = Buffer.byteLength(JSON.stringify(context)); return Infinity; } });
		assert.equal(got.refused, "cost-cap");
		const over = stepsDraftRequestBytes({ steps }) - least;
		assert.ok(over >= 0 && over < 1200, `${over} over at ${steps.length} steps`);
	}
});

const RECORD = { v: 1, id: "a".repeat(16), at: "2026-12-29T10:00:00.000Z", by: "sam", state: "running", same: "b".repeat(64), question: "c".repeat(64), generation: 2, member: "github:acme/web", provider: "anthropic", model: "claude-x", capMicros: 200_000, startedAt: "2026-12-29T10:01:00.000Z" };
test("a kept ask is rebuilt from its closed fields, one that does not read is none, and the clock ends what nobody ended", () => {
	assert.deepEqual(storedStepsDraft(JSON.stringify({ ...RECORD, extra: 1 })), RECORD);
	for (const over of [{ v: 2 }, { id: "x" }, { state: "done" }, { at: "x" }, { by: "" }, { same: "x" }, { question: "x" }, { generation: 0 }, { member: "local:/srv" }, { member: "acme/web" }, { model: "" }, { capMicros: 0 }, { capMicros: 1_000_001 }, { startedAt: undefined }]) assert.equal(storedStepsDraft(JSON.stringify({ ...RECORD, ...over })), null, JSON.stringify(over));
	assert.equal(storedStepsDraft("{"), null);
	const at = Date.parse(RECORD.at);
	const pending = { ...RECORD, state: "pending" };
	assert.deepEqual([STEPS_DRAFT_WAIT_MS, STEPS_DRAFT_WAIT_MS + 1].map((ms) => stepsDraftStands(pending, at + ms).state), ["pending", "expired"]);
	assert.deepEqual([STEPS_DRAFT_RUN_MS, STEPS_DRAFT_RUN_MS + 1].map((ms) => stepsDraftStands(RECORD, Date.parse(RECORD.startedAt) + ms).state), ["running", "lost"]);
	assert.equal(stepsDraftStands(RECORD, at + STEPS_DRAFT_KEEP_MS + 1), null);
	const same = stepsDraftDigest(RECORD);
	assert.equal(stepsDraftDigest({ ...RECORD, by: "ada" }), same, "whoever presses");
	assert.notEqual(stepsDraftDigest({ ...RECORD, generation: 3 }), same);
});

test("its job is a task draft about steps, at a version an older worker leaves to a newer one", () => {
	const data = { kind: "task-draft", taskDraft: { id: RECORD.id, steps: true } };
	assert.deepEqual([isTaskDraft(data), isStepsDraft(data), isPlanDraft(data), stepsDraftJobId(RECORD.id)], [true, true, false, `steps-draft-${RECORD.id}`]);
	assert.equal(withJobDataVersion(data).dataVersion, 33);
	assert.ok(jobDataNewer({ ...data, dataVersion: JOB_DATA_VERSION + 1 }));
});
