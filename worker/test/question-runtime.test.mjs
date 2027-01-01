import assert from "node:assert/strict";
import { questionOpenComment } from "../src/comment-tables.mjs";
import { randomBytes } from "node:crypto";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { jobDataVersionFor } from "../src/job-data-version.mjs";
import { turnLimitOf } from "../src/no-limit.mjs";
import { withQuestion } from "../src/prompt-fence.mjs";
import { askDigestOf, questionFileText } from "../src/question-contract.mjs";
import { queueKey } from "../src/bullmq-internals.mjs";
import { makeQuestionStore, QUESTION_CHECK_INTERVAL_MS, QUESTION_EXPIRY_MS, QUESTION_RESIDENT_CHECK_INTERVAL_MS, questionId } from "../src/question-record.mjs";
import { askerEntryOf,
	askerRunDigest,
	continuationFields,
	decideQuestionPickup,
	entryQuestionDigest,
	isAnswerCandidate,
	makeCheckQuestionPolicy,
	makeCheckResidentQuestionPolicy,
	makeQuestionRuntime,
	questionConfigDigest,
	questionContinuationJobId,
	questionEventBlock,
	readQuestionHandoff,
	readReply,
} from "../src/question-runtime.mjs";
import { driveRunFields } from "../src/roadmap-drive-start.mjs";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #917: the question runtime. The pure parts first (the handoff file, the reply, the continuation's data, the
 * policy digest), then the lifecycle against the suite's Valkey with the real store: binding, exactly-once
 * continuation, a changed trigger, resume mode's one writer, and the sweep with per-forge item reads and its fleet claim.
 */

const AT = Date.parse("2026-11-29T12:00:00Z");
// This file's own key prefix: the sweep reads the store's fleet-wide indexes, so another suite's records never meet it.
const PREFIX = `run:question-test-${randomBytes(6).toString("hex")}:`;

test("the handoff is read only when its bytes match the signed digest, never through a link, and its question is scrubbed", () => {
	const dir = tempDir("question-handoff-");
	const text = questionFileText({ ask: { key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "Ship with sk-test-SECRET\u0007 now?" }, withdraw: ["old"] });
	writeFileSync(join(dir, "question.json"), text);
	const read = readQuestionHandoff({ dir, digest: askDigestOf(text), redact: (s) => s.replaceAll("sk-test-SECRET", "[redacted]") });
	assert.deepEqual(read, { ask: { key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "Ship with [redacted] now?" }, withdraw: ["old"] });
	assert.deepEqual(readQuestionHandoff({ dir, digest: "0".repeat(64) }), { refused: "question-file-mismatch" }, "a file the runner did not sign is nothing");
	assert.deepEqual(readQuestionHandoff({ dir, digest: null }), { refused: "question-file-unsigned" });
	assert.deepEqual(readQuestionHandoff({ dir: tempDir("question-handoff-"), digest: askDigestOf(text) }), { refused: "question-file-missing" });
	const linked = tempDir("question-handoff-");
	symlinkSync(join(dir, "question.json"), join(linked, "question.json"));
	assert.deepEqual(readQuestionHandoff({ dir: linked, digest: askDigestOf(text) }), { refused: "question-file-invalid" });
	const big = tempDir("question-handoff-");
	writeFileSync(join(big, "question.json"), "x".repeat(65537));
	assert.deepEqual(readQuestionHandoff({ dir: big, digest: askDigestOf("x".repeat(65537)) }), { refused: "question-file-invalid" });
	const odd = tempDir("question-handoff-");
	writeFileSync(join(odd, "question.json"), '{"version":1,"withdraw":["Bad"]}');
	assert.deepEqual(readQuestionHandoff({ dir: odd, digest: askDigestOf('{"version":1,"withdraw":["Bad"]}') }), { refused: "question-file-invalid" });
});

test("a reply loses its comment phrase, and only /approve or /decline [reason] is a decision", () => {
	assert.deepEqual(readReply("@pi /approve", { phrase: "@pi" }), { text: "/approve", decision: "approved" });
	assert.deepEqual(readReply("@pi /decline too risky", { phrase: "@pi" }), { text: "/decline too risky", decision: "declined" });
	assert.deepEqual(readReply("@pi use the second option", { phrase: "@pi" }), { text: "use the second option", decision: null });
	assert.deepEqual(readReply("@pirate /approve", { phrase: "@pi" }), { text: "@pirate /approve", decision: null }, "a phrase is a whole word");
	assert.deepEqual(readReply("/approved", {}), { text: "/approved", decision: null });
});

test("a candidate answer is an ordinary comment-trigger job on an item, nothing else", () => {
	const job = { kind: "github", repo: "o/r", target: { type: "pull_request", number: 1 }, trigger: { matched: { type: "comment", phrase: "@pi" }, comment: { body: "@pi yes" } } };
	assert.equal(isAnswerCandidate(job), true);
	for (const over of [{ trigger: { matched: { type: "label" }, comment: { body: "x" } } }, { questionContinuation: { id: "a", generation: 1 } }, { questionAnswer: {} }, { approvalRequestId: "r" }, { answerDraft: {} }, { parkedReply: true, trigger: { ...job.trigger, comment: { body: "yes" } } }, { parkedReply: true, console: { by: "rob" } }, { console: { by: "rob" } }, { kind: "local", target: undefined }]) {
		assert.equal(isAnswerCandidate({ ...job, ...over }), false, JSON.stringify(over));
	}
	assert.equal(isAnswerCandidate({ ...job, parkedReply: true }), true, "a phrase while the automation is off answers as it did before (issue #1359)");
});

test("the continuation's data is the asking job's, without what a queue or a pickup owns, under the record's own delivery id", () => {
	const record = { id: "ab".repeat(32), kind: "github", generation: 3, continueJob: { kind: "github", repo: "o/r", flow: "review", id: "x", maxCostMicros: 5, logins: { openai: "two" }, dataVersion: 14, deferredStart: { at: 1 }, questionContinuation: { id: "old", generation: 1 }, console: { by: "rob" }, trigger: { deliveryId: "d-1", comment: { body: "old comment" }, matched: { index: 0, type: "pull_request" } } } };
	const fields = continuationFields(record);
	assert.deepEqual(fields, { kind: "github", repo: "o/r", flow: "review", trigger: { deliveryId: "question-abababababab-3", matched: { index: 0, type: "pull_request" } }, questionContinuation: { id: record.id, generation: 3 } });
	assert.equal(questionContinuationJobId(record), "gh-question-abababababab-3");
	assert.deepEqual(questionEventBlock({ key: "k", cue: "decision", options: "approve-decline", text: "Q?", answer: { decision: "declined" }, askedRunId: "run-1" }), { key: "k", cue: "decision", options: "approve-decline", text: "Q?", decision: "declined", askedRunId: "run-1" });
});

test("the policy digest is the asker's type, forge, flow and mode; the live check passes, refuses a change, defers a newer file", () => {
	const entry = { on: { type: "pull_request" }, run: { kind: "github", flow: "review", awaitInput: true } };
	const digest = entryQuestionDigest(entry);
	assert.equal(digest, questionConfigDigest({ type: "pull_request", kind: "github", flow: "review", mode: "fresh" }));
	assert.notEqual(entryQuestionDigest({ ...entry, run: { ...entry.run, resume: true } }), digest, "a mode change is a policy change");
	assert.equal(entryQuestionDigest({ ...entry, run: { kind: "github", flow: "review" } }), null, "a trigger that asks nothing has no digest");
	const check = (entries, error = null) => makeCheckQuestionPolicy({ triggersPath: "/t.json", parseTriggers: () => { if (error) throw error; return entries; }, fs: { readFileSync: () => "{}" } });
	assert.deepEqual(check([entry])({ triggerIndex: 0, configDigest: digest }), { ok: true, entry, index: 0 });
	assert.deepEqual(check([{ ...entry, run: { ...entry.run, flow: "other" } }])({ triggerIndex: 0, configDigest: digest }), { refused: "question-policy-changed" });
	assert.deepEqual(check([])({ triggerIndex: 0, configDigest: digest }), { refused: "question-policy-changed" }, "a trigger that is gone");
	assert.deepEqual(check([entry])({ configDigest: digest }), { refused: "question-policy-changed" }, "no index names no asker");
	assert.deepEqual(check([], Object.assign(new Error("newer"), { newer: true }))({ triggerIndex: 0, configDigest: digest }), { newer: true });
	assert.deepEqual(check([], new Error("ENOENT"))({ triggerIndex: 0, configDigest: digest }), { unavailable: true });
});

