/**
 * Issue #1241: the worker lets an answer's run through in places because a person gave the answer. A run that goes on by what a project's council settled
 * has none, so each of those places is walked here with one: the closed issue, the follow-up's own gate and its tries, the answer trail, the older
 * release, the file nobody can read. The list of them all is in the design (`DES-COUNCIL-SETTLES-IN-ONE-STEP`, "No person answered").
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { councilApprovalFields, decideApprovalPickup, judgeApprovalEnd, makeApprovalRuntime } from "../src/approval-runtime.mjs";
import { approvalCouncilJobId } from "../src/approval-state.mjs";
import { followUpTries, judgeFollowUp } from "../src/follow-up.mjs";
import { itemClosedExempt, makeItemClosedCheck } from "../src/item-closed.mjs";
import { jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { runJob } from "../src/processor.mjs";
import { continuationFields } from "../src/question-runtime.mjs";
import { causeOf, isFollowUpByCouncil, isFollowUpStart, workRunOf } from "../src/work-record.mjs";
import { closeCouncils, connectCouncils, decideWorld } from "./helpers/council-decide-world.mjs";
import { hex, NOW } from "./helpers/council-world.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("council-no-person tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; a settle needs a real Valkey";
test.before(async () => { if (!skip) await connectCouncils(url); });
test.after(closeCouncils);

const fieldsOf = async (w) => (w.kind === "approval" ? councilApprovalFields(await w.request()) : withJobDataVersion(continuationFields(await w.request())));
/** The same request, decided by a person: what each of these places still lets through. */
const asPersons = (data) => { const { byCouncil: _mark, ...rest } = data; return rest; };
/** The issue as its forge shows it at the pickup: a person closed it two minutes after the council settled. */
const checkOf = (read) => makeItemClosedCheck({ asks: { read: async () => ({ at: null, raw: null }), leave: async () => true, start: async () => {} }, readItem: async () => { read.n++; return { state: "closed", closedAt: NOW + 120_000 }; }, now: () => NOW + 3_600_000 });

test("the issue closes while the council's run waits in line: it is dropped free, where a person's answer still runs", { skip }, async () => {
	for (const kind of ["question", "approval"]) {
		const w = await decideWorld(kind);
		await w.decide();
		const data = await fieldsOf(w);
		const read = { n: 0 };
		assert.deepEqual(await checkOf(read)(data, { askedAt: NOW, jobId: "gh-council" }), { closed: "closed" }, kind);
		assert.deepEqual([itemClosedExempt(data), causeOf(data), read.n], [null, "council", 1], kind);
		assert.deepEqual([itemClosedExempt(asPersons(data)), causeOf(asPersons(data))], ["answer", "answer"], `${kind}: a person asked for that one after the close`);
		// Whatever started the run before it: a reply that was held, and the person's name on a console.
		assert.equal(itemClosedExempt({ ...data, replyReceivedAt: NOW }), null);
	}
});

test("a raise a council approved, its issue closed while it waited, through the whole pickup: no container, at no cap", async () => {
	const AT = NOW;
	const actors = { council: { kind: "council", id: "e".repeat(64) }, person: { kind: "operator", id: "o".repeat(64) } };
	for (const [who, actor] of Object.entries(actors)) {
		const request = { requestId: "a".repeat(64), runId: "gh-1", sessionKey: "session-1", action: "budget-raise", decision: { decisionId: "gh-council-aaaaaaaaaaaa", decision: "approved", actor, text: "", at: AT } };
		const job = { kind: "github", repo: "org/repo", target: { type: "issue", number: 649 }, provider: "anthropic", model: "m", maxTurns: 20, resume: true, awaitInput: true, gates: ["budget-raise"], gateBudgetRaiseUsd: "5.00", maxCostUsd: "2.00", approvalRequestId: request.requestId, flow: "fix", trigger: { deliveryId: "council-aaaaaaaaaaaa", sender: { id: 123 }, matched: { type: "label", index: 0 }, comment: { body: "/approve" } } };
		const calls = [];
		const values = new Map();
		const add = (key, n) => { const v = (values.get(key) ?? 0) + n; values.set(key, v); return v; };
		const redis = { incr: async (key) => add(key, 1), decr: async (key) => add(key, -1), incrby: add, decrby: async (key, n) => add(key, -n), expire: async () => {}, get: async () => null, eval: async () => [0, 0] };
		// No field of the job can ask for, or against, what the store says: it is marked the wrong way round here.
		const out = await runJob({ ...job, ...(who === "person" ? { byCouncil: true } : {}) }, {
			redis, queueJobId: "gh-council-aaaaaaaaaaaa", caps: { day: 10, week: null, month: null }, softHoldPct: null, sessionsDir: "/sessions", isParked: () => true,
			approvalRuntime: { before: async () => ({ ok: true, request, budgetCapUsd: "5.00", decision: { requestId: request.requestId, action: request.action, toolCallId: "call-1", decision: "approved", text: "" }, audit: { requestId: request.requestId, action: request.action, decision: "approved", actorKind: actor.kind, actorId: actor.id, decidedAt: AT } }), finish: async () => ({ ok: true }) },
			checkItemClosed: (j, facts) => makeItemClosedCheck({ asks: { read: async () => ({ at: null, raw: null }), leave: async () => true, start: async () => {} }, readItem: async () => ({ state: "closed", closedAt: AT + 60_000 }), now: () => AT + 3_600_000 })(j, { ...facts, askedAt: AT, attemptsMade: 0, jobId: "gh-council-aaaaaaaaaaaa" }),
			imagePreflight: async () => ({ ok: true, piVersion: "1.2.0", capabilities: ["exitAuth", "approvalGates", "costCap"] }), mintToken: async () => "token", isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/workspace", jobDir: "/job", session: { key: request.sessionKey, resume: true } }),
			runContainer: async ({ job: started }) => { calls.push(started.maxCostMicros); return { code: 0, aborted: false, exitAuth: "verified" }; },
			promoteSession: () => ({ promoted: true }), collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {}, parkedLabel: async () => {}, releaseParkedWindow: async () => {}, takeHeldReplies: async () => null, comment: async () => {}, now: new Date(AT + 3_600_000),
		});
		assert.deepEqual([out.reason ?? null, calls], who === "council" ? ["item-closed", []] : [null, [5_000_000]], who);
	}
});

