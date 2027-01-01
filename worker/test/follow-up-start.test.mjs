import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { FOLLOW_UP_ACTS, FOLLOW_UPS_KEPT, FOLLOW_UP_AGAIN_MS, FOLLOW_UP_CHECKS_WAIT_MS, checksSignature, followUpTries } from "../src/follow-up.mjs";
import { FOLLOW_UP_PUSH_LAG_MS, makeItemAsked, makeItemBusy } from "../src/follow-up-start.mjs";
import { lastFollowUpNow, makeFollowUpAsks } from "../src/follow-up-asks.mjs";
import * as githubReads from "../src/merge-gate-reads.mjs";
import { nextLookOf, WORK_LOOK_BUSY_MS, WORK_LOOK_IDLE_MS } from "../src/pr-look.mjs";
import { JOB_DATA_FIELD_VERSIONS, jobDataNewer } from "../src/job-data-version.mjs";
import { makeRecoveryEnqueuer, runIdOf } from "../src/recovery-queue.mjs";
import { standsOnPerson } from "../src/council-request.mjs";
import { laneOf } from "../src/work-lanes.mjs";
import { WORK_RECORD_MAX_BYTES, causeOf, emptyWorkRecord, isFollowUpStart, makeWorkRecorder, makeWorkStore, workFactsOf, workRecordKey } from "../src/work-record.mjs";
import { BOT, ITEM, MIN, PERSON, followUpWorld, redWorld, sha } from "./helpers/follow-up-world.mjs";

// Issue #1309 part 3 (REQ-FOLLOW-UPS, CONST-TRIGGER-AUTHOR-GATE "Follow-up"): the jobs nobody asked for one by one. Each test
// tries to make one start that must not, or a second where one is due.

const DAY = 24 * 60 * MIN;

test("a red check on the job's own pull request queues one follow-up: its trigger's job on the issue, continuing the session, with what failed", async () => {
	const w = await redWorld({ run: { mayMerge: true, instructions: "Be brief.", followUp: { maxCostUsd: "0.75" } } });
	w.forge.issue.title = "New title";
	await w.look();
	assert.equal(w.queued.length, 1);
	const { id, data } = w.queued[0];
	assert.deepEqual([data.kind, data.repo, data.flow, data.resume, data.instructions, data.target], ["forgejo", "acme/web", "fix", true, "Be brief.", { type: "issue", number: 12, title: "New title", body: "Body" }]);
	assert.equal(data.maxCostUsd, "0.75", "the follow-up's own cap");
	assert.deepEqual([data.mayMerge, data.mayMergePolicy], [undefined, undefined], "never the trigger's merge permission: nobody asked for this run");
	assert.deepEqual(data.followUp, { cause: "checks", try: 1, of: 3, pullRequest: 40, head: w.forge.tips["pi/issue-12"], checks: [{ name: "test", conclusion: "failure", url: "https://ci.example/test", summary: "test broke" }], byPerson: true });
	assert.deepEqual(data.trigger, { event: "issues", action: "follow-up", deliveryId: data.trigger.deliveryId, sender: {}, matched: { index: 0, type: "label", label: "pi:fix" } });
	assert.equal(causeOf(data), "follow-up");
	assert.equal(isFollowUpStart(data), true);
	assert.equal(data.dataVersion, JOB_DATA_FIELD_VERSIONS.followUp);
	assert.deepEqual(jobDataNewer(data, { supported: JOB_DATA_FIELD_VERSIONS.followUp - 1 }), { version: JOB_DATA_FIELD_VERSIONS.followUp }, "a worker of a release before it leaves it alone");
	const entry = w.followUps().sent[0];
	assert.deepEqual([entry.jobId, entry.queued, entry.try, entry.pr], [id, true, 1, 40]);
	assert.equal(w.state(), "held in-flight");
	assert.deepEqual(w.comments, [], "a failed check is on the pull request already: nothing is said there");
	// More looks while it waits, and while it runs, add nothing.
	for (const state of ["waiting", "active"]) { w.queue.get(id).state = state; w.wait(5 * MIN); await w.look(); }
	assert.equal(w.queued.length, 1);
	assert.deepEqual([w.state(), w.followUps().state.try], ["held in-flight", 1], "the try under way, not the next one");
});

test("beside a secret a red pull request goes back to a new run on its branch: with the secret, without a session, and with the same rounds and stops (#1569)", async () => {
	const secret = { resume: undefined, secrets: { NPM_TOKEN: "npm" } };
	const run = { kind: "forgejo", repo: "acme/web", flow: "fix", secrets: { NPM_TOKEN: "npm" }, target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } };
	const redOf = async (followUp) => {
		const w = followUpWorld({ run: { ...secret, ...(followUp && { followUp }) } });
		await w.endRun({ data: run });
		w.openPr();
		w.fail("test");
		await w.wait(5 * MIN).look();
		return w;
	};
	const w = await redOf({ mode: "on" });
	const { id, data } = w.queued[0];
	assert.deepEqual([data.followUp.fresh, data.followUp.try, data.resume, data.secrets], [true, 1, undefined, { NPM_TOKEN: "npm" }]);
	assert.equal(data.dataVersion, 29, "an older worker would tell it that it opened the pull request itself");
	assert.deepEqual(await w.pickup(w.queued[0]), { ok: true });
	// It counts and stops as one that keeps its session: the next failure is round 2, and the same one again is a person's.
	await w.runFollowUp(w.queued[0], { after: () => w.fail("lint") });
	await w.wait(5 * MIN).look();
	assert.deepEqual([w.queued.length, w.queued[1].data.followUp.try, w.queued[1].data.followUp.fresh, w.queued[1].id === id], [2, 2, true, false]);
	await w.runFollowUp(w.queued[1]);
	await w.wait(5 * MIN).look();
	assert.deepEqual([w.queued.length, w.state()], [2, "stopped follow-up-repeat"]);

	for (const followUp of [undefined, { mode: "off" }]) {
		const none = await redOf(followUp);
		assert.deepEqual([none.queued.length, none.followUps()?.made ?? null], [0, null], "nothing goes back, and nothing is noted");
	}
	const shadow = await redOf({ mode: "shadow" });
	assert.deepEqual([shadow.queued.length, shadow.comments.length, shadow.followUps().shadow.length], [0, 0, 1]);

	// Turned off, or its session switched on, while one waits: the first ends it, the second changes nothing for it.
	const waits = await redOf({ mode: "on" });
	waits.file[0].run.followUp = undefined;
	assert.deepEqual(await waits.pickup(waits.queued[0]), { refused: "follow-up-off" });
	const now = await redOf({ mode: "on" });
	now.file[0].run = { ...now.file[0].run, secrets: undefined, resume: true };
	assert.deepEqual(await now.pickup(now.queued[0]), { ok: true });
	// A run made without a session, under a trigger that keeps one by the time it ends, is not said to have one to go back to.
	const mixed = followUpWorld({});
	await mixed.endRun({ data: run });
	assert.equal(mixed.followUps()?.made ?? null, null);
});

test("a follow-up says whether a person started the run it goes back to, however many tries later, and an older record that does not say it is nobody's (#1241)", async () => {
	const first = { kind: "forgejo", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { sender: { id: 7 }, matched: { index: 0, type: "label", label: "pi:fix" } } };
	const drive = { startedBy: "roadmap-drive", roadmapDrive: { project: "web", roadmap: "a".repeat(64) } };
	for (const [what, data, stands] of [["a person's label", first, true], ["the roadmap's drive", { ...first, ...drive }, false], ["a bot's label", { ...first, trigger: { ...first.trigger, sender: { id: 7, bot: true } } }, false]]) {
		const w = followUpWorld();
		await w.endRun({ data });
		w.openPr();
		w.fail("test");
		w.wait(5 * MIN);
		await w.look();
		// Its first try, and the next one, which goes back to the follow-up's own run.
		for (const turn of [0, 1]) {
			assert.equal(w.queued.length, turn + 1, what);
			const { data: job } = w.queued[turn];
			assert.deepEqual([job.startedBy, job.followUp.byPerson, standsOnPerson(job)], [undefined, stands ? true : undefined, stands], `${what}, try ${turn + 1}`);
			await w.runFollowUp(w.queued[turn], { after: () => w.fail(`test-${turn}`) });
			w.wait(30 * MIN);
			await w.look();
		}
	}
	// A comment's run leaves the change what it was, and one that a bot's comment made push to it leaves nobody behind what fails there. One that pushed nothing changed nothing.
	const asked = (sender) => ({ ...first, trigger: { sender, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "@pi tidy it" } } });
	for (const [what, sender, pushes, stands] of [["a person's comment", { id: 8 }, true, true], ["a bot's comment", { id: 9, bot: true }, true, undefined], ["a bot's comment that pushed nothing", { id: 9, bot: true }, false, true]]) {
		const w = await redWorld();
		await w.endRun({ id: "gh-comment", data: asked(sender), ...(pushes ? {} : { pushes: null }) });
		w.fail("test");
		w.wait(5 * MIN);
		await w.look();
		assert.deepEqual([w.queued.length, w.queued[0]?.data.followUp.byPerson], [1, stands], what);
	}
	const old = await redWorld();
	await old.store.update(ITEM, (record) => { const { byPerson, ...made } = record.followUps.made; assert.equal(byPerson, true); return { ...record, followUps: { ...record.followUps, made } }; });
	await old.look();
	assert.deepEqual([old.queued.length, old.queued[0].data.followUp.byPerson, standsOnPerson(old.queued[0].data)], [1, undefined, false]);
});

test("issue #1843: a follow-up goes back to a change that another agent made, so it is that agent's, unless its automation was kept with pi since, which its pickup reads there", async () => {
	const by = (agent) => ({ kind: "forgejo", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { sender: { id: 7 }, matched: { index: 0, type: "label", label: "pi:fix" } }, ...(agent === undefined ? {} : { agent }) });
	for (const [agent, made, kept] of [["antigravity", "antigravity"], [undefined, undefined], ["pi", undefined], ["a-name-of-nobody", undefined], ["antigravity", undefined, true]]) {
		const w = followUpWorld();
		await w.endRun({ data: by(agent) });
		w.openPr(); w.fail("test"); w.wait(5 * MIN);
		if (kept) w.file[0].run.agent = "pi";
		await w.look();
		assert.deepEqual([w.queued.length, w.queued[0]?.data.agent], [1, made], String(agent));
		if (kept) continue;
		// And the one after that goes back to the follow-up's own run.
		await w.runFollowUp(w.queued[0], { after: () => w.fail("test-2") }); w.wait(30 * MIN); await w.look();
		assert.deepEqual([w.queued.length, w.queued[1]?.data.agent], [2, made], `${agent}, again`);
	}
});

test("the second of two looks, of two workers at once, and of a worker that died after its claim, queues nothing more", async () => {
	const w = await redWorld();
	const [one, two] = [w.makeEngine(), w.makeEngine()];
	// Both read the same record before either claims.
	const record = structuredClone(w.record());
	await w.look({ engine: { consider: async () => null } });
	const looked = structuredClone(w.record());
	await Promise.all([one.consider({ item: ITEM, record: structuredClone(looked) }), two.consider({ item: ITEM, record: structuredClone(looked) })]);
	assert.equal(w.queued.length, 1);
	assert.equal(w.followUps().sent.length, 1);
	assert.ok(record);
	// A claim whose job was never queued: the next look queues that very job.
	const died = await redWorld();
	died.enqueueFails = Object.assign(new Error("gone"), { code: "ECONNRESET" });
	await died.look();
	assert.equal(died.queued.length, 0);
	const claim = died.followUps().sent[0];
	assert.equal(claim.queued, false);
	died.enqueueFails = null;
	died.wait(5 * MIN);
	await died.look();
	assert.deepEqual([died.queued.map((j) => j.id), died.followUps().sent.length, died.followUps().sent[0].queued], [[claim.jobId], 1, true]);
	// One that died after the add and before it said so: the queue knows the job.
	const said = await redWorld();
	await said.look();
	said.records.get(ITEM).followUps.sent[0].queued = false;
	said.wait(5 * MIN);
	await said.look();
	assert.equal(said.queued.length, 1);
	assert.equal(said.state(), "held in-flight");
});