// Issue #1470: a question belongs to its trigger by what makes it that trigger, as every check that goes back to the file for a
// job it holds (trigger-identity.mjs), and no more to its place in the file. The place alone withdrew it for a rule added above.
test("the trigger that asked is found wherever it stands, for either way of asking, and never another that only looks like it", () => {
	const rule = (over = {}, on = {}) => ({ on: { type: "label", any: ["pi:go"], ...on }, run: { kind: "github", flow: "triage", awaitInput: true, resume: true, ...over } });
	const matched = { index: 0, type: "label", label: "pi:go" };
	const base = { kind: "github", target: { type: "issue", number: 16 }, askedRunId: "run-1", triggerIndex: 0, configDigest: entryQuestionDigest(rule()) };
	const kept = { ...base, mode: "resume", asker: { askedRunId: "run-1", flow: "triage", matched } };
	// What each was asked under, as the record keeps it.
	const under = (record, entry) => ({ ...record, asker: { ...record.asker, run: askerRunDigest(entry) } });
	const fresh = { ...base, mode: "fresh", configDigest: entryQuestionDigest(rule({ resume: undefined })), asker: kept.asker, continueJob: { kind: "github", flow: "triage", awaitInput: true, trigger: { matched } } };
	const other = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", awaitInput: true } };
	const at = (record, entries) => { const found = askerEntryOf(record, entries); return found === null ? null : found.index; };
	for (const [plain, asks] of [[kept, rule()], [fresh, rule({ resume: undefined })]]) {
		const record = under(plain, asks);
		assert.equal(at(record, [asks]), 0);
		assert.equal(at(record, [other, asks]), 1, "an unrelated rule added above it");
		assert.equal(at(record, [{ ...asks, run: { ...asks.run, model: "another", maxCostUsd: 5 } }]), 0, "a model and a cap are no part of it");
		for (const changed of [{ ...asks, run: { ...asks.run, flow: "plan" } }, { ...asks, run: { ...asks.run, awaitInput: undefined } }, { ...asks, run: { ...asks.run, resume: asks.run.resume ? undefined : true } }, { ...asks, run: { ...asks.run, kind: "forgejo" } }]) assert.equal(at(record, [changed]), null, JSON.stringify(changed.run));
		assert.equal(at(record, [other, asks, structuredClone(asks)]), 1, "two that start the same run: either is right");
		assert.equal(at(record, [{ ...asks, on: { type: "label", any: ["pi:go", "pi:other"] } }]), 0, "a label added to it");
		assert.equal(at(record, []), null);
		// Its rule is gone, or no longer starts by what started this run, and one with the same skill stands in its place: another
		// trigger, whose cap, secrets and leave to merge are its own. So is the rule itself once its label was taken off.
		for (const neighbour of [{ ...asks, on: { type: "label", any: ["pi:release"] }, run: { ...asks.run, maxCostUsd: 80, mayMerge: true } }, { ...asks, on: { type: "label", all: ["pi:other"] } }]) {
			assert.equal(entryQuestionDigest(neighbour), record.configDigest, "which the place and the digest alone would have taken for it");
			assert.equal(at(record, [neighbour]), null);
		}
	}
	// A record that does not say what matched (an earlier release's): its place and its digest, as before.
	assert.equal(at(base, [rule()]), 0);
	assert.equal(at(base, [other, rule()]), null);
	const before = { ...fresh, asker: undefined };
	assert.equal(at(before, [other, rule({ resume: undefined })]), 1, "its job's data says what matched, where it was kept");
	assert.equal(at(before, [rule({ resume: undefined }, { any: ["pi:other"] })]), 0);
	// One an earlier release asked again holds the asker of the ask before it, which says nothing of this one.
	assert.equal(at({ ...under(kept, rule()), askedRunId: "run-2" }, [other, rule()]), null);
});

/** A trigger file, its check, and a question that `asks`, as it was then, asked from row 0. */
const askedFrom = (asks, over = {}) => {
	const load = (triggers) => parseTriggers(JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers }), "/t.json");
	const [entry] = load([asks]);
	const { mode = "fresh", ...more } = over;
	const job = { kind: "github", repo: "acme/ops", target: { type: "issue", number: 16 }, ...JSON.parse(JSON.stringify(driveRunFields(entry.run, entry.on))), trigger: { deliveryId: "d-1", matched: { index: 0, type: "label", label: "pi:go" } } };
	const record = { id: "ab".repeat(32), kind: "github", mode, generation: 1, target: job.target, triggerIndex: 0, configDigest: entryQuestionDigest(entry), askedRunId: "run-1", asker: { askedRunId: "run-1", flow: "triage", matched: job.trigger.matched, run: askerRunDigest(entry) }, continueJob: job, ...more };
	const check = (triggers, of = record) => makeCheckQuestionPolicy({ triggersPath: "/t.json", parseTriggers, fs: { readFileSync: () => JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers }) } })(of);
	return { record, job, check };
};
const CHANGED = { refused: "question-policy-changed" };
const off = (entry) => ({ ...entry, off: true });
const OTHER = { on: { type: "label", any: ["pi:other"] }, run: { kind: "github", flow: "triage", awaitInput: true } };
/** A asked: $1.00 at most, 20 turns, a token of its own, and no leave to merge. B is what a person wrote in its place. */
const A = (over = {}) => ({ on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "triage", awaitInput: true, provider: "anthropic", model: "small", maxTurns: 20, maxCostUsd: "1.00", secrets: { TOKEN: "op://ops/a" }, ...over } });
const B = A({ model: "large", maxTurns: "none", maxCostUsd: "none", mayMerge: true, secrets: { TOKEN: "op://ops/b" } });
/** The run that goes on, in the fields that cost, let in or let out. */
const goesOnAs = (record, found) => { const job = continuationFields(record, found); return [job.model, job.maxTurns, job.maxCostUsd, job.secrets.TOKEN, job.mayMerge, job.trigger.matched.index]; };
const AS_A = ["small", 20, "1.00", "op://ops/a", undefined];

test("a look-alike never answers for the trigger that asked: its replacement above or below it, or the only one left elsewhere (#1359)", () => {
	const { record, check } = askedFrom(A());
	for (const [what, triggers, index] of [["above", [B, off(A())], 1], ["below", [off(A()), B], 0], ["above, and another between", [B, OTHER, { name: "Triage", ...off(A()) }], 2]]) {
		const found = check(triggers);
		assert.equal(found.ok, true, what);
		assert.deepEqual(goesOnAs(record, found), [...AS_A, index], what);
	}
	// A is gone: B elsewhere is not it, whatever stands at A's place. (At A's place and alone it is A, edited: the test after the next.)
	for (const triggers of [[OTHER, B], [OTHER, off(B)], [OTHER, B, B], [B, A({ maxCostUsd: "2.00" })], []]) assert.deepEqual(check(triggers), CHANGED, JSON.stringify(triggers));
	// Each field that decides money, the model, secrets, the image, merging or the instructions, alone; the merge grant and the
	// bundle are in no job's data, and the run would have had B's by its row.
	for (const over of [{ maxCostUsd: "none" }, { maxTurns: 21 }, { model: "large" }, { secrets: { TOKEN: "op://ops/b" } }, { secretBundle: false }, { image: "ghcr.io/acme/pi-job@sha256:" + "e".repeat(64) }, { mayMerge: true }, { instructions: "Land it." }]) {
		assert.deepEqual(check([OTHER, A(over)]), CHANGED, JSON.stringify(over));
		assert.equal(check([A(over), off(A())]).index, 1, JSON.stringify(over));
	}
});

test("two triggers alike start the same run, so either answers, the one at the asker's place first; and one that only moved is found (#1359)", () => {
	const { record, check } = askedFrom(A());
	for (const [triggers, index] of [[[A(), off(A())], 0], [[off(A()), A()], 0], [[OTHER, A(), off(A())], 1], [[OTHER, A()], 1], [[OTHER, { name: "Triage", ...off(A()) }], 1], [[OTHER, { ...A(), on: { type: "label", any: ["pi:go", "pi:now"] } }], 1]]) {
		const found = check(triggers);
		assert.equal(found.ok, true, JSON.stringify(triggers));
		assert.deepEqual(goesOnAs(record, found), [...AS_A, index], JSON.stringify(triggers));
	}
	assert.equal(check([A(), off(A())], { ...record, triggerIndex: 1 }).index, 1, "asked from the second row");
});

test("the trigger that asked, alone where it stood, goes on as it is now, edited or off (#1359)", () => {
	const { record, check } = askedFrom(A());
	const lower = A({ maxCostUsd: "0.50", model: "smaller" });
	for (const triggers of [[lower], [off(lower)], [off(lower), OTHER]]) assert.deepEqual(goesOnAs(record, check(triggers)), ["smaller", 20, "0.50", "op://ops/a", undefined, 0], JSON.stringify(triggers));
	// Edited AND moved, nothing says that it is not another.
	assert.deepEqual(check([OTHER, lower]), CHANGED);
});