test("a follow-up a council lets go on is asked again what a follow-up is asked, and gives its task no new rounds", { skip }, async () => {
	const w = await decideWorld("approval");
	await w.decide();
	const data = { ...(await fieldsOf(w)), followUp: { cause: "checks", try: 3, of: 3 } };
	assert.deepEqual([isFollowUpStart(data), isFollowUpByCouncil(data)], [false, true]);
	assert.deepEqual([isFollowUpStart(asPersons(data)), isFollowUpByCouncil(asPersons(data))], [false, false], "a person who answered stands behind it");
	assert.equal(isFollowUpByCouncil({ ...data, recoveryOf: "gh-1" }), false, "a recovery of it was let in already");
	// Three rounds went to pull request 7. The job closed it and opened 8 from the same branch: they still count, also after a person's answer (issue #1568), until its label is put on again.
	const run = (cause, endedAt) => ({ runId: `gh-${endedAt}`, cause, outcome: "completed", endedAt });
	const sent = [1, 2, 3].map((n) => ({ jobId: `f${n}`, pr: 7, at: NOW - 60_000 * (10 - n), try: n, sig: hex(`s${n}`), cause: "checks", passed: true }));
	const record = (runs) => ({ type: "issue", itemState: "open", spentMicros: 0, spentEarlierMicros: 0, mergeable: "clean", measured: true, runs, pr: { number: 8, ours: true, state: "open", head: "h8", draft: false, movedAt: NOW - 60_000 }, checks: { state: "failed", fixable: true, signature: hex("s9"), pending: 0 }, followUps: { made: { repo: "acme/api" }, pushed: { head: "h8", at: NOW - 60_000 }, sent, shadow: [], commented: [], stopped: { pr: 8, at: NOW - 50_000, why: "follow-up-cap" }, again: null, off: null, state: null } });
	const policy = { mode: "on", on: ["checks", "conflict"], maxTries: 3, maxItemMicros: null, capMicros: 1_000_000 };
	const first = run("start", NOW - 3_600_000);
	for (const [cause, word, tries] of [["council", "stopped", 3], ["answer", "stopped", 3], ["start", "send", 0]]) {
		const after = record([first, run(cause, NOW - 30_000)]);
		assert.deepEqual([judgeFollowUp(after, policy, { at: NOW }).word, followUpTries(after)], [word, tries], cause);
	}
	// Nor does what comes after a settle: the reply that overrules it, a run that ended before it started and the question put back to its person.
	// Only the label put on again, or the roadmap's start, begins the count anew, and how often councils settle on the item is no part of that count.
	const policy0 = (cause) => ({ ...run(cause, NOW - 20_000), outcome: "policy" });
	for (const later of [policy0("comment"), policy0("council"), run("answer", NOW - 20_000)]) assert.equal(followUpTries(record([first, run("council", NOW - 30_000), later])), 3, `${later.cause} ${later.outcome}`);
	assert.equal(followUpTries(record([first, policy0("council"), run("start", NOW - 10_000)])), 0);
	// And the item's record names that run for what it is, also where the job in the queue lost its mark.
	const worked = (job, over = {}) => workRunOf({ job: { data: job }, record: { outcome: "completed", attempt: 1, endedAt: NOW, ...over }, final: true, runId: "gh-council-1" }).run.cause;
	assert.deepEqual([worked(data), worked(asPersons(data), { startedBy: "council" }), worked(asPersons(data))], ["council", "council", "answer"]);
});