test("a claim that was never queued is given up when its failure is gone, and is not turned into a job for another one", async () => {
	const w = await redWorld();
	w.enqueueFails = new Error("down");
	await w.look();
	w.enqueueFails = null;
	w.fail("lint");
	await w.look();
	assert.equal(w.queued.length, 0, "not the old claim's job for a new failure");
	assert.equal(w.state(), "held moved");
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual(w.queued.map((j) => [j.data.followUp.try, j.data.followUp.checks[0].name]), [[2, "lint"]], "its try stays used");
});

test("the same failure after a follow-up starts nothing and goes to a person; another failure is another try, three in all", async () => {
	const w = await redWorld();
	await w.look();
	await w.runFollowUp(w.queued[0]);
	await w.look();
	assert.equal(w.queued.length, 1, "red the same way at a new head");
	assert.equal(w.state(), "stopped follow-up-repeat");
	assert.equal(laneOf(workFactsOf(w.record())).lane, "you");
	for (let i = 0; i < 4; i++) { w.wait(30 * MIN); await w.look(); }
	assert.equal(w.queued.length, 1);

	const three = await redWorld();
	await three.look();
	for (const name of ["lint", "types", "build", "docs"]) {
		const last = three.queued.at(-1);
		if (three.queue.get(last.id).state !== "completed") await three.runFollowUp(last, { after: () => three.fail(name) });
		three.wait(5 * MIN);
		await three.look();
	}
	assert.deepEqual(three.queued.map((j) => [j.data.followUp.try, j.data.followUp.checks[0].name]), [[1, "test"], [2, "lint"], [3, "types"]]);
	assert.equal(three.state(), "stopped follow-up-cap");
	assert.equal(new Set(three.queued.map((j) => j.id)).size, 3);
});

test("a job that closes its pull request and opens another gets no new tries, so it cannot go round for ever", async () => {
	const w = await redWorld();
	let names = 0;
	for (let i = 0; i < 12; i++) {
		w.wait(5 * MIN);
		await w.look();
		const last = w.queued.at(-1);
		if (last && w.queue.get(last.id).state === "waiting") await w.runFollowUp(last, { after: () => { w.openPr({ number: 41 + i }); w.fail(`renamed-${names++}`); } });
	}
	assert.equal(w.queued.length, 3);
});

test("the runs of a review trigger on the pull request use its tries", async () => {
	const w = await redWorld();
	const review = { kind: "forgejo", repo: "acme/web", flow: "review", resume: true, target: { type: "pull_request", number: 40 }, trigger: { matched: { index: 1, type: "pull_request", action: "review_submitted" } } };
	for (const id of ["v1", "v2", "v3"]) { w.wait(MIN); await w.endRun({ id, data: review }); }
	await w.look();
	assert.equal(w.queued.length, 0);
	assert.equal(w.state(), "stopped follow-up-cap");
	assert.deepEqual(w.record().runs.filter((r) => r.reviewOf === 40).map((r) => r.cause), ["start", "start", "start"]);
});

test("a pull request that is not the job's own never gets one: a person's, a fork's of the same branch name, another base, another branch", async () => {
	for (const [what, over] of [["a person opened it", { author: PERSON }], ["a fork's", { author: PERSON, headRepo: "stranger/web" }], ["ours, into another branch", { base: "release" }], ["ours, from a fork", { headRepo: "pibot/web" }]]) {
		const w = await redWorld();
		w.openPr(over);
		for (let i = 0; i < 3; i++) { w.wait(30 * MIN); await w.look(); }
		assert.equal(w.queued.length, 0, what);
		assert.equal(w.state(), null, `${what}: nothing is said of it either`);
	}
	// Judged ours, and something else by the time a start is due: the fresh read has the last word.
	for (const [what, over] of [["its base moved to another branch", { base: "release" }], ["its head is another branch", { branch: "pi/issue-13" }], ["another account's after all", { author: PERSON }]]) {
		const w = await redWorld();
		await w.look({ engine: { consider: async () => null } });
		const looked = structuredClone(w.record());
		Object.assign(w.forge.pr, over);
		if (over.branch) w.forge.tips[over.branch] = w.forge.tips["pi/issue-12"];
		await w.engine.consider({ item: ITEM, record: looked });
		assert.equal(w.queued.length, 0, what);
	}
});

test("someone else's push ends it, however it is told: a newer head, a head the last run only found, or a push while a start is due", async () => {
	const pushed = await redWorld();
	pushed.push(PERSON);
	await pushed.look();
	assert.equal(pushed.state(), "stopped follow-up-head-taken");
	// The person's push is fixed up by nobody: it stays theirs, failing another way or not.
	pushed.fail("other");
	pushed.wait(DAY);
	await pushed.look();
	assert.equal(pushed.queued.length, 0);

	// A comment's run on the branch that pushes nothing finds the person's commit there: that is not the job's push.
	const found = await redWorld();
	found.push(PERSON);
	found.wait(MIN);
	await found.endRun({ id: "c1", pushes: null, data: { kind: "forgejo", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 1, type: "comment", phrase: "@pi" } } } });
	assert.equal(found.followUps().pushed.head, found.forge.tips["pi/issue-12"], "noted as the branch's tip");
	await found.look();
	assert.equal(found.state(), "stopped follow-up-head-taken", "and its pusher is asked for");
	assert.equal(found.queued.length, 0);

	// Our own account's later push, outside any run: the head is not the one the last run left.
	const ours = await redWorld();
	ours.push(BOT);
	await ours.look();
	assert.equal(ours.queued.length, 0);

	// The label puts it back in the job's hands: what that run pushes is followed again, with this pull request's tries.
	pushed.wait(MIN);
	await pushed.endRun({ id: "r2" });
	await pushed.look();
	assert.equal(pushed.queued.length, 1);
});

test("a pull request that lags its branch is not read as someone's push", async () => {
	const w = await redWorld();
	const old = w.forge.tips["pi/issue-12"];
	await w.look({ engine: { consider: async () => null } });
	// Long after the head last moved, so nothing but the branch itself says that it is only behind.
	w.wait(DAY);
	await w.endRun({ id: "r2" });
	w.forge.pr.head = old;
	await w.look();
	assert.equal(w.state(), "held unread");
	assert.equal(w.followUps().stopped, null, "no stop that would hold");
	w.forge.pr.head = null;
	w.wait(5 * MIN);
	await w.look();
	assert.equal(w.queued.length, 1);
});

test("who pushed is not known: nothing starts, and after a quarter of an hour a person is told", async () => {
	const w = await redWorld();
	w.forge.pushes = {};
	await w.look();
	assert.deepEqual([w.queued.length, w.state()], [0, "held unread"], "the forge may not have written it down yet");
	w.wait(FOLLOW_UP_PUSH_LAG_MS);
	await w.look();
	assert.deepEqual([w.queued.length, w.state()], [0, "unable push-unread"]);
	// The same where the tip could not be read when the run ended.
	const blind = followUpWorld();
	blind.forge.down = Object.assign(new Error("x"), { status: 502 });
	await blind.endRun();
	blind.forge.down = null;
	blind.openPr();
	blind.fail("test");
	await blind.look();
	assert.deepEqual([blind.queued.length, blind.state()], [0, "unable push-unread"]);
	assert.deepEqual(blind.logs[0], { event: "follow_up_push_unread", runId: blind.record().runs[0].runId, reason: "status-502" });
});

test("held while a person is asked, while a job of the item waits or runs, and while dispatch is paused; then it goes", async () => {
	const w = await redWorld();
	for (const [why, set, clear] of [["asked", () => w.asks.add("q"), () => w.asks.clear()], ["on-hold", () => w.asks.add("on-hold"), () => w.asks.clear()], ["busy", () => w.others.push(ITEM), () => w.others.pop()], ["busy", () => w.others.push("forgejo:acme/web#40"), () => w.others.pop()], ["paused", () => { w.paused = true; }, () => { w.paused = false; }]]) {
		set();
		const record = await w.look();
		assert.deepEqual([w.queued.length, w.state()], [0, `held ${why}`], why);
		assert.equal(nextLookOf(record, w.at), w.at + WORK_LOOK_BUSY_MS, "asked again in five minutes");
		assert.equal(laneOf(workFactsOf(record)).lane, "line", "it waits its turn: no person is needed for it");
		clear();
		w.wait(5 * MIN);
	}
	// Whether a person is asked could not be read, or the queues: that is a hold, never a no.
	w.asks = new Error("valkey");
	await w.look();
	assert.deepEqual([w.queued.length, w.state()], [0, "held unread"]);
	w.asks = new Set();
	w.others = new Error("valkey");
	await w.look();
	assert.equal(w.queued.length, 0);
	w.others = [];
	await w.look();
	assert.equal(w.queued.length, 1);
});

test("everything is read again before the claim, so what changed since the look starts nothing", async () => {
	const cases = [
		["the checks passed on a re-run", (w) => { w.forge.failing = []; }, "held moved"],
		["another check failed too", (w) => w.fail("test", "lint"), "held moved"],
		["a conflict was pushed under it", (w) => { w.forge.pr.mergeable = "conflict"; w.forge.failing = []; }, "held moved"],
		["the pull request closed", (w) => { w.forge.pr.state = "closed"; }, "held pull-request-changed"],
		["it is a fork's after all", (w) => { w.forge.pr.headRepo = "pibot/web"; }, "held pull-request-changed"],
		["it became a draft", (w) => { w.forge.pr.draft = true; }, "held pull-request-changed"],
		["the issue closed", (w) => { w.forge.issue.state = "closed"; }, "held item-closed"],
		["someone pushed", (w) => w.push(PERSON), "stopped follow-up-head-taken"],
		["the worker's own account pushed, as a run that crashed does", (w) => w.push(BOT), "held moved"],
		["something was pushed, and the forge does not say by whom yet", (w) => { w.push(PERSON); w.forge.pushes = {}; }, "held moved"],
		["there are more checks than were read", (w) => { w.forge.checksOver = true; }, "unable too-many-checks"],
		["the author may not write any more", (w) => { w.forge.issue.authorWrites = false; }, "unable author-not-writer"],
		["whether the author may write is not known", (w) => { w.forge.issue.authorWrites = null; }, "unable author-unread"],
		["the worker's own identity is not known", (w) => { w.forge.self = null; }, "held unread"],
		["the forge is down", (w) => { w.forge.down = Object.assign(new Error("x"), { status: 503 }); }, "held unread"],
		["the trigger was turned off", (w) => { w.file[0].run.followUp = { mode: "off" }; }, null],
		["the project opted out", (w) => { w.optedOut = true; }, null],
		["the trigger is another one now", (w) => { w.file.unshift({ on: { type: "label", any: ["deploy"] }, run: { kind: "forgejo", flow: "ship", resume: true } }); }, null],
		["the trigger stopped resuming", (w) => { w.file[0].run.resume = false; }, null],
	];
	for (const [what, change, state] of cases) {
		const w = await redWorld();
		await w.look({ engine: { consider: async () => null } });
		const looked = structuredClone(w.record());
		change(w);
		await w.engine.consider({ item: ITEM, record: looked });
		assert.deepEqual([w.queued.length, w.state(), w.followUps().sent.length], [0, state, 0], what);
	}
	// The same for a conflict: main moved on since, so it is another one, judged by the next look.
	const moved = followUpWorld();
	await moved.endRun();
	moved.openPr({ mergeable: "conflict" });
	await moved.look({ engine: { consider: async () => null } });
	const seen = structuredClone(moved.record());
	moved.push(PERSON, "main");
	await moved.engine.consider({ item: ITEM, record: seen });
	assert.deepEqual([moved.queued.length, moved.state(), moved.comments.length], [0, "held moved", 0]);
	// A triggers file that does not read says nothing new and starts nothing.
	const w = await redWorld();
	w.fileText = "{";
	await w.look();
	assert.deepEqual([w.queued.length, w.state()], [0, null]);
	w.fileText = JSON.stringify({ version: 999, triggers: [] });
	await w.look();
	assert.equal(w.queued.length, 0);
});