test("a question in resume mode keeps no job, and one an earlier release asked keeps no digest: neither takes a look-alike (#1359)", () => {
	// Secrets and a saved conversation never go together.
	const D = A({ resume: true, secrets: undefined });
	const resumed = askedFrom(D, { mode: "resume", continueJob: undefined });
	const C = A({ resume: true, secrets: undefined, maxCostUsd: "none", followUp: { mode: "off" } });
	assert.equal(resumed.check([C, off(D)]).index, 1);
	assert.deepEqual(resumed.check([OTHER, C]), CHANGED);
	// Of the release before, with the job it was asked by: by the fields that job carries, and never a trigger with a merge grant.
	const { record, check } = askedFrom(A());
	const { asker: _asker, ...before } = record;
	assert.equal(check([B, off(A())], before).index, 1);
	assert.equal(check([OTHER, A()], before).index, 1);
	assert.deepEqual(check([OTHER, B], before), CHANGED);
	const granted = A({ mergeGrant: { mode: "merge", paths: ["docs/**"], maxFiles: 1, maxLines: 20, from: ["label"] } });
	assert.equal(check([granted, A()], before).index, 1, "a grant is in no job, so nothing says that the question was asked under it");
	assert.deepEqual(check([OTHER, granted], before), CHANGED);
	// Its label was taken off where it stands: its place says it only while the run stays what it was.
	const relabelled = (entry) => ({ ...entry, on: { type: "label", any: ["pi:else"] } });
	assert.equal(check([relabelled(A())], before).index, 0);
	assert.deepEqual(check([relabelled(B)], before), CHANGED);
	// With no job either (resume mode) it goes by its place, off as on, as it always did: its answer is a comment trigger's run.
	assert.equal(check([off(A())], { ...before, continueJob: undefined }).ok, true);
});

test("an automation that is switched off still owns what it asked, and off is no shelter for one that changed or is gone (#1359, #1470)", () => {
	const { record, check } = askedFrom(A());
	for (const [triggers, index] of [[[off(A())], 0], [[OTHER, off(A())], 1], [[off(OTHER), off(A())], 1]]) {
		const found = check(triggers);
		assert.deepEqual([found.ok, found.index, found.entry.on.type], [true, index, "label"], JSON.stringify(triggers));
		assert.deepEqual(goesOnAs(record, found), [...AS_A, index]);
	}
	for (const triggers of [[off(A({ flow: "fix" }))], [off(A({ awaitInput: undefined }))], [off(OTHER)], [off({ ...A(), on: { type: "label", any: ["pi:else"] } })]]) assert.deepEqual(check(triggers), CHANGED, JSON.stringify(triggers));
});

test("the run an answer starts takes its trigger's fields as they are now, and keeps what was not the trigger's", () => {
	const entry = { on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "triage", awaitInput: true, resume: true, model: "new", provider: "anthropic", maxCostUsd: 5, maxTurns: 9, image: "job:2", secrets: ["NEW"] } };
	const asked = { kind: "github", repo: "acme/ops", flow: "triage", target: { type: "issue", number: 16 }, awaitInput: true, resume: true, model: "old", provider: "openai", models: ["openai/old"], maxCostUsd: 50, maxTurns: 40, image: "job:1", secrets: ["OLD"], excludeTools: ["bash"], trigger: { deliveryId: "d-1", matched: { index: 0, type: "label", label: "pi:go" } } };
	const record = { id: "ab".repeat(32), kind: "github", generation: 2, continueJob: asked };
	const now = continuationFields(record, { entry, index: 3 });
	assert.deepEqual([now.model, now.provider, now.models, now.maxCostUsd, now.maxTurns, now.image, now.secrets, now.excludeTools], ["new", "anthropic", undefined, 5, 9, "job:2", ["NEW"], undefined]);
	assert.deepEqual([now.repo, now.target, now.trigger.matched], ["acme/ops", asked.target, { index: 3, type: "label", label: "pi:go" }]);
	// The flow a comment named, and what a person chose for this one task, are theirs.
	assert.equal(continuationFields({ ...record, continueJob: { ...asked, flow: "fix" } }, { entry, index: 3 }).flow, "fix");
	const own = continuationFields({ ...record, continueJob: { ...asked, newTask: { project: "ops", by: "ada", options: ["model", "image"] } } }, { entry: { ...entry, run: { ...entry.run, mayMerge: true } }, index: 3 });
	assert.deepEqual([own.model, own.provider, own.models, own.image, own.maxCostUsd, own.mayMerge], ["old", "openai", ["openai/old"], "job:1", 5, undefined]);
	// A follow-up may not land its change, and has the cap of follow-ups.
	const followed = continuationFields({ ...record, continueJob: { ...asked, followUp: { cause: "checks" } } }, { entry: { ...entry, run: { ...entry.run, mayMerge: true, followUp: { mode: "on", on: ["checks"], maxTries: 3, maxCostUsd: "2.00" } } }, index: 0 });
	assert.deepEqual([followed.maxCostUsd, followed.mayMerge], ["2.00", undefined]);
	// Issue #1456: a limit the trigger lifts holds for the run an answer starts, a person's start, whatever the asking run had.
	const lifted = { ...entry, run: { ...entry.run, maxTurns: "none", maxCostUsd: "none" } };
	const free = continuationFields({ ...record, continueJob: { ...asked, agentStart: true } }, { entry: lifted, index: 0 });
	assert.deepEqual([free.maxTurns, free.maxCostUsd, free.agentStart, turnLimitOf(free, 30), jobDataVersionFor(free)], ["none", "none", undefined, "none", 26], "and an older worker waits for one that reads the word");
	assert.equal(turnLimitOf(continuationFields({ ...record, continueJob: { ...asked, maxTurns: "none" } }, { entry, index: 0 }), 30), 9, "a limit put back since holds too");
	// A follow-up keeps a number in both, its trigger's lifted or not: the cap follow-ups have, or the one it had.
	const fixing = (maxCostUsd, followUp) => continuationFields({ ...record, continueJob: { ...asked, maxCostUsd, maxTurns: 40, followUp: { cause: "checks" } } }, { entry: { ...lifted, run: { ...lifted.run, followUp } }, index: 0 });
	for (const [job, cap] of [[fixing("3.00", { mode: "on", on: ["checks"], maxTries: 3, maxCostUsd: "2.00" }), "2.00"], [fixing("3.00", { mode: "off", on: ["checks"], maxTries: 3 }), "3.00"], [fixing(undefined, { mode: "off", on: ["checks"], maxTries: 3 }), undefined]]) assert.deepEqual([job.maxCostUsd, job.maxTurns, turnLimitOf(job, "none")], [cap, undefined, 30]);
	// An answer whose run did not start is sent under another id, since the queue keeps the refused one's.
	assert.equal(questionContinuationJobId({ ...record, sends: 1 }), "gh-question-abababababab-2-1");
	assert.equal(continuationFields({ ...record, sends: 1 }).trigger.deliveryId, "question-abababababab-2-1");
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("question-runtime tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the lifecycle needs real Valkey";
let redis;
async function world({ policy = () => ({ ok: true }), readItem = null, residentPolicy = undefined, pauses = null } = {}) {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, set: (v) => { at = v; } };
	const repo = `org/question-runtime-${randomBytes(8).toString("hex")}`;
	// One prefix per world: each test's sweep sees its own questions only (the cleanup takes them all by PREFIX).
	const prefix = `${PREFIX}${randomBytes(4).toString("hex")}:`;
	const store = makeQuestionStore({ redis, now: clock.now, prefix });
	const enqueued = [];
	const comments = [];
	const checked = [];
	const opened = [];
	const runtime = makeQuestionRuntime({
		store, now: clock.now, host: "host-1", onOpened: (record) => opened.push(record),
		checkPolicy: (ref) => (checked.push(ref), policy(ref)),
		...(residentPolicy ? { checkResidentPolicy: residentPolicy } : {}),
		...(pauses ? { pauses } : {}),
		enqueueContinuation: async (record, fields) => { enqueued.push({ jobId: questionContinuationJobId(record), fields }); return { jobId: questionContinuationJobId(record) }; },
		readItem,
		comment: async (job, text) => comments.push([job, text]),
	});
	return { store, runtime, clock, repo, enqueued, comments, checked, opened, prefix };
}
test.after(async () => {
	if (!redis) return;
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	await redis.quit();
});

const asker = (repo, over = {}) => ({ kind: "github", repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "review", provider: "anthropic", model: "m", awaitInput: true, trigger: { deliveryId: "pr-1", sender: { id: 7 }, matched: { index: 0, type: "pull_request" } }, ...over });
const handoff = (over = {}) => ({ ask: { key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "Merge the owner-only change?", ...over }, withdraw: [] });
const reply = (repo, body, over = {}) => ({ kind: "github", repo, target: { type: "pull_request", number: 1360 }, flow: "fix", id: `gh-c-${randomBytes(4).toString("hex")}`, trigger: { deliveryId: "c-1", sender: { id: 42 }, matched: { type: "comment", phrase: "@pi" }, comment: { body } }, ...over });

test("a fresh ask opens one record with its continuation data; asking again updates it and opens nothing", { skip }, async () => {
	const w = await world();
	const first = await w.runtime.afterRun({ job: asker(w.repo), rawJob: asker(w.repo, { logins: { anthropic: "two" } }), runId: "run-1", startedAt: AT - 60_000, handoff: handoff(), parked: true, verified: true, queue: "pi-jobs" });
	assert.equal(first.failed, null);
	assert.equal(first.question.role, "ask");
	assert.equal(first.question.mode, "fresh");
	assert.equal(first.opened.options, "approve-decline", "the caller posts the opening comment for this record");
	const record = (await w.store.read(first.question.id)).record;
	assert.equal(record.continueJob.flow, "review");
	assert.equal(record.continueJob.logins, undefined, "the run that goes on has its logins decided at its own pickup (issue #1605)");
	assert.equal(record.queue, "pi-jobs");
	assert.equal(record.configDigest, questionConfigDigest({ type: "pull_request", kind: "github", flow: "review", mode: "fresh" }));
	w.clock.set(AT + 1000);
	const again = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-2", startedAt: AT + 500, handoff: handoff(), parked: true, verified: true });
	assert.equal(again.opened, null, "a re-ask posts no comment");
	assert.equal(again.question.generation, 2);
	assert.equal((await w.store.openOnItem(asker(w.repo))).records.length, 1);
	// A fresh ask with no verified question is said, never dropped.
	const lost = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-3", startedAt: AT + 900, handoff: null, parked: true, verified: false });
	assert.equal(lost.failed, "question-state-unavailable");
});

test("withdraw_question ends a question only from a run of the same flow that started after the ask", { skip }, async () => {
	const w = await world();
	const { question } = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 1, handoff: handoff(), parked: true, verified: true });
	const early = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-0", startedAt: AT - 5000, handoff: { withdraw: ["owner-decision"] }, parked: false, verified: true });
	assert.deepEqual(early.withdrawn, [], "a run that started before the ask cannot withdraw it");
	const other = await w.runtime.afterRun({ job: asker(w.repo, { flow: "fix" }), runId: "run-x", startedAt: AT + 10, handoff: { withdraw: ["owner-decision"] }, parked: false, verified: true });
	assert.deepEqual(other.withdrawn, [], "another flow's withdraw names another record");
	const later = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-2", startedAt: AT + 10, handoff: { withdraw: ["owner-decision"] }, parked: false, verified: true });
	assert.deepEqual(later.withdrawn, [question.id]);
	assert.equal((await w.store.read(question.id)).record.state, "withdrawn");
});