test("what a person did to start the run that asked stays with that run: no reply, no receipt and no name of theirs goes on with a council's", { skip }, async () => {
	const person = { parkedReply: true, replyReceivedAt: NOW - 900, console: { by: "ops" }, deferredStart: { at: NOW } };
	const w = await decideWorld("approval", { request: {} });
	await w.decide();
	const request = await w.request();
	const job = councilApprovalFields({ ...request, resumeJob: { ...request.resumeJob, ...person } });
	for (const field of Object.keys(person)) assert.equal(Object.hasOwn(job, field), false, `${field}: its trail would say "Answered in the console" of what nobody answered`);
	assert.deepEqual([job.flow, job.gates, job.maxCostUsd, job.trigger.matched, job.trigger.sender], [request.resumeJob.flow, request.resumeJob.gates, request.resumeJob.maxCostUsd, request.resumeJob.trigger.matched, request.resumeJob.trigger.sender], "the rest is that run's");
	// And a later answer by a person is a person's: the mark does not ride on into what that run asks next.
	const q = await decideWorld("question");
	await q.decide();
	const settled = await q.request();
	const next = { ...settled, answer: { ...settled.answer, actor: { kind: "operator", id: "ops" } }, continueJob: { ...settled.continueJob, byCouncil: true } };
	assert.equal(Object.hasOwn(continuationFields(next), "byCouncil"), false);
});

test("a release before this one leaves a council's run in the queue, and this one's queue takes the mark beside a question's answer alone", { skip }, async () => {
	for (const kind of ["question", "approval"]) {
		const w = await decideWorld(kind);
		await w.decide();
		const data = await fieldsOf(w);
		assert.deepEqual([data.byCouncil, data.dataVersion], [true, 28], kind);
		for (const supported of [24, 27]) assert.deepEqual(jobDataNewer(data, { supported }), { version: 28 }, `${kind}: v5.7.0 reads up to 24 and v5.8.1 up to 27, and both defer it`);
	}
	const { enqueueLateForgeJob } = await import("../src/queue.mjs");
	const added = [];
	const queue = { add: async (...args) => (added.push(args), { id: args[2].jobId }) };
	const w = await decideWorld("question");
	await w.decide();
	const fields = { provider: "anthropic", model: "m", maxTurns: 5, ...continuationFields(await w.request()) };
	await enqueueLateForgeJob(queue, "github", fields);
	assert.deepEqual([added[0][1].byCouncil, added[0][1].dataVersion], [true, 28]);
	for (const bad of [{ byCouncil: "yes" }, { byCouncil: false }, { questionContinuation: undefined }]) await assert.rejects(enqueueLateForgeJob(queue, "github", { ...fields, ...bad }), /by-council-invalid/, JSON.stringify(bad));
});

test("a triggers file nobody can read at the pickup is asked again and not the end of it, and a person can end what a council decided at any time", { skip }, async () => {
	const w = await decideWorld("approval");
	await w.decide();
	const request = await w.request();
	const id = approvalCouncilJobId(request);
	let file = { refused: "approval-policy-unavailable" };
	const queued = [];
	const runtime = makeApprovalRuntime({ store: w.approvals, host: w.host, checkPolicy: async () => file, now: () => w.clock.at, enqueueCouncil: async (r) => { queued.push(approvalCouncilJobId(r)); } });
	assert.deepEqual(await runtime.before({ id, ...councilApprovalFields(request) }), { error: "approval-policy-unavailable" }, "thrown to the queue, which tries again");
	// The sweep waits for the file before it asks for another try, so a file broken for a day is not a failure a minute.
	await runtime.sweep();
	assert.deepEqual(queued, []);
	// A person's reply there is refused as it was, and a person's End takes it.
	assert.equal((await decideApprovalPickup({ ...request.resumeJob, id: "gh-x", approvalRequestId: request.requestId, trigger: { ...request.resumeJob.trigger, comment: { body: "/approve" } } }, { store: w.approvals, policy: async () => file, host: w.host })).refused, "approval-policy-unavailable");
	const policy = async () => file;
	assert.deepEqual(await judgeApprovalEnd(await w.request(), { policy, taken: w.approvals.taken }), { ok: true });
	file = { ok: true, digest: request.configDigest };
	await runtime.sweep();
	assert.deepEqual(queued, [id]);
	assert.deepEqual(await judgeApprovalEnd(await w.request(), { policy, taken: w.approvals.taken }), { ok: true }, "while its trigger stands as well: it is theirs to overrule");
	assert.equal((await runtime.before({ id, ...councilApprovalFields(request) })).ok, true);
	assert.deepEqual(await judgeApprovalEnd(await w.request(), { policy, taken: async () => ({ ok: true, taker: id, gone: false }) }), { refused: "approval-state-conflict" }, "but not from under the run that took it");
});
