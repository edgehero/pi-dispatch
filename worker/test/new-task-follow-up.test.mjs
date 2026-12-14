import assert from "node:assert/strict";
import { test } from "node:test";
import * as forgejoReads from "../src/merge-gate-forgejo-reads.mjs";
import * as githubReads from "../src/merge-gate-reads.mjs";
import { OWN_LABEL_REASON, TASK_NOT_STARTED_REASON, ownLabelStart, taskStartStands } from "../src/new-task-job.mjs";
import { runJob } from "../src/processor.mjs";
import { refusalNetText } from "../src/refusal-net.mjs";
import { endedReceipt } from "../src/terminal-receipt.mjs";
import { BOT, ITEM, MIN, PERSON, followUpWorld, redWorld } from "./helpers/follow-up-world.mjs";

// Issue #1358, CONST-TRIGGER-AUTHOR-GATE "Follow-up" and "AN OPERATOR START": what a signed-in operator's confirm stands for
// later, once the issue is on a forge whose author is pi-dispatch's own account, and what never borrows it.

const opened = (over = {}) => ({ by: "ops", at: 1, actor: String(BOT), labels: ["pi:fix"], jobId: "fj-console-task-1", ...over });
/** The red pull request of a task pi-dispatch's own account opened, which as an App may write nothing by the author rule. */
async function ours(openedFor, over = {}) {
	const w = await redWorld(over);
	Object.assign(w.forge.issue, { author: BOT, authorWrites: false });
	if (openedFor !== undefined) w.records.set(ITEM, { ...w.records.get(ITEM), openedFor });
	return w;
}

test("a task a person made in the console gets its follow-ups: the say-so is the confirm its record names, at the claim and again at pickup", async () => {
	const w = await ours(opened());
	await w.look();
	assert.equal(w.queued.length, 1, w.state());
	assert.deepEqual(await w.pickup(w.queued[0]), { ok: true });
	// The one only opened, which a person labelled on the forge, is a person's words too.
	const only = await ours(opened({ labels: undefined, jobId: undefined }));
	await only.look();
	assert.equal(only.queued.length, 1);
});

test("an issue our own account opened any other way gets none, whatever it looks like", async () => {
	for (const [what, w] of [
		["a job with a forge token opened it: no note", await ours(undefined)],
		["a note that is not whole", await ours({ by: "ops" })],
		["a note with no account: the forge did not say who opened it", await ours(opened({ actor: null }))],
		["a note of another account than the one that opened it", await ours(opened({ actor: "77" }))],
		["a name no console token has", await ours(opened({ by: "@ops" }))],
	]) {
		await w.look();
		assert.deepEqual([w.queued.length, w.state()], [0, "unable author-not-writer"], what);
	}
	// The note is ours and the forge names someone else as the author now: judged as that person.
	const moved = await ours(opened());
	moved.forge.issue.author = PERSON;
	await moved.look();
	assert.deepEqual([moved.queued.length, moved.state()], [0, "unable author-not-writer"]);
	// This worker signs in as another account than the one that opened it.
	const other = await ours(opened({ actor: "99" }));
	other.forge.issue.author = 99;
	await other.look();
	assert.deepEqual([other.queued.length, other.state()], [0, "unable author-not-writer"]);
	// Who opened it could not be read: nothing starts on a doubt.
	const unread = await ours(opened());
	unread.forge.issue.author = null;
	await unread.look();
	assert.deepEqual([unread.queued.length, unread.state()], [0, "unable author-unread"]);
	// Taken back between the claim and the pickup.
	const late = await ours(opened());
	await late.look();
	late.records.set(ITEM, { ...late.records.get(ITEM), openedFor: undefined });
	assert.deepEqual(await late.pickup(late.queued[0]), { refused: "follow-up-stale" });
});

test("a task given a skill, a model, turns or an image of its own gets no follow-up: that one is the trigger's run, and this was not", async () => {
	const data = (newTask) => ({ kind: "forgejo", repo: "acme/web", flow: newTask?.flow ? "other" : "fix", resume: true, startedBy: "new-task", newTask, target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } });
	for (const [newTask, made] of [[{ project: "web", by: "ops" }, true], [{ project: "web", by: "ops", options: ["maxTurns"] }, false], [{ project: "web", by: "ops", options: ["flow"], flow: "fix" }, false]]) {
		const w = followUpWorld();
		await w.endRun({ data: data(newTask), id: "fj-console-task-1" });
		assert.equal((w.followUps()?.made ?? null) !== null, made, JSON.stringify(newTask));
		w.records.set(ITEM, { ...w.records.get(ITEM), openedFor: opened() });
		Object.assign(w.forge.issue, { author: BOT, authorWrites: false });
		w.openPr();
		w.fail("test");
		w.wait(5 * MIN);
		await w.look();
		assert.equal(w.queued.length, made ? 1 : 0, JSON.stringify(newTask));
	}
});