test("a forge comment binds the newest fresh question asked before it was queued; approve-decline binds only a decision", { skip }, async () => {
	const w = await world();
	const { question } = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 1, handoff: handoff(), parked: true, verified: true });
	assert.deepEqual(await w.runtime.before(reply(w.repo, "@pi /approve"), { queuedAt: AT - 1 }), { pass: true }, "a comment written before the ask answers nothing");
	assert.deepEqual(await w.runtime.before(reply(w.repo, "@pi please rebase"), { queuedAt: AT + 1 }), { pass: true }, "any other request runs as it would have");
	const job = reply(w.repo, "@pi /decline needs a design review");
	const out = await w.runtime.before(job, { queuedAt: AT + 1 });
	assert.equal(out.answered.record.state, "answered");
	assert.equal(out.answered.record.answer.decision, "declined");
	assert.equal(out.answered.record.answer.text, "/decline needs a design review");
	assert.equal(out.answered.continuation, questionContinuationJobId(out.answered.record));
	assert.equal(w.enqueued.length, 1);
	assert.deepEqual(w.enqueued[0].fields.questionContinuation, { id: question.id, generation: 1 });
	// The same answer job again (a retry) re-queues the same id, which BullMQ keeps once; a second reply finds nothing open.
	await w.runtime.before(job, { queuedAt: AT + 1 });
	assert.equal(new Set(w.enqueued.map((e) => e.jobId)).size, 1);
	assert.deepEqual(await w.runtime.before(reply(w.repo, "@pi /approve"), { queuedAt: AT + 2 }), { pass: true }, "a second reply runs as an ordinary comment");
});

test("a free-text question takes the next comment; the console names a record and a generation; first answer wins", { skip }, async () => {
	const w = await world();
	const { question } = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 1, handoff: handoff({ options: "free-text", key: "other", cue: "information" }), parked: true, verified: true });
	const consoleJob = { ...reply(w.repo, "Use the staging bucket"), trigger: { deliveryId: "console-1", comment: { body: "Use the staging bucket" } }, console: { by: "rob" }, questionAnswer: { id: question.id, generation: 2 } };
	assert.equal((await w.runtime.before(consoleJob, {})).refused, "question-superseded", "an answer to a generation the page no longer shows");
	const won = await w.runtime.before({ ...consoleJob, questionAnswer: { id: question.id, generation: 1 } }, {});
	assert.equal(won.answered.record.answer.actor.kind, "operator");
	assert.equal(won.answered.record.answer.text, "Use the staging bucket");
	const late = await w.runtime.before({ ...consoleJob, id: "gh-console-2", questionAnswer: { id: question.id, generation: 1 } }, {});
	assert.equal(late.refused, "question-already-answered");
});

test("the continuation claims its record once, checks the live trigger first, and a changed trigger withdraws the question", { skip }, async () => {
	let allow = true;
	const w = await world({ policy: () => (allow ? { ok: true } : { refused: "question-policy-changed" }) });
	await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 1, handoff: handoff(), parked: true, verified: true });
	const bound = await w.runtime.before(reply(w.repo, "@pi /approve"), { queuedAt: AT + 1 });
	const cont = { ...w.enqueued[0].fields, id: w.enqueued[0].jobId };
	assert.deepEqual(await w.runtime.before({ ...cont, id: "gh-someone-else" }, {}), { refused: "question-superseded", record: (await w.store.read(bound.answered.record.id)).record }, "only the queued continuation may claim");
	const first = await w.runtime.before(cont, {});
	assert.equal(first.continuation.record.state, "claimed");
	assert.equal(first.continuation.commentBody, "/approve");
	assert.deepEqual(first.continuation.question, { key: "owner-decision", cue: "owner-decision", options: "approve-decline", text: "Merge the owner-only change?", decision: "approved", askedRunId: "run-1" });
	assert.equal((await w.runtime.before(cont, {})).continuation.record.state, "claimed", "a retry of the same continuation is the same claim");
	assert.ok(w.checked.length >= 2, "the live trigger is read at every pickup");
	// A second question whose trigger changes before its continuation runs.
	const second = await w.runtime.afterRun({ job: asker(w.repo, { flow: "fix" }), runId: "run-5", startedAt: AT, handoff: handoff(), parked: true, verified: true });
	await w.runtime.before(reply(w.repo, "@pi /approve"), { queuedAt: AT + 5 });
	allow = false;
	const next = w.enqueued.at(-1);
	const refused = await w.runtime.before({ ...next.fields, id: next.jobId }, {});
	assert.equal(refused.refused, "question-policy-changed");
	assert.equal((await w.store.read(second.question.id)).record.state, "withdrawn");
});

