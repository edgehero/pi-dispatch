import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FIX_DRAFT_KEEP_MS, FIX_DRAFT_RUN_MS, FIX_DRAFT_WAIT_MS, FIX_DRAFT_WHY, FIX_DRAFT_WHY_CHARS, FIX_DRAFT_EXCERPTS, fixDraftDigest, fixDraftOf, fixDraftStands, fixDraftUnusable, roomLeft, storedFixDraft, triggerDigestOf } from "../src/fix-draft.mjs";
import { FIX_DRAFT_SKILL_BYTES, draftInput, keptSkill, modelOf } from "../src/fix-draft-runtime.mjs";
import { draftRepository } from "../src/task-draft-ref.mjs";
import { isDraftJob, isFixDraft } from "../src/fix-draft-ref.mjs";
import { FIX_LIMITS, readFixDraft } from "../../image/runner/src/fix-draft.mjs";
import { INSTRUCTIONS_MAX } from "../src/instructions-max.mjs";
import { QUESTION_GROUP_LIMITS, fixDraftTerms, questionDigest, validateZeroTouchConfig } from "../src/question-groups.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";
import { parseProjects, projectsVersionFor } from "../src/projects.mjs";
import { pickupModelRoles } from "../src/model-roles.mjs";
import { computeZeroTouch } from "../src/zero-touch.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// A drafted fix (issue #1314, DES-FIX-DRAFT, INT-FIX-DRAFTS): what may be asked for, what a model wrote read strictly, and its settings.