test("no claim written, no job: a store that does not answer starts nothing, and the next look does", async () => {
	const w = await redWorld();
	await w.look({ engine: { consider: async () => null } });
	const looked = structuredClone(w.record());
	w.storeFails = "ECONNRESET";
	await w.engine.consider({ item: ITEM, record: looked }).catch(() => {});
	assert.equal(w.queued.length, 0);
	w.storeFails = null;
	await w.look();
	assert.equal(w.queued.length, 1);
});

test("maxItemUsd is asked against the item's settled spend, before anything is read or reserved", async () => {
	const w = await redWorld({ run: { maxCostUsd: "2.00", followUp: { maxItemUsd: "3.00" } } });
	await w.endRun({ id: "r2", micros: 600_000 });
	await w.look({ engine: { consider: async () => null } });
	const calls = w.forge.calls;
	await w.engine.consider({ item: ITEM, record: structuredClone(w.record()) });
	assert.deepEqual([w.queued.length, w.state(), w.forge.calls], [0, "stopped follow-up-item-spend", calls], "1.10 spent and 2.00 more is past 3.00");
});

test("a conflict is sent once for the commit it met, with one comment; main moving on under it says nothing more", async () => {
	const w = followUpWorld();
	await w.endRun();
	w.openPr({ mergeable: "conflict" });
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual(w.queued[0].data.followUp, { cause: "conflict", try: 1, of: 3, pullRequest: 40, head: w.forge.tips["pi/issue-12"], base: w.forge.tips.main, checks: [], byPerson: true });
	assert.equal(w.comments.length, 1);
	assert.equal(w.comments[0].number, 40, "on the pull request");
	assert.match(w.comments[0].text, /^This pull request no longer merges into the default branch at [0-9a-f]{12}\. pi-dispatch sends it back to the job that made the change \(round 1 of 3\)\.$/);
	await w.runFollowUp(w.queued[0], { after: () => { w.forge.pr.mergeable = "clean"; } });
	await w.look();
	assert.equal(w.state(), null);
	// Main moves into it again: another conflict, another comment.
	w.forge.pr.mergeable = "conflict";
	w.push(PERSON, "main");
	w.wait(30 * MIN);
	await w.look();
	assert.deepEqual([w.queued.length, w.comments.length], [2, 2]);

	// Issue #1470: what waits is a To do somebody holds until a day, which no reply on the item answers.
	const onHold = followUpWorld();
	await onHold.endRun();
	onHold.openPr({ mergeable: "conflict" });
	onHold.asks.add("on-hold");
	for (let i = 0; i < 3; i++) { onHold.push(PERSON, "main"); onHold.wait(5 * MIN); await onHold.look(); }
	assert.deepEqual([onHold.queued.length, onHold.comments.length, onHold.state()], [0, 1, "held on-hold"]);
	assert.match(onHold.comments[0].text, /once the To do on this work is reported\.$/);

	const asked = followUpWorld();
	await asked.endRun();
	asked.openPr({ mergeable: "conflict" });
	asked.asks.add("q");
	for (let i = 0; i < 5; i++) { asked.push(PERSON, "main"); asked.wait(5 * MIN); await asked.look(); }
	assert.equal(asked.queued.length, 0);
	assert.equal(asked.comments.length, 1, "five commits on main, one conflict that waits: said once");
	assert.match(asked.comments[0].text, /once the open question on this work is answered\.$/);
	assert.equal(asked.state(), "held asked");
	asked.asks.clear();
	await asked.look();
	assert.equal(asked.queued.length, 1);
	// Its job could not resolve it: a person gets it, and asks for one more. The same conflict is not said a second time.
	const still = followUpWorld();
	await still.endRun();
	still.openPr({ mergeable: "conflict" });
	await still.look();
	await still.runFollowUp(still.queued[0]);
	still.wait(5 * MIN);
	await still.look();
	assert.equal(still.state(), "stopped follow-up-repeat");
	assert.equal((await still.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: still.record().pr.head })).ok, true);
	await still.look();
	assert.deepEqual([still.queued.length, still.comments.length], [2, 1]);

	// A conflict nothing is sent for any more says that it is a person's.
	const used = await redWorld({ run: { followUp: { maxTries: 1 } } });
	await used.look();
	await used.runFollowUp(used.queued[0], { after: () => { used.forge.failing = []; used.forge.pr.mergeable = "conflict"; } });
	await used.look();
	assert.deepEqual([used.state(), used.comments.length], ["stopped follow-up-cap", 1]);
	assert.match(used.comments[0].text, /pi-dispatch does not send it back to its job again: it needs a person\.$/);
	// Nothing was ever sent here, so there is no "again".
	const dear = followUpWorld({ run: { followUp: { maxItemUsd: "2.00" } } });
	await dear.endRun();
	dear.openPr({ mergeable: "conflict" });
	dear.wait(5 * MIN);
	await dear.look();
	assert.equal(dear.state(), "stopped follow-up-item-spend");
	assert.match(dear.comments[0].text, /pi-dispatch does not send it back to its job: it needs a person\.$/);
});

test("in shadow everything is recorded and nothing starts: no job, no comment, and each failure counted once", async () => {
	const w = await redWorld({ run: { followUp: { mode: "shadow" } } });
	for (let i = 0; i < 3; i++) { await w.look(); w.wait(30 * MIN); }
	w.openPr({ mergeable: "conflict" });
	w.push(PERSON, "main");
	await w.look();
	assert.deepEqual([w.queued, w.comments, w.followUps().sent], [[], [], []]);
	assert.equal(w.state(), "would");
	assert.deepEqual(w.followUps().shadow.map((s) => [s.cause, s.try]), [["checks", 1], ["conflict", 2]]);
	assert.equal(laneOf(workFactsOf(w.record())).lane, "you", "a person has to fix it: nothing is going to");
	// A forge that was not measured records the same, and says why it is not sent.
	const unmeasured = await redWorld({ acts: { ...FOLLOW_UP_ACTS, forgejo: false }, run: { followUp: { mode: "on" } } });
	await unmeasured.look();
	assert.deepEqual([unmeasured.queued, unmeasured.state()], [[], "would forge-not-measured"]);
	// GitLab's was (issue #1443): it sends.
	const gitlab = await redWorld({ kind: "gitlab", run: { followUp: { mode: "on" } } });
	await gitlab.look();
	assert.deepEqual([gitlab.queued.length, gitlab.queued[0].data.kind, gitlab.state()], [1, "gitlab", "held in-flight"]);
});

test("off: nothing is read, noted or said", async () => {
	const w = followUpWorld({ run: { followUp: { mode: "off" } } });
	await w.endRun();
	assert.equal(w.forge.calls, 0);
	assert.equal(w.followUps(), null);
	// A later run of a trigger that does not follow up takes the item out of following.
	const was = await redWorld();
	was.file[0].run.followUp = { mode: "off" };
	was.wait(MIN);
	await was.endRun({ id: "r2" });
	assert.deepEqual([was.followUps().made, was.followUps().pushed], [null, null]);
	// So does an issue trigger's run, which gets none: what it pushed is not the label job's to fix.
	const closing = await redWorld();
	closing.file.push({ on: { type: "issue", action: ["closed"] }, run: { kind: "forgejo", flow: "wrap-up", resume: true } });
	closing.wait(MIN);
	await closing.endRun({ id: "i1", data: { kind: "forgejo", repo: "acme/web", flow: "wrap-up", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 1, type: "issue", action: "closed" } } } });
	await closing.look();
	assert.deepEqual([closing.followUps().made, closing.queued.length], [null, 0]);
});

test("what a run pushed is noted only for the item's own branch: never for a fork, a replica, a run that never started, or an item no following trigger worked on", async () => {
	const base = { kind: "forgejo", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } };
	for (const [what, data, started] of [["a fork", { ...base, fork: { fromJob: "x" } }, true], ["a replica", { ...base, replica: 1, replicas: 2 }, true], ["never started", base, false], ["a comment on an unfollowed item", { ...base, trigger: { matched: { index: 1, type: "comment", phrase: "@pi" } } }, true]]) {
		const w = followUpWorld();
		w.push(BOT);
		let reads = 0;
		const engine = w.makeEngine({ store: { ...w.store, read: (...args) => { reads += 1; return w.store.read(...args); } } });
		await w.endRun({ data, started, pushes: null, engine });
		assert.deepEqual([w.followUps(), w.forge.calls], [null, 0], what);
		if (!started) assert.equal(reads, 0, "a refused run costs no read of the record either");
	}
});

test("one last round goes past the limit, at the head the person saw, and ends the task; Stop following sends none until it is taken back", async () => {
	const w = await redWorld();
	await w.look();
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: w.record().pr.head }), { ok: false, why: "not-stopped" });
	await w.runFollowUp(w.queued[0]);
	await w.look();
	assert.equal(w.state(), "stopped follow-up-repeat");
	const head = w.record().pr.head;
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: sha() }), { ok: false, why: "moved" });
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 41, head }), { ok: false, why: "moved" });
	assert.equal(w.queued.length, 1, "asking starts nothing itself");
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head }), { ok: true });
	assert.deepEqual(w.schedules.at(-1), [ITEM, "forgejo", w.at], "a look is asked for now");
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head }), { ok: false, why: "asked" });
	// Every other check still stands: the author's access here, then nothing in the way.
	w.forge.issue.authorWrites = false;
	await w.look();
	assert.deepEqual([w.queued.length, w.followUps().again, w.followUps().end], [1, null, null], "it could not go, does not wait to surprise anyone, and ended nothing: they are asked again");
	w.forge.issue.authorWrites = true;
	await w.look();
	assert.equal(w.state(), "stopped follow-up-repeat");
	assert.equal((await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head })).ok, true);
	await w.look();
	assert.deepEqual(w.queued.map((j) => [j.data.followUp.try, j.data.followUp.end]), [[1, undefined], [2, "last"]], "the job is told that it is the last one");
	assert.deepEqual([w.queued[0].data.dataVersion, w.queued[1].data.dataVersion], [JOB_DATA_FIELD_VERSIONS.followUp, 28], "a worker of a release before it leaves it alone");
	assert.deepEqual([w.followUps().again, w.followUps().end.jobId], [null, w.queued[1].id], "used");
	assert.deepEqual(w.followUps().sent.map((s) => [s.n, s.end]), [[1, undefined], [1, "last"]], "how many checks each went back for");
	assert.equal(workFactsOf(w.record()).followUp.end.choice, "last");
	await w.runFollowUp(w.queued[1]);
	await w.look();
	assert.deepEqual([w.queued.length, w.state()], [2, "stopped ended"], "one, and no more by itself");
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: w.record().pr.head }), { ok: false, why: "ended" }, "and nobody is asked twice");
	// Nor for another failure, nor after a run a person asked for on the same work.
	w.fail("lint");
	w.wait(MIN);
	await w.endRun({ id: "c1", data: { ...w.queued[0].data, followUp: undefined, trigger: { matched: { index: 0, type: "comment", phrase: "@pi" } } } });
	await w.look();
	assert.deepEqual([w.queued.length, w.state()], [2, "stopped ended"]);
	assert.equal(laneOf(workFactsOf(w.record()), {}, w.at).lane, "you", "what is left is a person's to merge or to close");
	// A task started anew on another pull request is another task's work.
	w.records.get(ITEM).followUps.end = null;
	w.records.get(ITEM).followUps.stopped = null;
	w.fail("test");
	w.wait(MIN);
	await w.look();

	assert.deepEqual(await w.asksOf.stop({ item: ITEM }), { ok: true });
	assert.deepEqual(await w.asksOf.stop({ item: ITEM }), { ok: false, why: "already" });
	assert.equal(w.state(), "stopped person");
	w.fail("another");
	w.wait(MIN);
	await w.endRun({ id: "r9" });
	await w.look();
	assert.equal(w.queued.length, 2, "a new run does not undo what a person said");
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: w.record().pr.head }), { ok: false, why: "person" });
	assert.deepEqual(await w.asksOf.resume({ item: ITEM }), { ok: true, look: "ok" });
	// Where no look can come, or nobody knows, the stop is taken back all the same and the answer says which.
	const { schedule } = w.store;
	for (const [answer, look] of [["kept", "ok"], ["capped", "capped"], [{ error: "ECONNRESET" }, null]]) {
		await w.asksOf.stop({ item: ITEM });
		w.store.schedule = async () => answer;
		assert.deepEqual([await w.asksOf.resume({ item: ITEM }), w.followUps().off], [{ ok: true, look }, null]);
	}
	w.store.schedule = schedule;
	await w.look();
	assert.equal(w.queued.length, 3);
	assert.deepEqual(await w.asksOf.stop({ item: "nope" }), { ok: false, why: "item-invalid" });
	assert.deepEqual(await w.asksOf.stop({ item: "forgejo:acme/web#99" }), { ok: false, why: "gone" });
	w.storeFails = "ECONNRESET";
	// An ask reads first, so nothing was written; the other two write at once, and one that was not answered may stand.
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head }), { ok: false, why: "unreachable" });
	assert.deepEqual(await w.asksOf.resume({ item: ITEM }), { ok: false, why: "unsure" });
});