// Issue #1144: a GitLab merge request rule that matches by label. The receiver reports that match as `matched.type:
// "label"` (receiver/src/filter-gitlab.mjs, `routeMergeRequest`) while the rule's `on.type` is `pull_request`, so a digest
// stored from the match never met the live check's, and every such question was withdrawn at its first check. Each
// forge's match as its receiver writes it, against the real check over a real triggers file that does not change.
test("a question a label-matched GitLab merge request asks survives its checks while its trigger is unchanged, as GitHub's and Forgejo's do (issue #1144)", { skip }, async () => {
	for (const [what, kind, on, matched] of [
		["GitLab, matched by label", "gitlab", { type: "pull_request", action: ["update"], any: ["pi:ask"] }, { index: 0, type: "label", label: "pi:ask" }],
		["GitHub", "github", { type: "pull_request", action: ["labeled"], any: ["pi:ask"] }, { index: 0, type: "pull_request", action: "labeled" }],
		["Forgejo", "forgejo", { type: "pull_request", action: ["label_updated"], any: ["pi:ask"] }, { index: 0, type: "pull_request", action: "label_updated" }],
	]) {
		const text = JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [{ on, run: { kind, flow: "plan", awaitInput: true } }] });
		const live = makeCheckQuestionPolicy({ triggersPath: "/triggers.json", parseTriggers, fs: { readFileSync: () => text } });
		const w = await world({ policy: live, readItem: async () => ({ state: "open" }) });
		const job = { kind, repo: w.repo, target: { type: "pull_request", number: 12, title: "", body: "" }, flow: "plan", provider: "anthropic", model: "m", awaitInput: true, trigger: { deliveryId: `${kind}-1`, sender: { id: 7 }, matched } };
		const asked = await w.runtime.afterRun({ job, runId: "run-1", startedAt: AT - 1, handoff: handoff(), parked: true, verified: true, queue: "pi-jobs" });
		assert.ok(asked.question?.id, `${what}: the question opens`);
		w.clock.set(AT + QUESTION_CHECK_INTERVAL_MS);
		const tick = await w.runtime.sweep();
		assert.equal(tick.withdrawn, 0, `${what}: its first check withdraws nothing (${JSON.stringify(tick)})`);
		assert.equal((await w.store.read(asked.question.id)).record.state, "open", what);
		assert.deepEqual(w.comments, [], `${what}: no "trigger changed" comment`);
		// The check the continuation's pickup makes (`decideQuestionPickup`) asks the same policy of the same record.
		assert.equal(live((await w.store.read(asked.question.id)).record).ok, true, `${what}: the answer's continuation would run`);
	}
});

test("resume mode: a signed park from an older runner opens a default record, and only the run that resumed it closes it", { skip }, async () => {
	const w = await world();
	const job = asker(w.repo, { resume: true, trigger: { deliveryId: "pr-r", sender: { id: 7 }, matched: { index: 0, type: "pull_request" } } });
	const asked = await w.runtime.afterRun({ job, runId: "run-1", startedAt: AT - 1, handoff: null, parked: true, verified: true, sessionKey: "sess-1" });
	assert.deepEqual(asked.question, { id: questionId({ ...job, key: "default" }), generation: 1, role: "ask", mode: "resume", cue: "input" });
	assert.equal(asked.opened.mode, "resume", "opened, though in resume mode the park posts its own comment");
	assert.deepEqual((await w.runtime.resumed({ job, askedRunId: "run-other", runId: "run-2" })).closed, [], "an unrelated run closes nothing");
	assert.deepEqual((await w.runtime.resumed({ job, askedRunId: "run-1", runId: "run-2" })).closed, [asked.question.id]);
	assert.equal((await w.store.read(asked.question.id)).record.state, "claimed");
});

test("the sweep: expiry with no comment, a merged, closed or gone item closes, a work item is not read, a trigger change withdraws with one comment", { skip }, async () => {
	const states = new Map();
	const reads = [];
	let changed = null;
	const w = await world({
		policy: (ref) => (ref.triggerIndex === changed ? { refused: "question-policy-changed" } : { ok: true }),
		readItem: async (item) => { reads.push(item.target.number); const s = states.get(item.target.number); if (s === 404) throw Object.assign(new Error("gone"), { status: 404 }); if (s === 502) throw Object.assign(new Error("down"), { status: 502 }); return { state: s ?? "open" }; },
	});
	const ask = async (number, key, index = 0) => (await w.runtime.afterRun({ job: asker(w.repo, { target: { type: "pull_request", number, title: "", body: "" }, trigger: { deliveryId: `pr-${number}-${key}`, sender: { id: 7 }, matched: { index, type: "pull_request" } } }), runId: `run-${number}-${key}`, startedAt: AT - 1, handoff: handoff({ key }), parked: true, verified: true })).question.id;
	const merged = await ask(1360, "owner-decision");
	const down = await ask(1360, "k");
	const gone = await ask(7, "owner-decision");
	const revoked = await ask(7, "other", 3);
	states.set(1360, "merged");
	states.set(7, 404);
	// Not yet due: nothing is read.
	assert.equal((await w.runtime.sweep()).checked, 0);
	w.clock.set(AT + QUESTION_CHECK_INTERVAL_MS);
	states.set(1360, "merged");
	changed = 3;
	const tick = await w.runtime.sweep();
	assert.equal(tick.closed, 3, JSON.stringify(tick));
	assert.equal(tick.withdrawn, 1);
	assert.deepEqual((await w.store.read(merged)).record.closed.cause, "merged");
	assert.deepEqual((await w.store.read(down)).record.closed.cause, "merged");
	assert.deepEqual((await w.store.read(gone)).record.closed.cause, "gone");
	assert.equal((await w.store.read(revoked)).record.state, "withdrawn");
	assert.equal(w.comments.length, 1, "only the trigger change comments");
	assert.match(w.comments[0][1], /trigger that asked this question changed/);
	// Expiry, with no comment.
	const late = await ask(7, "default");
	w.clock.set(AT + QUESTION_CHECK_INTERVAL_MS + QUESTION_EXPIRY_MS);
	const expired = await w.runtime.sweep();
	assert.ok(expired.expired >= 1);
	assert.equal((await w.store.read(late)).record.state, "expired");
	assert.equal(w.comments.length, 1);
});

test("an Azure work item's question is never read, and a forge that does not answer is read again later", { skip }, async () => {
	const reads = [];
	let fail = true;
	const w = await world({ readItem: async (item) => { reads.push(item.kind); if (fail) throw Object.assign(new Error("down"), { status: 502 }); return { state: "open" }; } });
	const azure = (await w.runtime.afterRun({ job: { ...asker(w.repo), kind: "azure", target: { type: "issue", number: 7 }, azure: { project: "p", repository: "r" } }, runId: "run-az", startedAt: AT - 1, handoff: handoff(), parked: true, verified: true })).question.id;
	const gh = (await w.runtime.afterRun({ job: asker(w.repo), runId: "run-gh", startedAt: AT - 1, handoff: handoff(), parked: true, verified: true })).question.id;
	w.clock.set(AT + QUESTION_CHECK_INTERVAL_MS);
	await w.runtime.sweep();
	assert.deepEqual(reads, ["github"], "the work item is not read");
	assert.equal((await w.store.read(gh)).record.state, "open", "an unanswered read closes nothing");
	assert.equal((await w.store.read(azure)).record.state, "open");
});

// --- issue #1165: a choice question, answered by `/choose <key>` on the forge or a key from the console ---

const CHOICES = [{ key: "fix", label: "Fix it now" }, { key: "review", label: "Ask for a review" }, { key: "skip", label: "Leave it" }];
const choiceHandoff = (over = {}) => handoff({ key: "triage", cue: "decision", options: "choice", choices: CHOICES, question: "Fix, review or skip?", ...over });

test("issue #1165: /choose and a key of a choice key's shape is the only reply with a choice, the command alone as /approve is", () => {
	assert.deepEqual(readReply("@pi /choose fix", { phrase: "@pi" }), { text: "/choose fix", decision: null, choice: "fix" });
	assert.deepEqual(readReply("/choose  review-2 \n", {}), { text: "/choose  review-2", decision: null, choice: "review-2" });
	for (const body of ["/choose", "/choose Fix", "/choose fix now", "/choose fix\nand more", "/chooses fix", "please /choose fix", "/choose 1st", `/choose ${"a".repeat(25)}`]) {
		assert.equal(readReply(body, {}).choice, undefined, body);
	}
	assert.equal(readReply("/approve", {}).choice, undefined, "a decision names no choice");
});

test("issue #1165: each label is cleaned of the job's secrets as the question is, and one the cleaning leaves outside the rule shows its key", () => {
	const dir = tempDir("question-handoff-");
	const choices = [{ key: "fix", label: "Fix with sk-test-SECRET" }, { key: "review", label: `sk-test-LONGSECRET ${"x".repeat(20)}` }];
	const text = questionFileText({ ask: { key: "triage", cue: "decision", options: "choice", choices, question: "Which?" }, withdraw: [] });
	writeFileSync(join(dir, "question.json"), text);
	const read = readQuestionHandoff({ dir, digest: askDigestOf(text), redact: (s) => s.replaceAll("sk-test-SECRET", "[redacted]").replaceAll("sk-test-LONGSECRET", "[redacted, a longer mark than the secret]") });
	assert.deepEqual(read.ask.choices, [{ key: "fix", label: "Fix with [redacted]" }, { key: "review", label: "review" }]);
});