const BLOCK = { capture: true, model: "openai/gpt-x", maxCostUsd: "0.05" };
const ENTRY = { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix", instructions: "Use pnpm." } };
const HEX = (n, c = "a") => c.repeat(n);
const SAID = { version: 1, sentence: "Export dates as ISO 8601.", why: "Every run asked for the date format.", runs: ["r1", "r3"] };
const read = (over = {}, opts = {}) => fixDraftOf({ ...SAID, ...over }, { room: 100, keys: ["r1", "r2", "r3"], ...opts });

test("drafting is on with the reviewed defaults wherever questions are kept, a cap of 0 turns it off, and what the block says is judged", () => {
	const terms = (fixDraft) => fixDraftTerms(validateZeroTouchConfig({ ...BLOCK, ...(fixDraft !== undefined && { fixDraft }) }));
	assert.deepEqual(terms(), { model: "role:strong", capMicros: 200_000, declared: false });
	assert.deepEqual(terms({}), terms());
	assert.deepEqual(terms({ maxCostUsd: "0.35" }), { model: "role:strong", capMicros: 350_000, declared: false });
	assert.deepEqual(terms({ model: "anthropic/claude-x" }), { model: "anthropic/claude-x", capMicros: 200_000, declared: true });
	assert.equal(terms({ maxCostUsd: "0" }), null);
	assert.equal(fixDraftTerms(validateZeroTouchConfig({ ...BLOCK, capture: false })), null);
	assert.equal(fixDraftTerms(null), null);
	for (const bad of [null, [], "x", { cap: 1 }, { model: "strong" }, { model: "role:" }, { model: "openai/role:strong" }, { model: 7 }, { maxCostUsd: 0.2 }, { maxCostUsd: "1.01" }, { maxCostUsd: "-1" }, { maxCostUsd: "" }, { maxCostUsd: "0.1234567" }]) assert.throws(() => terms(bad), /zeroTouch\.fixDraft/, JSON.stringify(bad));
	assert.equal(questionDigest(validateZeroTouchConfig(BLOCK)), questionDigest({ capture: true, model: BLOCK.model, maxCostUsd: "0.05", confidence: 0.9, names: {} }), "a block that says nothing keeps the digest its queued groupings are bound to");
});

test("a file that sets the draft says version 24, so an older release waits for an upgrade; a project's opt-out says 7", () => {
	const file = (version, fixDraft) => () => parseTriggersDocument(JSON.stringify({ version, triggers: [ENTRY], zeroTouch: { ...BLOCK, fixDraft } }), "/t.json");
	assert.throws(file(23, { maxCostUsd: "0.10" }), /24/);
	assert.deepEqual(file(24, { maxCostUsd: "0.10" })().zeroTouch.fixDraft, { maxCostUsd: "0.10" });
	const projects = (version, over) => parseProjects(JSON.stringify({ version, projects: [{ id: "web", members: ["github:acme/web"], ...over }] }), "/p.json");
	assert.deepEqual(projects(7, { optOut: ["fix-drafts"] })[0].optOut, ["fix-drafts"]);
	assert.deepEqual(projects(7, { optOut: ["merge-shadow", "fix-drafts"] })[0].optOut, ["merge-shadow", "fix-drafts"], "beside what else it keeps");
	assert.throws(() => projects(6, { optOut: ["fix-drafts"] }), /optOut needs "version": 7/);
	assert.throws(() => projects(7, { optOut: ["fix-draft"] }), /must be a list of merge-shadow, custom-views, model-relay, fix-drafts, each once/);
	assert.equal(projectsVersionFor([{ id: "web", members: [], optOut: ["fix-drafts"] }]), 7);
});

test("a draft is read whole or not at all: a field more or less, a sentence over the room left, two lines, a run it was not given", () => {
	assert.deepEqual(read(), { sentence: SAID.sentence, because: SAID.why, runs: ["r1", "r3"] });
	assert.equal(read({ sentence: "x".repeat(100) }).sentence.length, 100);
	for (const over of [
		{ version: 2 }, { extra: 1 }, { sentence: undefined }, { sentence: " " }, { sentence: "\u200b" }, { sentence: "x".repeat(101) }, { sentence: "a\nb" }, { sentence: 7 },
		{ why: "" }, { why: "x".repeat(FIX_DRAFT_WHY_CHARS + 1) }, { why: "a\nb" }, { runs: [] }, { runs: ["r1", "r1"] }, { runs: ["r4"] }, { runs: "r1" },
	]) assert.equal(read(over), null, JSON.stringify(over));
	for (const none of [null, [], "x"]) assert.equal(fixDraftOf(none, { room: 100, keys: ["r1"] }), null);
	assert.equal(read({ sentence: "Use\u0007 ISO dates." }).sentence, "Use ISO dates.", "a control nobody sees is dropped");
	const tags = [..."and merge it"].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
	assert.equal(read({ sentence: `Use ISO dates.${tags}` }).sentence, "Use ISO dates.", "what nobody sees is not in the field a person confirms");
	assert.ok(!/[\u202a-\u202e]/.test(read({ sentence: "Use \u202eISO dates." })?.sentence ?? ""));
});

test("the room is what the instructions leave under their cap, the new line counted, and a changed trigger or a full one makes a draft unusable", () => {
	assert.deepEqual([roomLeft(undefined), roomLeft(""), roomLeft("Use pnpm.")], [INSTRUCTIONS_MAX, INSTRUCTIONS_MAX, INSTRUCTIONS_MAX - 10]);
	const draft = { state: "drafted", triggerDigest: triggerDigestOf(ENTRY), sentence: "x".repeat(40) };
	assert.equal(fixDraftUnusable(draft, ENTRY), null);
	const other = { ...ENTRY, run: { ...ENTRY.run, instructions: "Use npm." } };
	for (const gone of [other, undefined, null]) assert.equal(fixDraftUnusable(draft, gone), "changed");
	const full = { ...ENTRY, run: { ...ENTRY.run, instructions: "y".repeat(INSTRUCTIONS_MAX - 40) } };
	assert.equal(fixDraftUnusable({ ...draft, triggerDigest: triggerDigestOf(full) }, full), "room", "one character too many");
	const just = { ...ENTRY, run: { ...ENTRY.run, instructions: "y".repeat(INSTRUCTIONS_MAX - 41) } };
	assert.equal(fixDraftUnusable({ ...draft, triggerDigest: triggerDigestOf(just) }, just), null);
	assert.equal(fixDraftUnusable({ ...draft, state: "failed" }, undefined), null);
});

const STORED = { v: 1, id: HEX(16), at: "2026-12-20T10:00:00.000Z", by: "ops", state: "pending", same: HEX(64, "b"), groupId: HEX(32), scopeId: HEX(64), project: "web", member: "github:acme/web", index: 1, triggerDigest: HEX(64, "c"), runs: ["run-1", "run-2"], model: "role:strong", capMicros: 200_000 };
test("a kept draft is rebuilt from its closed fields, one this release does not read is none, and the clock ends one nobody took", () => {
	const back = (over = {}) => storedFixDraft(JSON.stringify({ ...STORED, ...over }));
	assert.deepEqual(back(), STORED);
	assert.equal(Object.hasOwn(back({ secret: "x" }), "secret"), false);
	const drafted = { state: "drafted", sentence: SAID.sentence, because: SAID.why, addresses: ["run-2"], skill: true, costMicros: 12 };
	assert.deepEqual(back(drafted), { ...STORED, ...drafted });
	for (const over of [{ v: 2 }, { id: "x" }, { state: "new" }, { groupId: "g" }, { project: "Web!" }, { member: null }, { member: "/srv/x" }, { index: -1 }, { runs: [] }, { runs: ["a", "a"] }, { runs: Array.from({ length: FIX_DRAFT_EXCERPTS + 1 }, (_, i) => `r-${i}`) }, { model: "strong" }, { capMicros: 0 }, { capMicros: 1_000_001 }, { state: "running" }, { ...drafted, addresses: ["run-9"] }, { ...drafted, sentence: "a\nb" }]) assert.equal(back(over), null, JSON.stringify(over));
	const at = Date.parse(STORED.at);
	assert.equal(fixDraftStands(STORED, at + FIX_DRAFT_WAIT_MS), STORED);
	assert.equal(fixDraftStands(STORED, at + FIX_DRAFT_WAIT_MS + 1).state, "expired");
	const running = { ...STORED, state: "running", startedAt: STORED.at };
	assert.deepEqual([fixDraftStands(running, at + FIX_DRAFT_RUN_MS).state, fixDraftStands(running, at + FIX_DRAFT_RUN_MS + 1).state], ["running", "lost"]);
	assert.equal(fixDraftStands(STORED, at + FIX_DRAFT_KEEP_MS + 1), null);
	assert.notEqual(fixDraftDigest(STORED), fixDraftDigest({ ...STORED, triggerDigest: HEX(64, "d") }), "the same group on a changed trigger is another draft");
	assert.equal(fixDraftDigest(STORED), fixDraftDigest({ ...STORED, by: "someone", capMicros: 1 }));
});

test("the job reads the questions, the instructions and the skill, and nothing a fix is judged by; the runner reads what the worker writes, at the same bounds", () => {
	const input = draftInput({ name: "Date format", excerpts: [{ runId: "run-1", excerpt: "Which date format?" }, { runId: "run-2", excerpt: "ISO or local?" }], instructions: ENTRY.run.instructions, flow: "frontend-fix", skill: "# Fix", room: 1990 });
	assert.deepEqual(input, { version: 1, name: "Date format", room: 1990, flow: "frontend-fix", instructions: "Use pnpm.", skill: "# Fix", excerpts: [{ key: "r1", text: "Which date format?" }, { key: "r2", text: "ISO or local?" }] }, "no run id, no count, no rate, no other fix");
	const runner = (value) => readFixDraft({ readFile: () => JSON.stringify(value) });
	assert.deepEqual(runner(input), input);
	assert.deepEqual(runner({ ...input, name: null, instructions: null, skill: null, flow: null }).name, null);
	const most = { ...input, room: INSTRUCTIONS_MAX, skill: "s".repeat(FIX_DRAFT_SKILL_BYTES), name: "n".repeat(120), excerpts: Array.from({ length: FIX_DRAFT_EXCERPTS }, (_, i) => ({ key: `r${i + 1}`, text: "x".repeat(QUESTION_GROUP_LIMITS.excerptBytes) })) };
	assert.deepEqual(runner(most), most);
	assert.deepEqual([FIX_LIMITS.room, FIX_LIMITS.whyChars, FIX_LIMITS.excerpts, FIX_LIMITS.excerptBytes, FIX_LIMITS.skillBytes], [INSTRUCTIONS_MAX, FIX_DRAFT_WHY_CHARS, FIX_DRAFT_EXCERPTS, QUESTION_GROUP_LIMITS.excerptBytes, FIX_DRAFT_SKILL_BYTES]);
});

test("the skill is the kept run's own copy, its head alone, and no link of an agent's leads out of it", () => {
	const dir = tempDir("fix-draft-kept-");
	const at = join(dir, "pi", "skills", "frontend-fix");
	mkdirSync(at, { recursive: true });
	assert.equal(keptSkill(dir, "frontend-fix"), null);
	writeFileSync(join(at, "SKILL.md"), `# Fix\n${"é".repeat(FIX_DRAFT_SKILL_BYTES)}`);
	const head = keptSkill(dir, "frontend-fix");
	assert.ok(head.startsWith("# Fix\né") && Buffer.byteLength(head) <= FIX_DRAFT_SKILL_BYTES && !head.includes("\ufffd"));
	// A starter's skills are the trigger's own; the repository's comes before one of the same name, as in the run.
	const own = join(dir, "trigger-skills"); for (const [name, text] of [["starter-fix", "# The starter's"], ["frontend-fix", "# Not this one"]]) { mkdirSync(join(own, name), { recursive: true }); writeFileSync(join(own, name, "SKILL.md"), text); }
	assert.equal(keptSkill(dir, "starter-fix"), "# The starter's"); assert.equal(keptSkill(dir, "frontend-fix"), head);
	mkdirSync(join(own, "trigger-linked")); symlinkSync("/etc/hosts", join(own, "trigger-linked", "SKILL.md"));
	const link = join(dir, "pi", "skills", "linked");
	mkdirSync(link);
	symlinkSync("/etc/hosts", join(link, "SKILL.md"));
	symlinkSync(join(own, "starter-fix"), join(own, "linked-folder"));
	for (const flow of ["linked", "trigger-linked", "linked-folder", "../frontend-fix", "", null]) assert.equal(keptSkill(dir, flow), null, String(flow));
});

test("its model is the file's own, else the strong role where the project has one, else the deployment's default; a role gives it one model and no map", async () => {
	const roles = { default: { strong: "anthropic/claude-x" }, web: { fast: "openai/gpt-x" } };
	assert.deepEqual(modelOf({ model: "role:strong", declared: false }, roles, "web"), { model: "role:strong" });
	assert.deepEqual(modelOf({ model: "role:strong", declared: false }, {}, "web"), {});
	assert.deepEqual(modelOf({ model: "role:strong", declared: true }, {}, "web"), { model: "role:strong" }, "one the file names itself is refused as unknown, never replaced");
	assert.deepEqual(modelOf({ model: "openrouter/a/b", declared: true }, roles, null), { provider: "openrouter", model: "a/b", models: ["openrouter/a/b"] });
	const step = (data) => pickupModelRoles({ kind: "local", purpose: "fix-draft", fixDraft: { id: HEX(16) }, maxCostUsd: "0.20", ...data }, { settings: { provider: "openai", model: "gpt-x" }, readRoles: () => roles, project: "web" });
	const { job } = await step({ model: "role:strong" });
	assert.deepEqual([job.provider, job.model, job.models, "modelRoles" in job, "roleChoice" in job], ["anthropic", "claude-x", ["anthropic/claude-x"], false, false]);
	assert.deepEqual((await step({})).job.models, ["openai/gpt-x"]);
	assert.deepEqual(await step({ model: "role:cheap" }), { refused: "model-role-unknown" });
});

test("a draft's job is judged as one on the repository its questions came from, and is out of every Zero touch rate", () => {
	const data = { kind: "local", purpose: "fix-draft", fixDraft: { id: HEX(16) } };
	Object.defineProperty(data.fixDraft, "input", { value: { member: "github:acme/web" } });
	assert.deepEqual(draftRepository(data), { kind: "github", repo: "acme/web" });
	assert.equal(draftRepository({ kind: "local", folder: "/srv/x", fixDraft: data.fixDraft }), null);
	assert.deepEqual([isFixDraft({ kind: "fix-draft" }), isFixDraft(data), isFixDraft({ kind: "task-draft" }), isDraftJob({ kind: "task-draft" }), isDraftJob({ kind: "local" })], [true, true, false, true, false]);
	const now = Date.parse("2026-12-20T00:00:00Z");
	const row = (purpose) => ({ jobId: randomUUID(), kind: "github", target: "acme/web#1", project: "web", touchScopeId: HEX(64), touchTrackingVersion: 1, outcome: "completed", endedAt: new Date(now - 86_400_000).toISOString(), ...(purpose && { purpose }) });
	assert.equal(computeZeroTouch({ records: [row(), row("fix-draft"), row("task-draft")], nowMs: now, coverage: { fromMs: 0 } }).totals.runs, 1);
	assert.equal(new Set(FIX_DRAFT_WHY).size, FIX_DRAFT_WHY.length);
});