/** A task whose follow-ups stopped at a repeated failure, its third look from now a person's to ask for. */
async function stoppedWorld() {
	const w = await redWorld();
	await w.look();
	await w.runFollowUp(w.queued[0]);
	await w.look();
	assert.equal(w.state(), "stopped follow-up-repeat");
	return w;
}

test("how the last follow-up sent stands on the queues: by its id on any of them, whose automation sent it and what it may cost, and not known where one was not asked", async () => {
	const data = { flow: "fix", trigger: { matched: { index: 0 } }, maxCostUsd: "2.00" };
	const queueOf = (id = null, state = "waiting", over = {}) => ({ getJob: async (asked) => (asked === id ? { id, data: { ...data, ...over }, getState: async () => state } : null) });
	const record = { followUps: { made: { flow: "fix", matched: { index: 0 } }, sent: [{ jobId: "f1" }, { jobId: "f2" }] } };
	const now = (queues, whole = true, over = {}) => lastFollowUpNow({ record: { ...record, ...over }, queues, whole });
	assert.deepEqual(await now([queueOf(), queueOf("f1")]), { state: "gone" }, "an earlier one is not the last");
	for (const [state, said] of [["active", "running"], ["waiting", "waiting"], ["delayed", "waiting"], ["prioritized", "waiting"], ["paused", "waiting"], ["completed", "done"], ["failed", "done"]]) assert.deepEqual(await now([queueOf(), queueOf("f2", state)]), { state: said, other: false, capMicros: 2_000_000 }, state);
	for (const over of [{ flow: "other" }, { trigger: { matched: { index: 1 } } }, { trigger: undefined }]) assert.equal((await now([queueOf("f2", "waiting", over)])).other, true);
	assert.equal((await now([queueOf("f2")], true, { followUps: { ...record.followUps, made: null } })).other, true);
	assert.equal((await now([queueOf("f2", "waiting", { maxCostUsd: undefined })])).capMicros, null);
	assert.equal((await now([queueOf("f2", "waiting", { maxCostUsd: "none" })])).capMicros, null, "issue #1456: a word no follow-up is queued with is no cap, and no reason to fail the read");
	// Not every queue there is: what was found stands, and an absence is not known.
	assert.deepEqual(await now([queueOf()], false), { state: null });
	assert.equal((await now([queueOf("f2", "active")], false)).state, "running");
	// A worker that died: the run goes on as a recovery, a job of its own id, which the record knows as the run it continues.
	const both = (jobs) => ({ getJob: async (asked) => (Object.hasOwn(jobs, asked) ? { id: asked, data: { ...data, recover: true }, getState: async () => jobs[asked] } : null) });
	for (const [jobs, said] of [[{ f2: "failed", "f2.r1": "active" }, "running"], [{ f2: "failed", "f2.r1": "waiting" }, "waiting"], [{ f2: "failed", "f2.r1": "failed", "f2.r2": "delayed" }, "waiting"], [{ f2: "completed", "f2.r1": "completed" }, "done"], [{ "f2.r1": "active" }, "running"], [{ f2: "failed" }, "done"]]) {
		const { state, other, capMicros } = await now([both(jobs)]);
		assert.deepEqual([state, other, capMicros], [said, false, 2_000_000], JSON.stringify(jobs));
	}
	assert.equal((await now([both({ f2: "failed" }), both({ "f2.r1": "active" })])).state, "running", "a recovery waits for the host that holds its checkpoint, on that host's own queue");
	// With a queue that was not asked, one that ended may go on there: only the last a run ever gets is known to be over.
	assert.deepEqual([(await now([both({ f2: "failed" })], false)).state, (await now([both({ f2: "failed", "f2.r2": "failed" })], false)).state], [null, "done"]);
	assert.equal((await now([queueOf("f2", "failed")], false)).state, "done", "and one that no recovery is made of is over where it ended");
	// What the record says is over is asked of nobody.
	const down = { getJob: async () => { throw new Error("down"); } };
	await assert.rejects(now([down]), /down/);
	for (const over of [{ runs: [{ runId: "f2", final: true }] }, { followUps: { ...record.followUps, sent: [{ jobId: "f2", unrun: true }] } }, { followUps: {} }]) assert.deepEqual(await now([down], false, over), { state: "gone" });
});

test("an approval that its deadline declined is no person's answer: the stop holds and no try is given, where a person's own decision hands the work back", async () => {
	const label = { kind: "forgejo", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } };
	const id = "a".repeat(64);
	const runs = {
		expiry: { ...label, approvalRequestId: id, trigger: { ...label.trigger, deliveryId: `expiry-${id}`, comment: { body: "/decline" } } },
		answer: { ...label, approvalRequestId: id, trigger: { ...label.trigger, deliveryId: "c-1", comment: { body: "/decline" } } },
	};
	for (const [cause, data] of Object.entries(runs)) {
		const w = await redWorld({ run: { followUp: { maxTries: 1 } } });
		await w.look();
		const job = w.queued.at(-1);
		w.wait(MIN);
		assert.deepEqual(await w.pickup(job), { ok: true });
		await w.engine.noteStarted(job.data, { jobId: job.id });
		await w.runFollowUp(job, { after: () => w.fail("other") });
		w.wait(20 * MIN);
		await w.look();
		assert.equal(w.state(), "stopped follow-up-cap");
		const { stopped } = w.followUps();
		w.file = [{ ...w.file[0], run: { ...w.file[0].run, followUp: { maxTries: 3 } } }];
		w.wait(60 * MIN);
		await w.endRun({ id: cause === "expiry" ? `approval-expiry-${id}` : "run-answer", data });
		assert.equal(w.record().runs[0].cause, cause);
		w.fail("third");
		w.wait(20 * MIN);
		await w.look();
		assert.deepEqual([w.queued.length, w.state()], cause === "expiry" ? [1, "stopped follow-up-cap"] : [2, "held in-flight"], cause);
		if (cause === "expiry") assert.deepEqual(w.followUps().stopped, stopped);
	}
});

test("an ask that no look would come for is answered no and leaves nothing behind, whatever a later look finds", async () => {
	for (const [answer, why] of [["capped", "capped"], [{ error: "ECONNRESET" }, "unreachable"]]) {
		const w = await stoppedWorld();
		const schedule = w.store.schedule;
		w.store.schedule = async () => { assert.equal(w.followUps().again, null, "nothing is armed before the look is sure"); return answer; };
		assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: w.record().pr.head }), { ok: false, why });
		assert.equal(w.followUps().again, null);
		// The item is followed again later, as by a run that ended on it: its look has nothing to send.
		w.store.schedule = schedule;
		w.wait(20 * MIN);
		await w.look();
		assert.deepEqual([w.queued.length, w.state()], [1, "stopped follow-up-repeat"], why);
	}
	// The ask is the record's, so one that could not be written after its look was sure is no ask either, and says so.
	const w = await stoppedWorld();
	const update = w.store.update;
	w.store.update = async () => ({ error: "ECONNRESET" });
	assert.deepEqual(await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: w.record().pr.head }), { ok: false, why: "unsure" });
	w.store.update = update;
	assert.equal(w.followUps().again, null);
	// A look that came in between found no ask: the next is brought forward, so the person waits for no other.
	const late = await stoppedWorld();
	const first = late.schedules.length;
	late.store.schedule = async (ref, kind, at) => { late.schedules.push([ref, kind, at]); if (late.schedules.length === first + 1) await late.look(); return "ok"; };
	assert.deepEqual(await late.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: late.record().pr.head }), { ok: true });
	assert.deepEqual(late.schedules.slice(first), [[ITEM, "forgejo", late.at], [ITEM, "forgejo", late.at]]);
	await late.look();
	assert.equal(late.queued.length, 2);
	// One that lets the item go in between, and no other to be had after it: the ask stands and nothing may come for it, so nobody is
	// told that one does.
	for (const last of ["capped", { error: "ECONNRESET" }]) {
		const lost = await stoppedWorld();
		let asked = 0;
		lost.store.schedule = async () => (++asked === 1 ? "ok" : last);
		assert.deepEqual(await lost.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: lost.record().pr.head }), { ok: false, why: "unsure" });
		assert.equal(asked, 2);
	}
});

test("a Stop following taken back says at once what holds then: the stop it had, or nothing until a look says it", async () => {
	const w = await stoppedWorld();
	const before = w.followUps().state;
	w.wait(MIN);
	await w.asksOf.stop({ item: ITEM });
	assert.equal(w.state(), "stopped person");
	w.wait(MIN);
	await w.asksOf.resume({ item: ITEM });
	assert.deepEqual([w.state(), w.followUps().state.at], ["stopped follow-up-repeat", w.followUps().stopped.at]);
	assert.deepEqual(w.followUps().state, { ...before, at: w.followUps().stopped.at }, "as if nobody had stopped it");
	assert.equal((await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: w.record().pr.head })).ok, true, "so one more may be asked for, with no look in between");
	// One it never had, and one a run someone asked for has ended since, are no stop: the next look says what is.
	const fresh = await redWorld();
	await fresh.look();
	await fresh.asksOf.stop({ item: ITEM });
	await fresh.asksOf.resume({ item: ITEM });
	assert.equal(fresh.state(), null);
	const asked = await stoppedWorld();
	await asked.asksOf.stop({ item: ITEM });
	asked.wait(MIN);
	await asked.endRun({ id: "asked-for" });
	await asked.asksOf.resume({ item: ITEM });
	assert.equal(asked.state(), null);
});

test("a last round that a question holds goes when it is answered, and is dropped after an hour", async () => {
	const stopped = async () => { const w = await redWorld(); await w.look(); await w.runFollowUp(w.queued[0]); await w.look(); w.asks.add("q"); await w.asksOf.end({ choice: "last", item: ITEM, pullRequest: 40, head: w.record().pr.head }); await w.look(); return w; };
	const soon = await stopped();
	assert.equal(soon.state(), "held asked");
	soon.asks.clear();
	soon.wait(30 * MIN);
	await soon.look();
	assert.equal(soon.queued.length, 2);
	const late = await stopped();
	late.wait(FOLLOW_UP_AGAIN_MS);
	await late.look();
	late.asks.clear();
	late.wait(5 * MIN);
	await late.look();
	assert.deepEqual([late.queued.length, late.state()], [1, "stopped follow-up-repeat"]);
});