test("issue #1165: a forge comment answers a choice question with /choose and a key it lists; /approve, an unlisted key or a command typed wrong runs as usual", { skip }, async () => {
	const w = await world();
	const { question } = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 1, handoff: choiceHandoff(), parked: true, verified: true, queue: "pi-jobs" });
	assert.equal((await w.store.read(question.id)).record.version, 2);
	for (const body of ["@pi /approve", "@pi /decline not now", "@pi /choose nope", "@pi /choose Fix", "@pi /choose fix, but later", "@pi /approve it"]) {
		assert.deepEqual(await w.runtime.before(reply(w.repo, body), { queuedAt: AT + 1 }), { pass: true }, body);
	}
	assert.equal(w.enqueued.length, 0);
	const out = await w.runtime.before(reply(w.repo, "@pi /choose fix"), { queuedAt: AT + 1 });
	assert.equal(out.answered.record.state, "answered");
	assert.equal(out.answered.record.answer.choice, "fix");
	assert.equal(out.answered.record.answer.text, "/choose fix");
	assert.equal(w.enqueued.length, 1);
	// The continuation reads the choice taken, with its label, beside the question.
	const cont = { ...w.enqueued[0].fields, id: w.enqueued[0].jobId };
	const claimed = await w.runtime.before(cont, {});
	assert.equal(claimed.continuation.commentBody, "/choose fix");
	assert.deepEqual(claimed.continuation.question, { key: "triage", cue: "decision", options: "choice", text: "Fix, review or skip?", choice: { key: "fix", label: "Fix it now" }, askedRunId: "run-1" });
	assert.deepEqual(questionEventBlock(claimed.continuation.record).choice, { key: "fix", label: "Fix it now" });
});

test("issue #1165: /choose binds only a choice question: past a newer free-text one to the choice question that lists the key, and never a free-text one alone", { skip }, async () => {
	const w = await world();
	const choice = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 1, handoff: choiceHandoff(), parked: true, verified: true });
	w.clock.set(AT + 10);
	await w.runtime.afterRun({ job: asker(w.repo, { flow: "fix" }), runId: "run-2", startedAt: AT, handoff: handoff({ key: "words", options: "free-text" }), parked: true, verified: true });
	const out = await w.runtime.before(reply(w.repo, "@pi /choose review"), { queuedAt: AT + 20 });
	assert.equal(out.answered.record.id, choice.question.id, "the newer free-text question is passed over");
	assert.equal(out.answered.record.answer.choice, "review");
	// With only the free-text question open, a /choose reply answers nothing; a plain one answers it, as before.
	assert.deepEqual(await w.runtime.before(reply(w.repo, "@pi /choose fix"), { queuedAt: AT + 30 }), { pass: true });
	assert.equal((await w.runtime.before(reply(w.repo, "@pi use the staging bucket"), { queuedAt: AT + 30 })).answered.record.answer.text, "use the staging bucket");
});

test("issue #1566: a person's own words answer a choice question, on the forge and from the console, and the run is told they chose none", { skip }, async () => {
	for (const from of ["forge", "console"]) {
		const w = await world();
		const { question } = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 1, handoff: choiceHandoff(), parked: true, verified: true, queue: "pi-jobs" });
		const words = "Neither: move the test out of the way.";
		const job = from === "forge" ? reply(w.repo, `@pi ${words}`) : { ...reply(w.repo, words), id: "gh-console-1", trigger: { deliveryId: "console-1", comment: { body: words } }, console: { by: "rob" }, questionAnswer: { id: question.id, generation: 1 } };
		const out = await w.runtime.before(job, { queuedAt: AT + 1 });
		assert.deepEqual([out.answered.record.state, out.answered.record.answer.text, out.answered.record.answer.choice, out.answered.record.answer.actor.kind], ["answered", words, undefined, from === "forge" ? "forge" : "operator"], from);
		assert.equal(w.enqueued.length, 1);
		const claimed = await w.runtime.before({ ...w.enqueued[0].fields, id: w.enqueued[0].jobId }, {});
		assert.equal(claimed.continuation.commentBody, words);
		assert.deepEqual(claimed.continuation.question, { key: "triage", cue: "decision", options: "choice", text: "Fix, review or skip?", askedRunId: "run-1" });
		const prompt = withQuestion("X", claimed.continuation.question);
		assert.match(prompt, /### Choice\nnone \(the person answered in their own words, in the comment quoted above\)/);
		assert.doesNotMatch(withQuestion("X", { ...claimed.continuation.question, options: "free-text" }), /### Choice/);
	}
});

test("issue #1566: with both open on one item, plain words answer the question that asks for words, and the one with choices is next", { skip }, async () => {
	const w = await world();
	const words = await w.runtime.afterRun({ job: asker(w.repo, { flow: "fix" }), runId: "run-1", startedAt: AT - 1, handoff: handoff({ key: "words", options: "free-text" }), parked: true, verified: true });
	w.clock.set(AT + 10);
	const choice = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-2", startedAt: AT, handoff: choiceHandoff(), parked: true, verified: true });
	assert.equal((await w.runtime.before(reply(w.repo, "@pi use the staging bucket"), { queuedAt: AT + 20 })).answered.record.id, words.question.id, "the newer choice question is passed over");
	assert.equal((await w.runtime.before(reply(w.repo, "@pi leave the test"), { queuedAt: AT + 20 })).answered.record.id, choice.question.id);
});

test("issue #1165: a console answer to a choice question names a key it lists at the generation drawn, else it is refused as superseded", { skip }, async () => {
	const w = await world();
	const { question } = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 1, handoff: choiceHandoff(), parked: true, verified: true });
	const consoleJob = (body, generation = 1) => ({ ...reply(w.repo, body), id: `gh-console-${randomBytes(3).toString("hex")}`, trigger: { deliveryId: "console-1", comment: { body } }, console: { by: "rob" }, questionAnswer: { id: question.id, generation } });
	for (const body of ["/choose later", "/approve", "/choose Fix"]) {
		assert.equal((await w.runtime.before(consoleJob(body), {})).refused, "question-superseded", body);
		// Decided before any write: the read-only half the trigger edit preview asks refuses it too.
		assert.equal((await decideQuestionPickup(consoleJob(body), { store: w.store, checkPolicy: () => ({ ok: true }), now: w.clock.now })).refused, "question-superseded", body);
	}
	const won = await w.runtime.before(consoleJob("/choose skip"), {});
	assert.equal(won.answered.record.answer.choice, "skip");
	assert.equal(won.answered.record.answer.actor.kind, "operator");
});

// --- issue #1166: a resident's question, which the sweep judges by its entry alone ---

test("issue #1166: a resident's question is judged by the worker that asked it: its entry gone or no longer asking changed the policy; another worker's resident, an entry another worker now runs, or a block not read is not judged here", () => {
	const record = { mode: "page", resident: "triage", worker: "mini2" };
	const entry = (over = {}) => ({ worker: "mini2", pages: { maxFiles: null, maxFileMb: null, questions: true }, ...over });
	const check = (block, worker = "mini2") => makeCheckResidentQuestionPolicy({ entries: () => block, workerName: worker })(record);
	assert.deepEqual(check({ triage: entry() }), { ok: true });
	assert.deepEqual(check({ triage: entry({ pages: { maxFiles: null, maxFileMb: null } }) }), { refused: "question-policy-changed" }, "no longer asks");
	assert.deepEqual(check({ triage: entry({ pages: undefined }) }), { refused: "question-policy-changed" }, "no pages at all");
	assert.deepEqual(check({}), { refused: "question-policy-changed" }, "gone from the file of the worker that asked it");
	assert.deepEqual(check({ triage: entry({ worker: "mini3" }) }), { ok: true }, "moved to another worker: that worker's holder judges it");
	assert.deepEqual(check({}, "mini3"), { ok: true }, "another worker's file need not name it");
	assert.deepEqual(check(null), { unavailable: true }, "no good read yet");
	assert.deepEqual(makeCheckResidentQuestionPolicy({ entries: () => { throw new Error("x"); }, workerName: "mini2" })(record), { unavailable: true });
});