test("both forges a follow-up acts on say who opened an issue, as an id", async () => {
	const gone = Object.assign(new Error("x"), { status: 404 });
	assert.equal(await githubReads.issueAuthorIdOf({ request: async () => ({ data: { user: { id: 41 } } }), repo: "acme/web", number: 1 }), 41);
	assert.equal(await forgejoReads.issueAuthorIdOf({ request: async () => ({ user: { id: 2 } }), repo: "acme/web", number: 1 }), 2);
	for (const reads of [githubReads, forgejoReads]) {
		assert.equal(await reads.issueAuthorIdOf({ request: async () => ({}), repo: "acme/web", number: 1 }), null);
		assert.equal(await reads.issueAuthorIdOf({ request: async () => { throw gone; }, repo: "acme/web", number: 1 }), null);
	}
});

/** A pickup with everything wired but the record's own answers, and what it did (`ops`): read the item, mint, reserve, run, post. */
function pickupDeps() {
	const ops = [];
	const deps = (wired = {}) => ({
		redis: { incr: async () => (ops.push("reserve"), 1), decr: async () => 0, incrby: async () => 1, decrby: async () => 0, eval: async () => [0, 0], expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null }, softHoldPct: null, scopedLedgers: [],
		mintToken: async () => (ops.push("mint"), "tok"), isDefaultBranchProtected: async () => true, checkItemClosed: async () => (ops.push("item"), { ok: true }),
		prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }), runContainer: async () => (ops.push("ran"), { code: 0, aborted: false }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {}, comment: async () => ops.push("comment"), log: () => {}, now: new Date("2026-12-13T12:00:00Z"),
		...wired,
	});
	return { ops, deps };
}

test("a task's own job whose run was given up ends at pickup, free and silent; a record that cannot be read is tried again, and unwired none starts", async () => {
	const job = { kind: "github", repo: "acme/web", provider: "openai", model: "gpt-x", maxTurns: 8, flow: "fix", target: { type: "issue", number: 2 }, startedBy: "new-task", newTask: { project: "web", by: "ops" }, trigger: { event: "issues", deliveryId: "console-task-0123456789abcdef", sender: null, matched: { index: 0, type: "label", label: "x" } } };
	const { ops, deps } = pickupDeps();
	const record = (jobId) => ({ openedFor: { by: "ops", at: 1, actor: "41", ...(jobId && { labels: ["x"], jobId }) } });
	const result = await runJob(job, deps({ checkTaskStart: async (data) => taskStartStands(data, record()) }));
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved, ops], ["policy", TASK_NOT_STARTED_REASON, false, ["item"]], "after the closed item check, and nothing was minted, reserved, run or posted");
	assert.equal(refusalNetText({ data: job, result }), null);
	assert.equal(endedReceipt({ job: { id: "gh-console-task-0123456789abcdef", data: job }, result }), null);
	await assert.rejects(runJob(job, deps({ checkTaskStart: async () => { throw new Error("valkey"); } })), (e) => e.name !== "TypeError" && /could not be read/.test(e.message));
	assert.equal((await runJob(job, deps())).reason, TASK_NOT_STARTED_REASON);
	assert.deepEqual(ops, ["item", "item", "item"]);
	// An item that closed ends it first, and what a label that joined it is owed is never asked.
	let asked = 0;
	const onClosed = await runJob(job, deps({ checkItemClosed: async () => ({ closed: "closed" }), checkTaskStart: async () => (asked += 1, false) }));
	assert.deepEqual([onClosed.reason, asked], ["item-closed", 0]);
	assert.equal((await runJob(job, deps({ checkTaskStart: async (data) => taskStartStands(data, record("gh-console-task-0123456789abcdef")) }))).outcome, "completed");
	const { startedBy: _s, newTask: _n, ...label } = job;
	assert.equal((await runJob(label, deps())).outcome, "completed", "any other job is not asked");
});

test("pi-dispatch's own label on a task that has its run ends at pickup, free and silent; one that cannot be judged is tried again", async () => {
	const job = { kind: "github", repo: "acme/web", provider: "openai", model: "gpt-x", maxTurns: 8, flow: "fix", target: { type: "issue", number: 2 }, trigger: { event: "issues", deliveryId: "d1", sender: { id: 41 }, matched: { index: 0, type: "label", label: "x" } } };
	const { ops, deps: wired } = pickupDeps();
	const deps = (checkOwnLabel) => wired(checkOwnLabel === undefined ? {} : { checkOwnLabel });
	const record = { openedFor: { by: "ops", at: 1, actor: "41", labels: ["x"], jobId: "gh-console-task-1" } };
	const result = await runJob(job, deps(async (data) => ownLabelStart(data, record)));
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved, ops], ["policy", OWN_LABEL_REASON, false, []], "nothing was read of the forge, minted, reserved, run or posted");
	assert.equal(refusalNetText({ data: job, result }), null);
	assert.equal(endedReceipt({ job: { id: "gh-d1", data: job }, result }), null, "and no receipt says to take the label off and put it on again");
	await assert.rejects(runJob(job, deps(async () => { throw new Error("valkey"); })), (e) => e.name !== "TypeError" && /could not be read/.test(e.message));
	assert.deepEqual(ops, []);
	assert.equal((await runJob({ ...job, trigger: { ...job.trigger, sender: { id: 7 } } }, deps(async (data) => ownLabelStart(data, record)))).outcome, "completed", "a person's label starts a run");
	assert.equal((await runJob(job, deps())).outcome, "completed", "unwired, a label job is one");
});