test("at pickup the claim is asked for and everything is read once more; what is gone or off ends it, and what did not answer is no yes", async () => {
	const due = async () => { const w = await redWorld(); await w.look(); const [job] = w.queued; w.queue.get(job.id).state = "active"; return { w, job, pick: (over = {}) => w.engine.checkPickup(job.data, { jobId: job.id, attemptsMade: 0, ...over }) }; };
	const open = await due();
	assert.deepEqual(await open.pick(), { ok: true });
	for (const [what, change, refused] of [
		["no claim on the record for this id", (d) => { d.job.id = "fj-follow-up-0"; }, "follow-up-stale"],
		["the record is gone", (d) => d.w.records.clear(), "follow-up-stale"],
		["the trigger was turned off", (d) => { d.w.file[0].run.followUp = { mode: "off" }; }, "follow-up-off"],
		["the trigger only records now", (d) => { d.w.file[0].run.followUp = { mode: "shadow" }; }, "follow-up-off"],
		["the trigger is gone", (d) => { d.w.file = []; }, "follow-up-off"],
		["the project opted out", (d) => { d.w.optedOut = true; }, "follow-up-off"],
		["Stop following", (d) => d.w.asksOf.stop({ item: ITEM }), "follow-up-off"],
		["someone pushed", (d) => d.w.push(PERSON), "follow-up-head-taken"],
		["the checks passed", (d) => { d.w.forge.failing = []; }, "follow-up-stale"],
		["the pull request merged", (d) => { d.w.forge.pr.state = "merged"; }, "follow-up-stale"],
		["a question was asked", (d) => d.w.asks.add("q"), "follow-up-stale"],
		["the author lost write access", (d) => { d.w.forge.issue.authorWrites = false; }, "follow-up-stale"],
		["the item spent past its limit", (d) => { d.w.file[0].run.followUp = { maxItemUsd: "2.00" }; }, "follow-up-item-spend"],
		["reviews used the tries meanwhile", (d) => { d.w.records.get(ITEM).runs.push(...[1, 2, 3].map((n) => ({ runId: `v${n}`, cause: "start", reviewOf: 40, endedAt: d.w.at, outcome: "completed", final: true, attempts: [] }))); }, "follow-up-cap"],
	]) {
		const d = await due();
		await change(d);
		assert.deepEqual(await d.pick(), { refused }, what);
	}
	for (const [what, change] of [["the forge is down", (d) => { d.w.forge.down = Object.assign(new Error("x"), { status: 503 }); }], ["Valkey is down", (d) => { d.w.storeFails = "ECONNRESET"; }], ["the triggers file is half written", (d) => { d.w.fileText = "{"; }], ["who pushed is not known yet", (d) => { d.w.forge.pushes = {}; }], ["the questions did not answer", (d) => { d.w.asks = new Error("x"); }]]) {
		const d = await due();
		change(d);
		await assert.rejects(d.pick(), undefined, what);
		// The queue's second attempt is asked all of it again, since the first never passed.
		await assert.rejects(d.pick({ attemptsMade: 1 }), undefined, `${what}, the second attempt`);
	}
	// Issue #1456: a job with a word where its cap belongs is none this build queues. It is read as one with no cap to add, where
	// parsing the word threw, and a throw here is a retry that could never end.
	const worded = await due();
	worded.job.data.maxCostUsd = "none";
	assert.deepEqual(await worded.pick(), { ok: true });
	// Stop following ends a later attempt too, whatever the first one did.
	const again = await due();
	assert.deepEqual(await again.pick(), { ok: true });
	await again.w.engine.noteStarted(again.job.data, { jobId: again.job.id });
	await again.w.asksOf.stop({ item: ITEM });
	assert.deepEqual(await again.pick({ attemptsMade: 1 }), { refused: "follow-up-off" });
	// What the record alone says is over is refused before the forge is asked anything.
	const over = await due();
	over.w.records.get(ITEM).checks = { state: "passed", passed: 2, failed: 0, pending: 0 };
	const calls = over.w.forge.calls;
	assert.deepEqual([await over.pick(), over.w.forge.calls], [{ refused: "follow-up-stale" }, calls]);
});

test("issue #1580: a follow-up that a fault stopped gives its round back, and uses it when its container starts again", async () => {
	const { job, started, w } = await dueWorld();
	const fault = () => w.records.get(ITEM).followUps.sent.find((one) => one.jobId === job.id).fault;
	await started();
	assert.equal(fault(), undefined);
	await w.engine.stoppedByFault(job.data, job.id);
	assert.equal(fault(), true);
	await started();
	assert.equal(fault(), undefined, "it runs once more, and counts");
});

/** A world whose first follow-up is queued and taken: `job` it, `pick` its pickup's check. */
async function dueWorld(options) {
	const w = await redWorld(options);
	await w.look();
	const [job] = w.queued;
	w.queue.get(job.id).state = "active";
	return { w, job, pick: (facts = {}) => w.engine.checkPickup(job.data, { jobId: job.id, attemptsMade: 0, ...facts }), started: () => w.engine.noteStarted(job.data, { jobId: job.id }) };
}
const GONE_WRONG = [
	["merged", (w) => { w.forge.pr.state = "merged"; }, "follow-up-stale"],
	["closed", (w) => { w.forge.pr.state = "closed"; }, "follow-up-stale"],
	["the issue closed", (w) => { w.forge.issue.state = "closed"; }, "follow-up-stale"],
	["the author may not write any more", (w) => { w.forge.issue.authorWrites = false; }, "follow-up-stale"],
	["a question is open", (w) => w.asks.add("q"), "follow-up-stale"],
	["a person pushed", (w) => w.push(PERSON), "follow-up-head-taken"],
	["the checks are green", (w) => { w.forge.failing = []; }, "follow-up-stale"],
	["another account's pull request", (w) => { w.forge.pr.author = PERSON; }, "follow-up-stale"],
	["the trigger is off", (w) => { w.file[0].run.followUp = { mode: "off" }; }, "follow-up-off"],
	["the trigger only records", (w) => { w.file[0].run.followUp = { mode: "shadow" }; }, "follow-up-off"],
	["the project opted out", (w) => { w.optedOut = true; }, "follow-up-off"],
];

test("an attempt that passed its check and died before its container lets nothing through: the next one is asked all of it again", async () => {
	for (const [what, change, refused] of GONE_WRONG) {
		const d = await dueWorld();
		assert.deepEqual(await d.pick(), { ok: true });
		// The credential store is down here: the attempt ends, and nothing started.
		assert.equal(d.w.followUps().sent[0].passed, undefined, "passing the check is not starting");
		await change(d.w);
		assert.deepEqual(await d.pick({ attemptsMade: 1 }), { refused }, what);
	}
	// What a started attempt may have moved itself is not its own here: another failure, or a push outside any run.
	for (const [what, change, refused] of [["it fails another way", (w) => w.fail("lint"), "follow-up-stale"], ["the worker's own account pushed, outside any run", (w) => w.push(BOT), "follow-up-stale"], ["there are more checks than were read", (w) => { w.forge.checksOver = true; }, "follow-up-stale"]]) {
		const d = await dueWorld();
		await d.pick();
		change(d.w);
		assert.deepEqual(await d.pick({ attemptsMade: 1 }), { refused }, what);
	}
	const still = await dueWorld();
	await still.pick();
	assert.deepEqual(await still.pick({ attemptsMade: 1 }), { ok: true }, "nothing changed: it goes");
});

test("a run that goes on with a follow-up by a council's word is asked what it stands on again: the author, the head, the limit at its own cap; it uses no try and gives none back (#1241)", async () => {
	// The follow-up ran and asked for more; its run ended, and a council, not a person, let it go on under another job's id.
	const council = async () => {
		const d = await dueWorld();
		await d.pick();
		await d.started();
		d.w.queue.get(d.job.id).state = "completed";
		return { ...d, on: (facts = {}) => d.w.engine.checkPickup(d.job.data, { jobId: "fj-council-1", attemptsMade: 0, byCouncil: true, capMicros: 5_000_000, ...facts }) };
	};
	const still = await council();
	const sent = structuredClone(still.w.followUps().sent);
	assert.deepEqual([await still.on(), still.w.followUps().sent], [{ ok: true }, sent]);
	for (const [what, change, refused] of GONE_WRONG) {
		const d = await council();
		const before = structuredClone(d.w.followUps().sent);
		await change(d.w);
		assert.deepEqual(await d.on(), { refused }, what);
		assert.deepEqual(d.w.followUps().sent, before, `${what}: its follow-up's try stays used`);
	}
	// The raise's cap is what this run may cost, not the follow-up's own.
	const dear = await council();
	dear.w.file[0].run.followUp = { maxItemUsd: "5.00" };
	assert.deepEqual([await dear.on({ capMicros: 1_000 }), await dear.on()], [{ ok: true }, { refused: "follow-up-item-spend" }]);
	// The branch moved on the item's own record since the last run ended there: somebody is at it, whoever the forge says pushed.
	const moved = await council();
	moved.w.records.get(ITEM).pr.head = "f".repeat(40);
	assert.deepEqual(await moved.on(), { refused: "follow-up-head-taken" });
	const none = await council();
	none.w.records.get(ITEM).followUps.sent = [];
	assert.deepEqual(await none.on(), { refused: "follow-up-stale" });
});

test("an attempt whose container started is asked less, never nothing: its own push goes on, and a closed or taken pull request, a green one and a trigger that is off do not", async () => {
	for (const [what, change, refused] of GONE_WRONG) {
		const d = await dueWorld();
		await d.pick();
		await d.started();
		d.w.push(BOT);
		await change(d.w);
		assert.deepEqual(await d.pick({ attemptsMade: 1 }), { refused }, what);
	}
	for (const [what, change] of [["it pushed", (w) => w.push(BOT)], ["it pushed, and the checks run again", (w) => { w.push(BOT); w.forge.failing = []; w.forge.pending = 2; }], ["it pushed, and they fail another way", (w) => { w.push(BOT); w.fail("lint"); }], ["it pushed nothing", () => {}]]) {
		const d = await dueWorld();
		await d.pick();
		await d.started();
		await change(d.w);
		assert.deepEqual(await d.pick({ attemptsMade: 1 }), { ok: true }, what);
		// The same job with no attempt behind it (a person's Retry that counts from the start) is asked everything.
		if (what !== "it pushed nothing") assert.ok((await d.pick()).refused, `${what}, from the start`);
	}
	// Who pushed the tip is not known yet: never a yes, at any attempt.
	const blind = await dueWorld();
	await blind.pick();
	await blind.started();
	blind.w.push(BOT);
	blind.w.forge.pushes = {};
	for (const ms of [0, DAY]) { blind.w.wait(ms); await assert.rejects(blind.pick({ attemptsMade: 1 }), undefined, "its run is not recorded, so nothing says how long ago it pushed"); }
	// A conflict that the first attempt resolved has nothing left, and one it did not has.
	const conflict = followUpWorld();
	await conflict.endRun();
	conflict.openPr({ mergeable: "conflict" });
	conflict.wait(5 * MIN);
	await conflict.look();
	const [job] = conflict.queued;
	conflict.queue.get(job.id).state = "active";
	const pick = (attemptsMade) => conflict.engine.checkPickup(job.data, { jobId: job.id, attemptsMade });
	assert.deepEqual(await pick(0), { ok: true });
	await conflict.engine.noteStarted(job.data, { jobId: job.id });
	conflict.push(BOT);
	assert.deepEqual(await pick(1), { ok: true });
	conflict.forge.pr.mergeable = "clean";
	assert.deepEqual(await pick(1), { refused: "follow-up-stale" });
	// The limit counts what its own first attempt cost.
	const dear = await dueWorld({ run: { followUp: { maxItemUsd: "4.00" } } });
	await dear.pick();
	await dear.started();
	dear.w.records.get(ITEM).spentMicros = 2_100_000;
	assert.deepEqual(await dear.pick({ attemptsMade: 1 }), { refused: "follow-up-item-spend" });
});