test("issue #1166: the sweep never queues a continuation or reads a forge for a resident's question, open or answered; a changed entry withdraws both with no comment; its expiry is the store's", { skip }, async () => {
	const reads = [];
	let residentPolicy = { ok: true };
	const w = await world({ readItem: async (item) => (reads.push(item), { state: "closed" }), residentPolicy: () => residentPolicy });
	const name = `t${randomBytes(4).toString("hex")}`;
	const fenceKey = `${PREFIX}lease:${name}`;
	await redis.set(fenceKey, "1:mini2:u");
	const fence = { key: fenceKey, value: "1:mini2:u" };
	const ask = (key) => w.store.publish({ resident: name, key, cue: "decision", options: "approve-decline", text: `Go with ${key}?`, mode: "page", runId: "d".repeat(64), at: AT, worker: "mini2" }, { fence });
	const open = (await ask("open")).record.id;
	const answered = (await ask("answered")).record.id;
	assert.equal((await w.store.answer({ id: answered, generation: 1, decisionId: "console-1", decision: "approved", actor: { kind: "operator", id: "h" }, by: "rob" })).ok, true);
	// On their own schedule: not at an item check's 30 minutes, which a full page of them would crowd, but two hours on,
	// the first spread over the two after that by each record's id, so a page published at once never comes due at once.
	const I = QUESTION_RESIDENT_CHECK_INTERVAL_MS;
	for (const score of await redis.zmscore(`${w.prefix}check`, open, answered)) assert.ok(Number(score) >= AT + I && Number(score) < AT + 2 * I, String(score));
	w.clock.set(AT + 2 * I);
	const tick = await w.runtime.sweep();
	assert.deepEqual([reads, w.enqueued, w.comments, tick.requeued, tick.checked], [[], [], [], 0, 0]);
	assert.equal((await w.store.read(open)).record.state, "open");
	assert.equal((await w.store.read(answered)).record.state, "answered", "waiting for its holder, never a continuation");
	assert.equal(await redis.zscore(`${w.prefix}check`, open), String(AT + 3 * I), "a check that found it as it was puts the next two hours on");
	residentPolicy = { refused: "question-policy-changed" };
	w.clock.set(AT + 3 * I);
	const changed = await w.runtime.sweep();
	assert.equal(changed.withdrawn, 2, JSON.stringify(changed));
	for (const id of [open, answered]) assert.deepEqual((await w.store.read(id)).record.closed.cause, "policy");
	assert.deepEqual([reads, w.enqueued, w.comments], [[], [], []], "no item to read or comment on");
});

test("issue #1567: a run that waits in resume mode asks as in fresh mode, so a reply without a conversation finds it, and its queued run stays away while the sandbox may take the answer", { skip }, async () => {
	let standing = "live";
	const asked = [];
	const w = await world({ pauses: { standing: async (...args) => (asked.push(args), standing) } });
	const free = { ask: { key: "way", cue: "decision", options: "free-text", question: "Which way?" }, withdraw: [] };
	const opened = await w.runtime.afterRun({ job: asker(w.repo, { resume: true }), runId: "run-1", startedAt: AT - 1, handoff: free, parked: true, verified: true, waits: true });
	const { record } = await w.store.read(opened.question.id);
	assert.deepEqual([record.mode, record.asker?.unsaved], ["fresh", undefined], "its conversation is kept, so the page says no such thing");
	const say = reply(w.repo, "@pi go left");
	assert.equal(await w.runtime.answersPaused(say, { queuedAt: AT + 1 }), true);
	assert.equal(await w.runtime.answersPaused(reply(w.repo, "@pi go left"), { queuedAt: AT - 1 }), false, "written before the question");
	standing = null;
	assert.equal(await w.runtime.answersPaused(say, { queuedAt: AT + 1 }), false, "nothing waits, so the reply meets the gates of its run");
	assert.equal((await w.store.read(record.id)).record.state, "open", "asked, and nothing bound");
	await w.runtime.before(say, { queuedAt: AT + 1 });
	const cont = { ...w.enqueued[0].fields, id: w.enqueued[0].jobId };
	for (const [now, expected] of [["live", { busy: true }], ["unread", { error: "question-state-unavailable" }]]) {
		standing = now;
		assert.deepEqual(await w.runtime.before(cont, {}), expected, now);
	}
	assert.equal((await w.store.read(record.id)).record.state, "answered");
	standing = "woken";
	assert.equal((await w.runtime.before(cont, {})).woken, true);
	assert.deepEqual(asked.at(-1), [record.id, 1]);
	standing = null;
	// Issue #1567: the worker died after the paused run took the answer and before it went on. Nobody else gives it back while that host is down.
	const taken = (await w.store.read(record.id)).record;
	assert.notEqual(await w.runtime.wake({ record: taken, runId: "run-1" }), null);
	for (const [now, expected] of [["live", { busy: true }], ["woken", true]]) {
		standing = now;
		assert.deepEqual(now === "live" ? await w.runtime.before(cont, {}) : (await w.runtime.before(cont, {})).woken, expected, "while it may go on, or did, the answer stays its own");
	}
	assert.equal((await w.store.read(record.id)).record.answer.continuation, "run-1");
	standing = null;
	assert.deepEqual(await w.runtime.before(cont, {}), { busy: true }, "given back, and asked again in a moment");
	assert.equal((await w.runtime.before(cont, {})).continuation.record.state, "claimed", "with no sandbox it is today's run");
	assert.equal((await w.runtime.before({ ...cont, id: "gh-other" }, {})).refused, "question-superseded", "a run the answer never named has no part in it");
});

test("issue #1567: a run may wake under its own automation as it was, alone; an unread file is waited for; and a wake that is taken back leaves the answer to the queued run", { skip }, async () => {
	const entry = { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "review", provider: "anthropic", model: "m", awaitInput: true } };
	let policy = { ok: true, entry, index: 0 };
	const w = await world({ policy: () => policy });
	const opened = await w.runtime.afterRun({ job: asker(w.repo, { trigger: { deliveryId: "pr-1", sender: { id: 7 }, matched: { index: 0, type: "label", label: "x" } } }), runId: "run-1", startedAt: AT - 1, handoff: handoff(), parked: true, verified: true, waits: true });
	const { record } = await w.store.read(opened.question.id);
	assert.deepEqual(await w.runtime.mayWake(record), { ok: true });
	for (const [next, expected] of [[{ ok: true, entry: { ...entry, run: { ...entry.run, maxTurns: 6 } } }, { why: "changed" }], [{ refused: "question-policy-changed" }, { why: "changed" }], [{ ok: true }, { why: "changed" }], [{ newer: true }, { wait: true }], [{ unavailable: true }, { wait: true }]]) {
		policy = next;
		assert.deepEqual(await w.runtime.mayWake(record), expected, JSON.stringify(next));
	}
	policy = { ok: true, entry, index: 0 };
	assert.deepEqual(await w.runtime.mayWake({ ...record, asker: {} }), { why: "changed" });
	const bound = await w.runtime.before(reply(w.repo, "@pi /approve"), { queuedAt: AT + 1 });
	const answered = bound.answered.record;
	const { goes, undo } = await w.runtime.wake({ record: answered, runId: "run-1" });
	assert.equal(await w.runtime.wake({ record: answered, runId: "run-1" }), null);
	assert.deepEqual(w.runtime.told(answered).question.decision, "approved");
	assert.equal(await undo(), true);
	assert.equal(await undo(), true, "gone already, so there is nothing left to give back");
	assert.equal(await goes("bull:q:run-1"), false, "and nothing may run with it now");
	const cont = { ...w.enqueued[0].fields, id: w.enqueued[0].jobId };
	assert.equal((await w.runtime.before(cont, {})).continuation.record.state, "claimed");
});

/** A question a person answered at +10 and whose run waits, and what another run, begun at +11, asks under its key at +20. */
async function behindAnAnswer(over = {}) {
	const w = await world(over);
	const first = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-1", startedAt: AT - 60_000, handoff: handoff(), parked: true });
	w.clock.set(AT + 10_000);
	const { answered } = await w.runtime.before(reply(w.repo, "@pi /approve"), { queuedAt: AT + 9_000 });
	w.clock.set(AT + 20_000);
	const data = { questionContinuation: { id: first.question.id, generation: 1 } };
	const ask = (more = {}) => w.runtime.afterRun({ job: asker(w.repo), runId: "run-2", startedAt: AT + 11_000, handoff: handoff({ question: "And delete the old one?" }), parked: true, ...more });
	return { ...w, id: first.question.id, jobId: answered.continuation, data, ask, record: async () => (await w.store.read(first.question.id)).record };
}