test("a start that cannot be written down starts no container", async () => {
	const d = await dueWorld();
	await d.pick();
	d.w.storeFails = "ECONNRESET";
	await assert.rejects(d.started());
	d.w.storeFails = null;
	await assert.rejects(d.w.engine.noteStarted(d.job.data, { jobId: "fj-follow-up-0" }), undefined, "no claim of that id");
	await d.started();
	assert.equal(d.w.followUps().sent[0].passed, true);
	d.w.records.clear();
	await assert.rejects(d.started(), undefined, "a record that is gone holds no claim");
});

test("a pickup asks the trigger that queued the job, not the last one that ran on the item", async () => {
	for (const [what, change] of [
		["off", (w) => { w.file[0].run.followUp = { mode: "off" }; }],
		["in shadow", (w) => { w.file[0].run.followUp = { mode: "shadow" }; }],
		["removed", (w) => { w.file[0] = { on: { type: "label", any: ["gone"] }, run: { kind: "forgejo", flow: "other" } }; }],
	]) {
		const d = await dueWorld({ triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "forgejo", flow: "fix", resume: true, maxCostUsd: "2.00" } }, { on: { type: "label", any: ["pi:docs"] }, run: { kind: "forgejo", flow: "docs", resume: true, maxCostUsd: "2.00" } }] });
		d.w.wait(MIN);
		await d.w.endRun({ id: "docs-1", data: { kind: "forgejo", repo: "acme/web", flow: "docs", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 1, type: "label", label: "pi:docs" } } } });
		await d.w.look({ engine: { consider: async () => null } });
		assert.equal(d.w.followUps().made.flow, "docs");
		assert.deepEqual(await d.pick(), { ok: true }, "while its own trigger still sends them");
		change(d.w);
		assert.deepEqual(await d.pick(), { refused: "follow-up-off" }, what);
	}
});

test("a pickup waits while another job of the item waits or runs: it is held, never refused, and goes when that one ended", async () => {
	for (const other of [ITEM, "forgejo:acme/web#40"]) {
		const d = await dueWorld();
		d.w.others.push(other);
		const calls = d.w.forge.calls;
		assert.deepEqual([await d.pick(), d.w.forge.calls], [{ held: "busy" }, calls], "before the forge is asked anything");
		await d.started();
		assert.deepEqual(await d.pick({ attemptsMade: 1 }), { held: "busy" }, "a later attempt too");
		d.w.others.pop();
		d.w.records.get(ITEM).followUps.sent[0].passed = undefined;
		assert.deepEqual(await d.pick(), { ok: true }, "its own job, active now, is not another one");
	}
	const d = await dueWorld();
	d.w.others = new Error("valkey");
	await assert.rejects(d.pick(), undefined, "not known is not free");
	// The other one ends while this pickup asks: what it cost and what a person said meanwhile are judged, not what was read before.
	for (const [change, refused] of [[(record) => { record.spentMicros = 2_500_000; }, "follow-up-item-spend"], [(record) => { record.followUps.off = { at: 1 }; }, "follow-up-off"]]) {
		for (const attemptsMade of [0, 1]) {
			const late = await dueWorld({ run: { maxCostUsd: "2.00", followUp: { maxItemUsd: "4.00" } } });
			if (attemptsMade === 1) await late.started();
			const engine = late.w.makeEngine({ busy: async () => { change(late.w.records.get(ITEM)); return false; } });
			assert.deepEqual(await engine.checkPickup(late.job.data, { jobId: late.job.id, attemptsMade }), { refused });
		}
	}
});

test("two follow-ups of one item never wait for each other: a person's Retry of the one before the last ends, and the last runs", async () => {
	const d = await dueWorld();
	const { w } = d;
	assert.deepEqual(await d.pick(), { ok: true });
	await d.started();
	// It pushed half a fix, died, and sits in the failed list; what it left red another way went out as the next one.
	await w.endRun({ data: d.job.data, id: d.job.id, outcome: "failed" });
	w.queue.get(d.job.id).state = "failed";
	w.fail("lint");
	w.wait(30 * MIN);
	await w.look();
	assert.equal(w.queued.length, 2);
	const next = w.queued[1];
	// A person retries the first while the second waits. Each pickup finds the other one in line.
	const jobs = [[d.job, 1], [next, 0]];
	const ends = {};
	for (const [job] of jobs) w.queue.get(job.id).state = "waiting";
	for (let minute = 0; minute < 31 * 24 * 60 && jobs.some(([job]) => ends[job.id] === undefined); minute += 1) {
		for (const [job, attemptsMade] of jobs) {
			if (ends[job.id] !== undefined) continue;
			w.queue.get(job.id).state = "active";
			const got = await w.engine.checkPickup(job.data, { jobId: job.id, attemptsMade });
			w.queue.get(job.id).state = got.held === undefined ? "completed" : "delayed";
			if (got.held === undefined) ends[job.id] = [minute, got];
		}
		w.wait(MIN);
	}
	assert.deepEqual([ends[d.job.id], ends[next.id]], [[0, { refused: "follow-up-stale" }], [0, { ok: true }]]);
	assert.equal(w.followUps().sent[0].passed, true);
	assert.equal(followUpTries(w.record()), 2, "the first one did run, so its try stays used");
});

test("maxItemUsd is judged with the larger of the trigger's cap now and the job's own", async () => {
	const d = await dueWorld({ run: { maxCostUsd: "2.00", followUp: { maxItemUsd: "4.00" } } });
	assert.equal(d.job.data.maxCostUsd, "2.00");
	d.w.records.get(ITEM).spentMicros = 3_000_000;
	d.w.file[0].run = { ...d.w.file[0].run, maxCostUsd: "0.50" };
	assert.deepEqual(await d.pick(), { refused: "follow-up-item-spend" }, "3.00 and this job's 2.00 pass 4.00, whatever the trigger says since");
	d.w.records.get(ITEM).spentMicros = 2_000_000;
	assert.deepEqual(await d.pick(), { ok: true });
	d.w.file[0].run.maxCostUsd = "2.50";
	assert.deepEqual(await d.pick(), { refused: "follow-up-item-spend" }, "and the trigger's where that is the larger");
	// A job queued with no cap at all has no bound to judge.
	const open = await dueWorld({ run: { maxCostUsd: undefined } });
	open.w.file[0].run = { ...open.w.file[0].run, maxCostUsd: "0.10", followUp: { maxItemUsd: "50.00" } };
	assert.deepEqual(await open.pick(), { refused: "follow-up-item-spend" });
});

test("Stop following between the claim's read and its write queues nothing and uses up nothing", async () => {
	const w = await redWorld();
	await w.look({ engine: { consider: async () => null } });
	const looked = structuredClone(w.record());
	w.between = () => w.asksOf.stop({ item: ITEM });
	await w.engine.consider({ item: ITEM, record: looked });
	assert.deepEqual([w.queued.length, w.followUps().sent, w.followUps().off], [0, [], { at: w.at }]);
	assert.equal((await w.asksOf.resume({ item: ITEM })).ok, true);
	await w.look();
	assert.equal(w.queued.length, 1);
	assert.equal(w.queued[0].id, w.followUps().sent[0].jobId);
});

test("two looks that meet one conflict at once say it once", async () => {
	const w = followUpWorld();
	await w.endRun();
	w.openPr({ mergeable: "conflict" });
	w.asks.add("q");
	await w.look({ engine: { consider: async () => null } });
	const looked = structuredClone(w.record());
	// The second look says it between the first one's read of the record and its write.
	const said = w.makeEngine();
	const first = w.makeEngine({ asked: async () => { w.between = () => said.consider({ item: ITEM, record: structuredClone(looked) }); return true; } });
	await first.consider({ item: ITEM, record: structuredClone(looked) });
	if (w.between !== null) await w.between();
	assert.equal(w.comments.length, 1);
	// And between the claim of the comment itself.
	const again = followUpWorld();
	await again.endRun();
	again.openPr({ mergeable: "conflict" });
	again.asks.add("q");
	await again.look({ engine: { consider: async () => null } });
	const seen = structuredClone(again.record());
	const other = again.makeEngine();
	const update = again.store.update;
	let writes = 0;
	const racing = again.makeEngine({ store: { ...again.store, update: async (...args) => { writes += 1; if (writes === 2) again.between = () => other.consider({ item: ITEM, record: structuredClone(seen) }); return update(...args); } } });
	await racing.consider({ item: ITEM, record: structuredClone(seen) });
	assert.equal(again.comments.length, 1, "claimed once, posted once");
});

test("a follow-up refused at pickup without a run uses no try and burns no failure, and twenty for an item is the end of it", async () => {
	const w = await redWorld();
	await w.look();
	// A question is asked while it waits in line, and answered later.
	w.asks.add("q");
	assert.deepEqual(await w.pickup(w.queued[0]), { refused: "follow-up-stale" });
	w.asks.clear();
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual(w.queued.map((j) => j.data.followUp.try), [1, 1], "the same failure, and still the first try");
	assert.equal(new Set(w.queued.map((j) => j.id)).size, 2, "under an id of its own");
	assert.deepEqual(await w.pickup(w.queued[1]), { ok: true });
	await w.engine.noteStarted(w.queued[1].data, { jobId: w.queued[1].id });
	await w.runFollowUp(w.queued[1], { after: () => w.fail("lint") });
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual(w.queued.at(-1).data.followUp.try, 2, "the one that ran used its try");
	// One whose container ran and whose second attempt was refused did run.
	assert.deepEqual(await w.pickup(w.queued[2]), { ok: true });
	await w.engine.noteStarted(w.queued[2].data, { jobId: w.queued[2].id });
	w.push(BOT);
	w.forge.failing = [];
	assert.deepEqual(await w.pickup(w.queued[2], { attemptsMade: 1 }), { refused: "follow-up-stale" });
	assert.equal(w.followUps().pushed.head, w.forge.tips["pi/issue-12"], "what its first attempt pushed is noted as the job's");
	w.fail("lint");
	w.wait(5 * MIN);
	await w.look();
	assert.equal(w.state(), "stopped follow-up-repeat");

	// The bound: checks that go green by each pickup and red again after it, for as long as anyone looks.
	const loop = await redWorld();
	let reserved = 0;
	for (let i = 0; i < 60; i++) {
		loop.fail("test");
		loop.wait(5 * MIN);
		await loop.look();
		const last = loop.queued.at(-1);
		if (loop.queue.get(last.id).state !== "waiting") continue;
		loop.forge.failing = [];
		if ((await loop.pickup(last)).ok === true) reserved += 1;
	}
	assert.deepEqual([loop.queued.length, reserved], [FOLLOW_UPS_KEPT, 0], "twenty free refusals at the very most, in all");
	assert.equal(loop.state(), "stopped follow-up-cap");
	// Another pull request from the same branch starts no new twenty.
	loop.openPr({ number: 41 });
	loop.wait(5 * MIN);
	await loop.look();
	assert.equal(loop.queued.length, FOLLOW_UPS_KEPT);
});