test("issue #1857: a question asked behind an answer says nothing until that answer's run is over, and is then a person's as any other", { skip }, async () => {
	const w = await behindAnAnswer();
	const out = await w.ask();
	assert.deepEqual([out.question, out.opened, out.failed, w.comments.length], [{ id: w.id, generation: 2, role: "ask", mode: "fresh", cue: "owner-decision" }, null, null, 0]);
	await w.runtime.over(w.data, w.jobId);
	const job = { ...w.enqueued[0].fields, id: w.jobId };
	const taken = (await w.runtime.before(job)).continuation;
	assert.equal(taken.record.text, "Merge the owner-only change?", "that run gets the question it answers");
	await w.runtime.over(w.data, w.jobId);
	w.clock.set(AT + 30_000);
	assert.equal((await w.runtime.started(taken)).ok, true);
	// Its container ran and crashed: its next attempt and its recovery go on with the answer.
	assert.equal((await w.runtime.before(job)).continuation.record.answer.decision, "approved");
	assert.equal((await w.runtime.before({ ...job, id: `${w.jobId}.r1`, recoveryOf: w.jobId, recover: true })).continuation.record.answer.decision, "approved");
	assert.deepEqual([(await w.record()).state, w.comments.length, w.opened.length], ["claimed", 0, 0]);
	await w.runtime.over(w.data, w.jobId);
	const record = await w.record();
	assert.deepEqual([record.state, record.generation, record.text, record.askedRunId], ["open", out.question.generation, "And delete the old one?", "run-2"]);
	const told = () => [w.opened.map((r) => [r.id, r.generation]), w.comments.map(([on, text]) => [on.target.number, text])];
	const once = [[[w.id, 2]], [[1360, questionOpenComment("approve-decline")]]];
	assert.deepEqual(told(), once);
	for (const [data, result] of [[w.data, null], [{}, null], [undefined, null], [{}, { question: { id: w.id, generation: 2 } }]]) await w.runtime.over(data, w.jobId, result);
	assert.deepEqual(told(), once, "once, and a run that answers nothing opens nothing");
	// And it is answered as any other.
	w.clock.set(AT + 40_000);
	assert.equal((await w.runtime.before(reply(w.repo, "@pi /decline"), { queuedAt: AT + 35_000 })).answered.record.answer.decision, "declined");
});

test("issue #1857: the sweep opens it where nobody else did: once the answer's run is over, and where a person withdrew the answered one", { skip }, async () => {
	const ran = await behindAnAnswer();
	await ran.ask();
	await ran.runtime.started((await ran.runtime.before({ ...ran.enqueued[0].fields, id: ran.jobId })).continuation);
	const key = queueKey("pi-jobs", ran.jobId);
	await redis.hset(key, { data: "{}" });
	ran.clock.set(AT + 20_000 + 31 * 60_000);
	await ran.runtime.sweep();
	assert.deepEqual([(await ran.record()).state, ran.opened.length], ["claimed", 0], "still at work, and still looked at");
	await redis.del(key);
	const ended = await behindAnAnswer();
	await ended.ask();
	await ended.store.withdraw({ id: ended.id, cause: "operator", by: "ops" });
	for (const [w, later] of [[ran, 62 * 60_000], [ended, 60_000]]) {
		w.clock.set(AT + 20_000 + later);
		await w.runtime.sweep();
		assert.deepEqual([(await w.record()).state, (await w.record()).text, w.opened.length, w.comments.length], ["open", "And delete the old one?", 1, 1]);
	}
});

test("issue #1857: one that is nobody's to answer any more ends as it would open, and its item and its person hear nothing", { skip }, async () => {
	let policy = { ok: true }, item = { state: "open" };
	for (const [cause, change] of [["policy", () => (policy = { refused: "question-policy-changed" })], ["merged", () => (item = { state: "merged" })], ["gone", () => (item = Object.assign(new Error("x"), { status: 404 }))], [null, () => (item = new Error("no answer"))]]) {
		policy = { ok: true }; item = { state: "open" };
		const w = await behindAnAnswer({ policy: () => policy, readItem: async () => { if (item instanceof Error) throw item; return item; } });
		await w.ask();
		await w.runtime.started((await w.runtime.before({ ...w.enqueued[0].fields, id: w.jobId })).continuation);
		change();
		await w.runtime.over(w.data, w.jobId);
		const record = await w.record();
		assert.deepEqual([record.state, record.closed?.cause, w.opened.length, w.comments.length], cause === null ? ["open", undefined, 1, 1] : [cause === "policy" ? "withdrawn" : "closed", cause, 0, 0], String(cause));
	}
});

test("issue #1857: a run that keeps its conversation asked its person by its own comment, so its question is not kept to be asked a second time; its To do is", { skip }, async () => {
	const w = await behindAnAnswer();
	const talks = { job: asker(w.repo, { resume: true }), verified: true, sessionKey: "s", saved: true };
	await w.ask(talks);
	assert.equal((await w.record()).next, undefined);
	const todo = await w.ask({ ...talks, handoff: { ask: { key: handoff().ask.key, cue: "action", options: "todo", question: "Rotate the key" }, withdraw: [] } });
	assert.deepEqual([(await w.record()).next, todo.question.generation], [true, 2]);
});

test("issue #1857: a conversation that went on with its person's reply is never given back by the sweep, whatever waits behind it, and that opens once its run is over", { skip }, async () => {
	for (const state of ["runs", "ended"]) {
		const w = await world();
		const first = await w.runtime.afterRun({ job: asker(w.repo, { resume: true }), runId: "run-1", startedAt: AT - 60_000, handoff: handoff(), parked: true, verified: true, sessionKey: "s", saved: true });
		const runId = `gh-talk-${w.repo.slice(-16)}`, key = queueKey("pi-jobs", runId);
		w.clock.set(AT + 10_000);
		await w.runtime.resumed({ job: asker(w.repo), askedRunId: "run-1", runId });
		try {
			await redis.hset(key, { data: "{}" });
			w.clock.set(AT + 20_000);
			const other = await w.runtime.afterRun({ job: asker(w.repo), runId: "run-2", startedAt: AT + 11_000, handoff: handoff({ question: "And delete the old one?" }), parked: true });
			assert.equal(other.question.generation, 2);
			const told = w.comments.length;
			if (state === "ended") await redis.hset(key, { finishedOn: String(AT + 30_000), returnvalue: "{}" });
			w.clock.set(AT + 40 * 60_000);
			await w.runtime.sweep();
			const { record } = await w.store.read(first.question.id);
			assert.deepEqual([record.state, record.generation, w.comments.length - told, w.opened.length], state === "runs" ? ["claimed", 1, 0, 0] : ["open", 2, 1, 1], state);
		} finally {
			await redis.del(key);
		}
	}
});

test("issue #1857: no asker takes an answer from the run that works on it, a conversation or one that would wait paused neither", { skip }, async () => {
	for (const more of [{ job: { resume: true }, over: { verified: true, sessionKey: "s", saved: true } }, { job: {}, over: { waits: true } }]) {
		const w = await behindAnAnswer();
		const key = queueKey("pi-jobs", w.jobId);
		try {
			await redis.hset(key, { data: "{}" });
			const job = { ...w.enqueued[0].fields, id: w.jobId };
			const taken = (await w.runtime.before(job)).continuation;
			await w.ask({ job: asker(w.repo, more.job), ...more.over });
			await w.runtime.started(taken);
			await w.ask({ job: asker(w.repo, more.job), ...more.over, runId: "run-3" });
			assert.equal((await w.runtime.before(job)).continuation?.record.answer.decision, "approved", JSON.stringify(more));
		} finally {
			await redis.del(key);
		}
	}
});

test("issue #1857: an answer that is over holds no later question back: carried out with no container, or by a recovery on a machine's own queue, which the record does not name", { skip }, async () => {
	for (const over of ["main", "recovery"]) {
		const w = await behindAnAnswer();
		const taken = (await w.runtime.before({ ...w.enqueued[0].fields, id: w.jobId })).continuation;
		const ended = { data: "{}", finishedOn: String(AT + 30_000), returnvalue: JSON.stringify({ outcome: "completed", ...(over === "main" ? { reason: "main-answered" } : {}) }) };
		const keys = [queueKey("pi-jobs", w.jobId), ...(over === "main" ? [] : [`run:recover:claim:${w.jobId}:1`, queueKey("pi-jobs@mini1", `${w.jobId}.r1`)])];
		try {
			await redis.hset(keys[0], ended);
			if (over === "recovery") {
				await w.runtime.started(taken);
				await redis.set(keys[1], "mini1", "PX", 60_000);
				await redis.hset(keys[2], { data: "{}" });
				await w.ask({ startedAt: undefined });
				assert.equal((await w.record()).state, "claimed", "that recovery still works on it");
				await redis.hset(keys[2], ended);
			}
			w.clock.set(AT + 60_000);
			await w.ask({ startedAt: undefined, runId: "run-3" });
			assert.deepEqual([(await w.record()).state, (await w.record()).generation], ["open", 2], over);
		} finally {
			await redis.del(...keys);
		}
	}
});

test("issue #1857: a run that would wait paused is not kept waiting behind an answer: it ends, and asks then", { skip }, async () => {
	const w = await behindAnAnswer();
	const waits = await w.ask({ waits: true });
	assert.deepEqual([waits.question.generation, (await w.record()).next], [1, undefined]);
	assert.equal((await w.ask()).question.generation, 2);
});