test("a follow-up dropped because its issue closed comes back with the issue, and one refused by any other limit stays used", async () => {
	const closed = await redWorld();
	await closed.look();
	const [job] = closed.queued;
	await closed.endRun({ data: job.data, id: job.id, pushes: null, micros: 0, outcome: "policy", reason: "item-closed", started: false });
	closed.wait(5 * MIN);
	await closed.look();
	assert.deepEqual(closed.queued.map((j) => j.data.followUp.try), [1, 1]);
	const spent = await redWorld();
	await spent.look();
	await spent.endRun({ data: spent.queued[0].data, id: spent.queued[0].id, pushes: null, micros: 0, outcome: "policy", reason: "budget-exhausted", started: false });
	spent.wait(30 * MIN);
	await spent.look();
	assert.deepEqual([spent.queued.length, spent.state()], [1, "stopped follow-up-repeat"], "a full day budget would otherwise be asked every five minutes, with a comment each time");
});

test("a recovery of a follow-up that pushed before its worker died is still the job's: nobody is said to have taken the branch", async () => {
	const { w, job, pick, started } = await dueWorld({ run: { recover: true } });
	assert.deepEqual(await pick(), { ok: true });
	await started();
	// It pushed and its container died. The real enqueuer puts its recovery on its host's own queue, under an id of its own,
	// and the queue ends the base job without another attempt.
	w.push(BOT);
	const hosted = new Map();
	const hostQueue = { getJob: async () => null, add: async (_name, data, { jobId }) => void hosted.set(jobId, { data, state: "waiting" }) };
	const recover = makeRecoveryEnqueuer({ redis: { set: async () => "OK", zadd: async () => 1, del: async () => 1 }, queues: { shared: () => assert.fail("its host's queue"), host: () => hostQueue }, now: () => w.at });
	const queued = await recover({ job: { id: job.id, name: "forgejo", data: job.data, timestamp: w.at }, cause: "infra", pointer: { host: "w1", hostQueue: "pi-jobs-w1" } });
	assert.equal(queued.enqueued, true);
	Object.assign(w.queue.get(job.id), { state: "failed", finishedOn: w.at });
	const recovery = { id: queued.jobId, ...hosted.get(queued.jobId) };
	assert.deepEqual([isFollowUpStart(recovery.data), recovery.id === job.id], [false, false], "it is let in as what it continues");
	const jobsOf = (map) => ({ getJobs: async ([state]) => [...map].filter(([, j]) => j.state === state).map(([id, j]) => ({ id, data: j.data })) });
	const engine = w.makeEngine({ busy: makeItemBusy({ queues: async () => [jobsOf(w.queue), jobsOf(hosted)] }) });
	for (const state of ["waiting", "active"]) {
		hosted.get(recovery.id).state = state;
		w.wait(30 * MIN);
		await w.look({ engine });
		assert.deepEqual([w.state(), w.followUps().stopped], ["held busy", null], state);
	}
	// Ended, and its record not written yet: the forge still names the worker's own account.
	hosted.get(recovery.id).state = "completed";
	w.forge.failing = [];
	w.fail("lint");
	await w.look({ engine });
	assert.equal(w.followUps().stopped, null);
	await w.endRun({ data: recovery.data, id: runIdOf(recovery), pushes: null, engine });
	w.wait(5 * MIN);
	await w.look({ engine });
	assert.deepEqual([w.queued.length, w.queued.at(-1).data.followUp.try], [2, 2], "its push is the job's, and what it left red goes back");
	// A person's push while nothing of the item runs is still a person's.
	await w.runFollowUp(w.queued[1], { after: () => w.fail("types") });
	w.push(PERSON);
	w.wait(5 * MIN);
	await w.look({ engine });
	assert.equal(w.state(), "stopped follow-up-head-taken");
});

test("the worker's own push that no run has written down yet is waited for, a quarter of an hour", async () => {
	const w = await redWorld();
	await w.look({ engine: { consider: async () => null } });
	w.push(BOT);
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual([w.state(), w.followUps().stopped], ["held unread", null]);
	w.wait(FOLLOW_UP_PUSH_LAG_MS);
	await w.look();
	assert.equal(w.state(), "stopped follow-up-head-taken", "no run of the item ever left it there");
	// A pickup between such a run and the next look: the branch is where the run left it, and nobody took it.
	const d = await dueWorld();
	d.w.wait(MIN);
	await d.w.endRun({ id: "c1", data: { kind: "forgejo", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } } });
	assert.deepEqual(await d.pick(), { refused: "follow-up-stale" });
	d.w.push(PERSON);
	assert.deepEqual(await d.pick(), { refused: "follow-up-head-taken" });
});

test("a run that noted its push while a look was judging the one before it is not said to be someone else's", async () => {
	const w = await redWorld();
	const before = w.followUps().pushed;
	w.wait(20 * MIN);
	w.push(BOT);
	await w.look({ engine: { consider: async () => null } });
	const looked = structuredClone(w.record());
	const engine = w.makeEngine({ busy: async () => { w.between = () => { w.records.get(ITEM).followUps.pushed = { head: w.forge.tips["pi/issue-12"], runId: "r2", at: w.at }; }; return false; } });
	looked.pr.movedAt = w.at - DAY;
	await engine.consider({ item: ITEM, record: looked });
	assert.notEqual(w.followUps().pushed.head, before.head);
	assert.equal(w.followUps().stopped, null);
});

test("a label rule that no longer holds for the issue stops a follow-up, before the claim and at pickup", async () => {
	const triggers = () => [{ on: { type: "label", any: ["pi:fix"], all: ["ready"], none: ["hold"] }, run: { kind: "forgejo", flow: "fix", resume: true } }];
	const cases = [["an on.none label came", ["pi:fix", "ready", "hold"]], ["an on.all label went", ["pi:fix"]]];
	for (const [what, labels] of cases) {
		const w = followUpWorld({ triggers: triggers() });
		w.forge.issue.labels = ["pi:fix", "ready"];
		await w.endRun();
		w.openPr();
		w.fail("test");
		w.wait(5 * MIN);
		w.forge.issue.labels = labels;
		await w.look();
		assert.deepEqual([w.queued.length, w.state()], [0, "unable labels-changed"], what);
		w.forge.issue.labels = ["ready"];
		await w.look();
		assert.equal(w.queued.length, 1, "the label that started it may be gone: a run often takes it off");
		w.forge.issue.labels = labels;
		assert.deepEqual(await w.pickup(w.queued[0]), { refused: "follow-up-stale" }, what);
	}
	// The same for a label written into the rule later.
	const d = await dueWorld();
	d.w.file[0].on.none = ["pi:fix"];
	assert.deepEqual(await d.pick(), { refused: "follow-up-stale" });
	d.w.forge.issue.labels = null;
	await assert.rejects(d.pick(), undefined, "labels not read are not labels that hold");
});

test("a check that runs again beside the failed one holds the start, and drops the job at pickup for the next look", async () => {
	const w = await redWorld();
	await w.look({ engine: { consider: async () => null } });
	const looked = structuredClone(w.record());
	w.forge.pending = 1;
	await w.engine.consider({ item: ITEM, record: looked });
	assert.deepEqual([w.queued.length, w.state()], [0, "held checks-pending"]);
	w.forge.pending = 0;
	await w.look();
	w.forge.pending = 1;
	assert.deepEqual(await w.pickup(w.queued[0]), { refused: "follow-up-stale" });
	// One that never ends is waited for no longer than the look waits.
	w.wait(FOLLOW_UP_CHECKS_WAIT_MS);
	await w.look();
	assert.equal(w.queued.length, 2);
	assert.deepEqual(await w.pickup(w.queued[1]), { ok: true });
});

test("a pull request with more checks than one read holds says so on its card, and nothing is sent for it", async () => {
	const w = await redWorld();
	w.forge.checksOver = true;
	await w.look();
	assert.deepEqual([w.queued.length, w.state()], [0, "unable too-many-checks"]);
	// A conflict needs no check, so it goes all the same.
	w.forge.pr.mergeable = "conflict";
	w.wait(30 * MIN);
	await w.look();
	assert.deepEqual([w.queued.length, w.queued[0]?.data.followUp.cause], [1, "conflict"]);
	// And so it is where the trigger sends none for checks: there is nothing to say of them.
	const conflicts = await redWorld({ run: { followUp: { on: ["conflict"] } } });
	conflicts.forge.checksOver = true;
	await conflicts.look();
	assert.equal(conflicts.state(), null);
});

test("what a follow-up sent in mode on counts in shadow too", async () => {
	const w = await redWorld();
	await w.look();
	await w.runFollowUp(w.queued[0], { after: () => w.fail("lint") });
	w.file[0].run.followUp = { mode: "shadow" };
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual([w.state(), w.followUps().state.try], ["would", 2], "the second try, not a first one");
	w.fail("test");
	await w.look();
	assert.equal(w.state(), "would-stop follow-up-repeat", "and a failure sent for already");
});

test("GitHub, the first seconds after a push: the old head and its red checks are never judged as the new one's", async () => {
	// The real reads, over the routes as the lab found them: the branch is at the new commit at once, the pull request still
	// shows the old one for two seconds, and the activity names the push after a second and a half.
	const w = followUpWorld({ kind: "github" });
	const [OLD, NEW] = [sha(), sha()];
	const g = { pr: OLD, mergeable: true, tip: OLD, pushed: OLD, runs: { [OLD]: "failure", [NEW]: null }, asked: [] };
	const CHECK = (conclusion) => ({ name: "unit tests", status: conclusion === "running" ? "in_progress" : "completed", conclusion: conclusion === "running" ? null : conclusion, details_url: "https://github.com/acme/web/actions/runs/1/job/2", output: { title: null, summary: null, text: null } });
	const pull = () => ({ number: 40, state: "open", draft: false, merged: false, mergeable: g.mergeable, mergeable_state: "unstable", user: { id: BOT }, head: { ref: "pi/issue-12", sha: g.pr, repo: { full_name: "acme/web" } }, base: { ref: "main" } });
	const request = async (route, params) => {
		const path = route.replace(/^GET \/repos\/\{owner\}\/\{repo\}/, "");
		const answers = {
			"": () => ({ default_branch: "main" }),
			"/pulls": () => [pull()],
			"/pulls/{pull_number}": pull,
			"/pulls/{pull_number}/reviews": () => [],
			"/issues/{issue_number}": () => ({ number: 12, state: "open", user: { login: "author" } }),
			"/branches/{branch}": () => ({ name: params.branch, commit: { sha: params.branch === "main" ? w.forge.tips.main : g.tip } }),
			"/activity": () => [{ ref: params.ref, before: OLD, after: g.pushed, activity_type: "push", actor: { id: BOT } }],
			"/commits/{ref}/check-runs": () => { g.asked.push(params.ref); const c = g.runs[params.ref]; return { total_count: c === null ? 0 : 1, check_runs: c === null ? [] : [CHECK(c)] }; },
			"/commits/{ref}/status": () => ({ state: "pending", statuses: [] }),
			"/collaborators/{username}/permission": () => ({ permission: "write" }),
		};
		assert.ok(answers[path], route);
		return { status: 200, headers: {}, data: structuredClone(answers[path]()) };
	};
	w.forgeOfLook.read = githubReads;
	w.forgeOfLook.reads = async () => ({ request });
	const engine = w.makeEngine({ authorCanWrite: (_kind, args) => githubReads.issueAuthorCanWrite(args) });
	await w.endRun({ pushes: null, engine });
	w.wait(5 * MIN);
	await w.look({ engine });
	assert.deepEqual([w.queued.length, w.state()], [1, "held in-flight"], "GitHub acts");
	assert.deepEqual(w.queued[0].data.followUp.checks, [{ name: "unit tests", conclusion: "failure", url: "https://github.com/acme/web/actions/runs/1/job/2" }], "an Actions job has no note, so there is none");
	// The follow-up pushes its fix and ends; the look that its end asks for comes within the second.
	g.tip = NEW;
	await w.runFollowUp(w.queued[0], { pushes: null });
	assert.equal(w.record().followUps.pushed.head, NEW);
	await w.look({ engine });
	assert.deepEqual([w.queued.length, w.state(), w.followUps().stopped], [1, "held unread", null], "the old head's failure is neither a repeat nor someone else's push");
	g.mergeable = null;
	await w.look({ engine });
	assert.deepEqual([w.queued.length, w.state(), w.followUps().stopped], [1, "held unread", null]);
	// The pull request caught up, its checks not made yet, then running, then green.
	g.pr = NEW;
	g.asked.length = 0;
	for (const runs of [null, "running", "success"]) {
		g.runs[NEW] = runs;
		await w.look({ engine });
		assert.deepEqual([w.queued.length, w.state()], [1, null], String(runs));
	}
	assert.deepEqual([...new Set(g.asked)], [NEW]);
	// Red after all, while the activity still names the push before: who pushed it is not known, so nothing starts yet.
	g.runs[NEW] = "timed_out";
	await w.look({ engine });
	assert.deepEqual([w.queued.length, w.state()], [1, "held unread"]);
	g.pushed = NEW;
	await w.look({ engine });
	assert.deepEqual([w.queued.length, w.queued.at(-1).data.followUp.head], [2, NEW]);
});

test("whether a person is asked: either store, on the issue or its pull request, a record this build cannot read, and never a guess", async () => {
	const none = { openOnItem: async () => ({ ok: true, records: [], unreadable: 0 }), find: async () => ({ ok: true, request: null }) };
	const asked = (questions, approvals = {}) => makeItemAsked({ questions: { ...none, ...questions }, approvals: { ...none, ...approvals } })({ kind: "forgejo", repo: "Acme/Web", number: 12, pullRequest: 40 });
	assert.equal(await asked({}, {}), false);
	assert.equal(await asked({ openOnItem: async (s) => ({ ok: true, records: s.target.type === "pull_request" && s.target.number === 40 ? [{}] : [], unreadable: 0 }) }, {}), "asked");
	assert.equal(await asked({ openOnItem: async () => ({ ok: true, records: [], unreadable: 1 }) }, {}), "asked");
	assert.equal(await asked({}, { find: async (s) => ({ ok: true, request: { state: s.target.number === 12 ? "pending" : "finished" } }) }), "asked");
	// Issue #1470: where all that is open is a To do, a person's report is what is waited for, whether they hold it until a day or not.
	const todo = { options: "todo", state: "open" };
	const held = { ...todo, hold: { kind: "ordered", until: 2, at: 1 } };
	const onIssue = (...records) => ({ openOnItem: async (s) => ({ ok: true, records: s.target.type === "issue" ? records : [], unreadable: 0 }) });
	for (const one of [todo, held]) {
		assert.equal(await asked(onIssue(one)), "on-hold");
		assert.equal(await asked(onIssue(one, { options: "free-text", state: "open" })), "asked");
		assert.equal(await asked(onIssue(one), { find: async (s) => ({ ok: true, request: { state: s.target.number === 40 ? "pending" : "finished" } }) }), "asked");
	}
	assert.equal(await asked({}, { find: async () => ({ ok: true, request: { state: "finished" } }) }), false);
	// Issue #1571: an approved change is being put on the branch, or its checks run: pi goes on from there, and no follow-up starts beside it.
	assert.equal(await asked({}, { find: async () => ({ ok: true, request: { state: "decided", change: "{}" } }) }), "asked");
	assert.equal(await asked({}, { find: async () => ({ ok: true, request: { state: "decided" } }) }), false);
	await assert.rejects(asked({ openOnItem: async () => ({ error: "ECONNRESET" }) }, {}));
	await assert.rejects(asked({}, { find: async () => ({ refused: "state-invalid" }) }));
});

test("whether the item is busy: any queue and any state, the pull request's jobs too, an approval's deadline not, and a queue read short is no answer", async () => {
	const job = (over = {}) => ({ data: { kind: "forgejo", repo: "Acme/Web", target: { type: "issue", number: 12 }, ...over } });
	const busy = (byState) => makeItemBusy({ queues: async () => [{ getJobs: async () => [] }, { getJobs: async ([state]) => byState[state] ?? [] }] })(new Set(["forgejo:acme/web#12", "forgejo:acme/web#40"]));
	assert.equal(await busy({}), false);
	for (const state of ["active", "waiting", "prioritized", "paused", "delayed", "waiting-children"]) assert.equal(await busy({ [state]: [job()] }), true, state);
	assert.equal(await busy({ waiting: [job({ target: { type: "pull_request", number: 40 } })] }), true);
	assert.equal(await busy({ waiting: [job({ target: { type: "issue", number: 13 } }), job({ kind: "github" }), { data: { kind: "local" } }, undefined] }), false);
	assert.equal(await busy({ delayed: [job({ trigger: { deliveryId: "expiry-abc" } })] }), false);
	// The job that asks is not another one, and its own recovery, under its own id, is.
	const asking = (jobs) => makeItemBusy({ queues: async () => [{ getJobs: async ([state]) => (state === "active" ? jobs : []) }] })(new Set(["forgejo:acme/web#12"]), { except: "fj-1" });
	assert.equal(await asking([{ ...job(), id: "fj-1" }]), false);
	assert.equal(await asking([{ ...job(), id: "fj-1" }, { ...job(), id: "fj-1.r1" }]), true);
	await assert.rejects(busy({ delayed: Array.from({ length: 1000 }, () => job({ target: { type: "issue", number: 13 } })) }));
	await assert.rejects(makeItemBusy({ queues: async () => { throw new Error("unlisted"); } })(new Set()));
});

test("what a run pushed is noted between its record and the look it asks for, and a fault there costs neither", async () => {
	const order = [];
	const store = { noteRun: async () => "ok", itemOfRun: async () => "github:acme/web#7", read: async () => ({ record: { project: null } }), schedule: async () => (order.push("schedule"), "ok"), update: async () => "ok" };
	const lines = [];
	const ended = { job: { data: { kind: "github", repo: "acme/web", flow: "fix", target: { type: "issue", number: 7 } } }, record: { jobId: "r", outcome: "completed", endedAt: 1, budgetReserved: true }, final: true, runId: "r" };
	await makeWorkRecorder({ store, onRun: async (fact) => { order.push(["run", fact.item, fact.final, fact.started]); throw new Error("secret"); }, log: (event, fields) => lines.push([event, fields]) })(ended);
	assert.deepEqual(order, [["run", "github:acme/web#7", true, true], "schedule"]);
	assert.deepEqual(lines, [["follow_up_push_unread", { runId: "r", reason: "error" }]]);
	order.length = 0;
	await makeWorkRecorder({ store, onRun: (fact) => void order.push(fact.started) })({ ...ended, record: { ...ended.record, outcome: "policy", budgetReserved: false } });
	assert.equal(order[0], false, "a run refused before it started pushed nothing");
});

test("the next look comes in five minutes while a follow-up waits or a person asked for one, and not for a stop", () => {
	const at = Date.UTC(2026, 11, 13);
	const record = (followUps) => ({ item: ITEM, runs: [{ endedAt: at - 1 }], pr: { state: "open", closedAt: null }, checks: { state: "failed", pending: 0 }, mergeable: "clean", followUps });
	assert.equal(nextLookOf(record({ state: { word: "held", why: "asked" } }), at), at + WORK_LOOK_BUSY_MS);
	assert.equal(nextLookOf(record({ state: { word: "stopped", why: "follow-up-cap" }, again: { at } }), at), at + WORK_LOOK_BUSY_MS);
	assert.equal(nextLookOf(record({ state: { word: "stopped", why: "follow-up-cap" } }), at), at + WORK_LOOK_IDLE_MS);
	// Forgejo never says whether a draft merges, so a draft there is not looked at every five minutes for it.
	const draft = (item) => nextLookOf({ ...record(null), item, checks: { state: "passed" }, mergeable: "unknown", pr: { state: "open", draft: true, closedAt: null } }, at);
	assert.deepEqual([draft(ITEM), draft("github:acme/web#12")], [at + WORK_LOOK_IDLE_MS, at + WORK_LOOK_BUSY_MS]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("follow-up tests REQUIRE VALKEY_TEST_URL");
test("with a real Valkey: eight workers that judge one look at once make one claim and one job, and a person's ask meets a write whole", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	redis.on("error", () => {});
	const prefix = `test-follow-${randomBytes(6).toString("hex")}:`;
	try {
		const w = await redWorld();
		await w.look({ engine: { consider: async () => null } });
		const store = makeWorkStore({ redis, now: () => w.at, prefix });
		await redis.set(workRecordKey(ITEM, prefix), JSON.stringify({ ...emptyWorkRecord(ITEM, w.at), ...w.record(), gen: 3 }), "PX", 60_000);
		const { record } = await store.read(ITEM);
		await Promise.all(Array.from({ length: 8 }, () => w.makeEngine({ store }).consider({ item: ITEM, record: structuredClone(record) })));
		assert.equal(w.queued.length, 1);
		const after = (await store.read(ITEM)).record;
		assert.deepEqual([after.followUps.sent.length, after.followUps.sent[0].queued, after.followUps.sent[0].sig], [1, true, checksSignature([{ name: "test", conclusion: "failure" }])]);
		await Promise.all([makeFollowUpAsks({ store, now: () => w.at }).stop({ item: ITEM }), store.update(ITEM, (current) => ({ ...current, review: "approved" }))]);
		const both = (await store.read(ITEM)).record;
		assert.deepEqual([both.followUps.off, both.review, both.followUps.sent.length], [{ at: w.at }, "approved", 1]);
	} finally {
		const keys = await redis.keys(`${prefix}*`);
		if (keys.length) await redis.del(...keys);
		await redis.quit();
	}
});

test("the fullest record an item can have stays within the bytes one may hold, so no write of it is ever refused for its follow-ups", () => {
	const hex = (n) => "f".repeat(n);
	const at = Date.UTC(2026, 11, 13);
	const entry = { sig: hex(64), cause: "conflict", pr: 999_999, head: hex(40), try: 99, jobId: `fj-follow-up-${hex(32)}`, at, queued: true, passed: true, again: true, unrun: true };
	const { jobId: _job, queued: _q, passed: _p, again: _a, unrun: _u, ...shadow } = entry;
	const full = {
		...emptyWorkRecord("forgejo:acme/web#12", at), type: "issue", project: "p".repeat(32),
		runs: Array.from({ length: 50 }, (_, i) => ({ runId: `gh-9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c${i}`, flow: "frontend-fix", triggerIndex: 3, outcome: "completed", reason: "job-image-missing", cause: "follow-up", reviewOf: 999_999, endedAt: at, settledMicros: 12_345_678, attempts: ["1", "2"], final: true })),
		checks: { state: "failed", unit: "check", passed: 9, failed: 20, pending: 9, names: Array(20).fill("n".repeat(100)), failing: Array(20).fill({ name: "n".repeat(100), conclusion: "startup_failure" }), fixable: true, signature: hex(64) },
		followUps: { made: { runId: hex(40), repo: "acme/web", flow: "frontend-fix", matched: { index: 1, type: "label", label: "l".repeat(50) } }, pushed: { head: hex(40), runId: hex(40), at }, sent: Array(FOLLOW_UPS_KEPT).fill(entry), shadow: Array(FOLLOW_UPS_KEPT).fill(shadow), commented: Array(FOLLOW_UPS_KEPT).fill({ sig: hex(64), pr: 999_999, head: hex(40), at, clean: true }), stopped: { why: "follow-up-item-spend", pr: 1, at }, again: { pr: 1, head: hex(40), at }, off: { at }, state: { ...entry, word: "would-stop", why: "follow-up-item-spend" } },
	};
	assert.ok(Buffer.byteLength(JSON.stringify(full)) < WORK_RECORD_MAX_BYTES, `${Buffer.byteLength(JSON.stringify(full))} bytes`);
});
