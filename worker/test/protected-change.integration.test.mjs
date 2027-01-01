/**
 * Issue #1571: a change to a protected file from a run's patch to a commit and back, on a real Valkey and a real git server that takes a
 * push, with a forge that answers off that git. The commit code alone is protected-apply.test.mjs's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Redis } from "ioredis";
import { judgeFiles } from "../src/merge-gate.mjs";
import { readChangeSet } from "../src/merge-gate-reads.mjs";
import { APPLY_TRY_MS, CHECKS_START_MS, CHECKS_WAIT_MS } from "../src/protected-change.mjs";
import { PROTECTED_TRIES_MAX, protectedBranchKey, seenByAPerson } from "../src/protected-change-store.mjs";
import { bytesGit } from "../src/protected-patch.mjs";
import { WORKFLOW } from "./helpers/protected-site.mjs";
import { protectedWorld } from "./helpers/protected-world.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("protected-change tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; a proposed change needs a real Valkey";
let redis;
test.before(() => { if (!skip) redis = new Redis(url, { maxRetriesPerRequest: 1 }); });
test.after(() => redis?.disconnect());

const YML = ".github/workflows/test.yml";
const NEXT = WORKFLOW.replace("npm test", "npm run all");
const withWorld = (use, options) => async () => { const w = await protectedWorld(redis, options); try { await use(w); } finally { await w.close(); } };
const patch = (w, files = { [YML]: NEXT }) => w.site.patchOf(files);
/** pi's own later push, on top of the branch as it stands. */
const pushOn = (w, files) => { w.site.git(w.site.work, ["fetch", "-q", w.site.bare, w.site.branch]); w.site.git(w.site.work, ["reset", "-q", "--hard", "FETCH_HEAD"]); return w.site.commit(files); };

test("a person approves and the commit stands on the branch: one commit, their name, the checks, and pi goes on once", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	const asked = await w.change(requestId);
	assert.deepEqual([(await w.request(requestId)).state, asked.step, asked.pr, asked.head, asked.files[0].path, asked.added, asked.removed], ["pending", "ask", 9, w.site.head, YML, 1, 1]);
	assert.deepEqual(w.minted, [], "no token of the merge identity before a person approved");
	const done = await w.approve(requestId);
	assert.deepEqual([done.step, w.site.tip(), w.site.show(YML)], ["applied", done.commit, NEXT]);
	assert.match(w.site.body(), /Approved by ops/);
	assert.deepEqual(w.minted, [{ workflows: true }]);
	assert.deepEqual(w.audit, [{ kind: "change-applied", by: "ops", repo: w.repo, pr: 9, path: YML, commit: done.commit }]);
	const request = await w.request(requestId);
	assert.deepEqual([request.state, request.decision.decision, request.decision.actor.kind], ["decided", "approved", "operator"]);
	assert.equal(w.jobs.size, 0, "it waits for the checks");
	w.checks = { state: "pending", names: ["test"] };
	await w.runtime.sweep();
	w.checks = { state: "passed", names: ["test"] };
	await w.runtime.sweep();
	assert.equal(w.jobs.size, 0, "a pass counts when a second look sees the same checks");
	await w.runtime.sweep();
	assert.equal(w.checkedSha, done.commit);
	assert.equal(w.jobs.size, 1);
	await w.runtime.sweep();
	const [job] = [...w.jobs.values()];
	assert.deepEqual([w.jobs.size, job.byChange, job.byCouncil, job.dataVersion, job.trigger.comment.body], [1, "approved", undefined, 28, "/approve"]);
	const before = await w.runtime.before(job);
	assert.deepEqual([before.ok, before.decision.decision, before.decision.action], [true, "approved", "protected-change"]);
	assert.match(before.decision.text, new RegExp(`stands on pi/issue-7 as commit ${done.commit.slice(0, 12)}.*The checks on it passed`));
	assert.equal((await w.approve(requestId)).refused, "answered", "a second press does nothing");
	assert.equal(w.site.log().length, 2);
	assert.equal(await w.changes.ownCommit({ ...w.at, head: done.commit }), true);
	assert.equal(await w.changes.ownCommit({ ...w.at, head: w.site.head }), false);
}));

test("a patch that does not hold never reaches a person: it goes back to pi with the reason, and after three in a row the run ends in words", { skip }, withWorld(async (w) => {
	const other = `${patch(w)}--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-web\n+w\n`;
	const { requestId } = await w.park(other);
	const request = await w.request(requestId);
	assert.deepEqual([request.state, request.decision.decision, request.decision.actor], ["decided", "declined", { kind: "system", id: "protected-change" }]);
	assert.match(request.decision.text, /README\.md.*not a protected file/);
	await w.runtime.sweep();
	const [job] = [...w.jobs.values()];
	assert.deepEqual([job.byChange, job.trigger.comment.body], ["sent-back", "/decline"]);
	const before = await w.runtime.before(job);
	assert.deepEqual([before.ok, before.decision.decision], [true, "declined"]);
	await w.runtime.finish({ requestId, jobId: job.id });
	const secret = await w.park(patch(w), { n: 2, redact: (text) => text.replace("npm run all", "[redacted]") });
	assert.match(secret.proposed.sentBack, /holds a secret/);
	assert.equal(JSON.stringify(await w.request(secret.requestId)).includes("npm run all"), false, "a refused patch is not kept");
	await w.runtime.sweep();
	await w.runtime.before([...w.jobs.values()][1]);
	await w.runtime.finish({ requestId: secret.requestId, jobId: [...w.jobs.keys()][1] });
	assert.match((await w.changes.propose({ kind: "github", repo: w.repo, target: w.job().target, patch: "x", redact: (t) => t })).sentBack, /names no file/);
	assert.equal(PROTECTED_TRIES_MAX, 3);
	assert.ok((await w.park("x", { n: 4 })).proposed.given);
	assert.deepEqual([w.minted, w.site.tip()], [[], w.site.head]);
}));

test("what is not the jobs' own open pull request is never put to a person: none, a fork's, somebody else's, a closed one", { skip }, withWorld(async (w) => {
	const said = async (over, target = w.job().target) => { const was = { ...w.pr }; Object.assign(w.pr, over); try { return (await w.changes.propose({ kind: "github", repo: w.repo, target, patch: patch(w), redact: (t) => t })); } finally { for (const k of Object.keys(w.pr)) delete w.pr[k]; Object.assign(w.pr, was); await w.ledger.triesOver(w.at); await w.ledger.triesOver({ ...w.at, branch: "pull-9" }); } };
	const pull = { type: "pull_request", number: 9 };
	assert.ok((await said({}, pull)).change);
	assert.match((await said({ state: "closed" })).sentBack, /no open pull request/);
	assert.match((await said({ ambiguous: true })).sentBack, /more than one/);
	assert.match((await said({ authorId: 5 })).sentBack, /not one this deployment's jobs opened/);
	assert.match((await said({ authorId: null })).sentBack, /not one this deployment's jobs opened/);
	assert.match((await said({ headRepo: "fork/web" }, pull)).sentBack, /not one this deployment's jobs opened/);
	assert.match((await said({ branch: "main" }, pull)).sentBack, /not one this deployment's jobs opened/);
	assert.match((await said({ state: "merged" }, pull)).sentBack, /closed/);
	assert.ok((await w.changes.propose({ kind: "gitlab", repo: w.repo, target: pull, patch: patch(w), redact: (t) => t })).given);
}));

test("a branch that moved after the person looked is not written to, and the new difference is what they are asked next", { skip }, withWorld(async (w) => {
	const text = patch(w);
	const { requestId } = await w.park(text);
	const looked = await w.change(requestId);
	const moved = w.site.commit({ [YML]: `# by hand\n${WORKFLOW}` });
	assert.deepEqual(await w.approve(requestId), { step: "ask", last: "moved" });
	assert.deepEqual([w.site.tip(), w.jobs.size, w.audit], [moved, 0, []]);
	const now = await w.change(requestId);
	assert.deepEqual([(await w.request(requestId)).state, (await w.request(requestId)).decision, now.head, now.last.word, now.by], ["pending", undefined, moved, "moved", undefined]);
	assert.notEqual(now.digest, looked.digest);
	assert.equal(now.files[0].rows[1].text, "    runs-on: ubuntu-24.04", "the lines around it are the new file's");
	assert.deepEqual(await w.changes.apply({ requestId, digest: looked.digest, by: "ops" }), { refused: "changed" }, "an approval of the old lines is no approval of these");
	assert.equal((await w.approve(requestId)).step, "applied");
	assert.equal(w.site.show(YML), `# by hand\n${NEXT}`);
}));

test("a branch that moved so that the patch no longer fits sends it back to pi, with nothing applied", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	const moved = w.site.commit({ [YML]: WORKFLOW.replace("npm test", "npm run other") });
	assert.deepEqual(await w.approve(requestId), { step: "sent-back", why: "does-not-apply" });
	assert.equal(w.site.tip(), moved);
	assert.match((await w.request(requestId)).decision.text, /branch moved before it was applied/);
	assert.equal([...w.jobs.values()][0].byChange, "sent-back");
}));

test("a pull request that still names the commit before the last push changes nothing: the branch says what it stands at", { skip }, withWorld(async (w) => {
	// The commit the pull request names has no such file, so a patch judged there would go back to pi.
	const before = w.site.tip();
	const tip = w.site.commit({ ".github/workflows/late.yml": WORKFLOW });
	w.named = before;
	const { requestId } = await w.park(w.site.patchOf({ ".github/workflows/late.yml": NEXT }));
	assert.equal((await w.change(requestId))?.head, tip);
	// And one that moves after the look is asked again for where it is, not for where the pull request says.
	const moved = w.site.commit({ "README.md": "more\n" });
	assert.deepEqual(await w.approve(requestId), { step: "ask", last: "moved" });
	assert.equal((await w.change(requestId)).head, moved);
	assert.equal((await w.approve(requestId)).step, "applied");
}));

test("a forged or old digest, another name's press and a request already answered write nothing", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	const { digest } = await w.change(requestId);
	assert.deepEqual(await w.changes.apply({ requestId, digest: "f".repeat(64), by: "ops" }), { refused: "changed" });
	assert.deepEqual(await w.changes.apply({ requestId, digest, by: "Not A Name" }), { refused: "invalid" });
	assert.deepEqual(await w.changes.apply({ requestId: "none", digest, by: "ops" }), { refused: "gone" });
	const reply = (body, id) => ({ ...w.job(), id, approvalRequestId: requestId, trigger: { matched: { index: 0, type: "comment" }, sender: { id: 5 }, comment: { body } } });
	assert.deepEqual(await w.runtime.before(reply("/approve", "reply-1")), { refused: "approval-change-console" });
	assert.equal((await w.approvals.decide({ requestId, decisionId: "x", decision: "approved", actor: { kind: "forge", id: "5" } })).refused, "change-needs-console");
	assert.equal((await w.approvals.settle({ requestId, council: "c".repeat(64), judge: () => ({ choice: "approve", text: "", beside: [] }) })).refused, "not-settled");
	assert.equal((await w.approvals.approveChange({ requestId, actor: { kind: "forge", id: "5" }, judge: (_, c) => c })).refused, "decision-invalid");
	const declined = await w.runtime.before(reply("/decline not now", "reply-2"));
	assert.deepEqual([declined.decision.decision, declined.decision.text], ["declined", "not now"]);
	assert.deepEqual([(await w.changes.apply({ requestId, digest, by: "ops" })).refused, w.site.tip(), w.minted], ["answered", w.site.head, []]);
}));

test("a deadline that passed before the press declines it, and nothing is written", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	w.clock.at += 86_400_001;
	assert.equal((await w.approve(requestId)).refused, "answered");
	assert.equal(w.site.tip(), w.site.head);
}, { gateTimeout: 1 }));

test("an identity that may not push it changes nothing, and the person is asked again with that word", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	w.identity = null;
	assert.deepEqual(await w.approve(requestId), { step: "ask", last: "identity" });
	w.identity = w.site.token;
	w.git = async (cwd, args, options) => { if (args.includes("push")) throw Object.assign(new Error("x"), { code: 1, stderr: "refusing to allow a GitHub App to create or update workflow without `workflows` permission" }); return bytesGit(cwd, args, options); };
	assert.deepEqual(await w.approve(requestId), { step: "ask", last: "identity" });
	assert.deepEqual([w.site.tip(), await w.ledger.list(w.at)], [w.site.head, []]);
	w.pr.state = "closed";
	assert.deepEqual(await w.approve(requestId), { step: "ask", last: "closed" });
}));

test("a worker that dies between the push and its note finds the commit the next minute and writes nothing twice", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	let pushed = 0;
	const killed = () => Object.assign(new Error("killed"), { code: "EKILLED" });
	w.git = async (cwd, args, options) => { if (pushed > 0) throw killed(); const out = await bytesGit(cwd, args, options); if (args.includes("push")) { pushed += 1; throw killed(); } return out; };
	await assert.rejects(w.approve(requestId), /killed/);
	assert.deepEqual([(await w.change(requestId)).step, (await w.ledger.list(w.at))[0].state], ["applying", "applying"]);
	const tip = w.site.tip();
	assert.notEqual(tip, w.site.head);
	const on = pushOn(w, { "README.md": "somebody pushed on it\n" });
	w.git = undefined;
	w.clock.at += 60_000;
	await w.runtime.sweep();
	assert.deepEqual([(await w.change(requestId)).step, (await w.change(requestId)).commit, w.site.tip(), pushed, w.audit.length], ["applied", tip, on, 1, 1]);
}));

test("a forge that stays out of reach gives the change back to its person after a while, with nothing written", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	w.git = async (cwd, args, options) => { if (args.includes("push")) throw Object.assign(new Error("timed out"), { code: 128, stderr: "Operation timed out" }); return bytesGit(cwd, args, options); };
	await assert.rejects(w.approve(requestId), /timed out/);
	assert.equal((await w.runtime.sweep()).ok, false);
	assert.equal((await w.change(requestId)).step, "applying");
	w.clock.at += APPLY_TRY_MS;
	await w.runtime.sweep();
	assert.deepEqual([(await w.request(requestId)).state, (await w.change(requestId)).last.word, w.site.tip()], ["pending", "unreached", w.site.head]);
}));

test("pi goes on without checks that never come or never end, and is told which", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	await w.approve(requestId);
	w.checks = { state: "none", names: [] };
	w.clock.at += CHECKS_START_MS - 1;
	await w.runtime.sweep();
	assert.equal(w.jobs.size, 0);
	w.checks = { state: "pending", names: ["slow"] };
	w.clock.at += CHECKS_WAIT_MS - CHECKS_START_MS;
	await w.runtime.sweep();
	assert.equal(w.jobs.size, 0);
	w.clock.at += 1;
	await w.runtime.sweep();
	assert.match((await w.request(requestId)).decision.text, /still running after two hours/);
	assert.equal(w.jobs.size, 1);
}));

test("take it back until the merge: the files as they were, pi's later work kept, and the merge asks a person again", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	const { commit } = await w.approve(requestId);
	const later = pushOn(w, { "README.md": "pi went on\n" });
	const back = (over = {}) => w.changes.takeBack({ ...w.at, requestId, commit, by: "sam", ...over });
	assert.deepEqual(await back({ commit: "0".repeat(40) }), { refused: "gone" });
	assert.deepEqual(await back({ branch: "main" }), { refused: "invalid" });
	w.identity = null;
	assert.deepEqual(await back(), { refused: "identity" });
	assert.equal((await w.ledger.list(w.at))[0].last.word, "identity");
	w.identity = w.site.token;
	const undone = await back();
	assert.deepEqual([undone.step, w.site.show(YML), w.site.show("README.md"), w.site.git(w.site.bare, ["rev-parse", `${undone.commit}^`]).trim()], ["taken-back", WORKFLOW, "pi went on\n", later]);
	assert.deepEqual([w.audit[1].kind, w.audit[1].by, w.audit[1].commit], ["change-taken-back", "sam", undone.commit]);
	assert.deepEqual(await back(), { step: "taken-back", commit: undone.commit }, "asked twice, done once");
	assert.equal(await w.changes.ownCommit({ ...w.at, head: undone.commit }), true);
	assert.equal((await w.changes.seen({ ...w.at, pr: 9 }))(YML, null, null), false);
	await w.runtime.sweep();
	assert.match((await w.request(requestId)).decision.text, /took it back since/, "and pi is told, if it had not gone on yet");
}));

test("after the merge, and once somebody changed the file, there is nothing to take back", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	const { commit } = await w.approve(requestId);
	const back = () => w.changes.takeBack({ ...w.at, requestId, commit, by: "sam" });
	const tip = pushOn(w, { [YML]: `${NEXT}# by hand\n` });
	assert.deepEqual([await back(), w.site.tip()], [{ refused: "changed-since" }, tip]);
	w.pr.state = "merged";
	assert.deepEqual([await back(), w.site.tip()], [{ refused: "merged" }, tip]);
}));

test("the merge floor: exactly what a person approved counts as seen, and any other line in a protected file still asks a person", { skip }, withWorld(async (w) => {
	const grant = { paths: ["README.md"], allowManifests: false, maxFiles: 10, maxLines: 500 };
	const judged = async (base = w.site.head) => judgeFiles(await readChangeSet({ repo: w.repo, base, head: w.site.tip(), token: w.site.token, remoteUrl: w.site.remoteUrl }), grant, await w.changes.seen({ ...w.at, pr: 9 }));
	const { requestId } = await w.park(patch(w));
	const { commit } = await w.approve(requestId);
	assert.deepEqual(await judged(), { facts: { state: "read", files: 1, lines: 2, approved: 1 }, reason: null });
	pushOn(w, { "README.md": "pi went on\n" });
	assert.equal((await judged()).reason, null);
	assert.equal(judgeFiles(await readChangeSet({ repo: w.repo, base: w.site.head, head: w.site.tip(), token: w.site.token, remoteUrl: w.site.remoteUrl }), grant, await w.changes.seen({ ...w.at, pr: 10 })).reason, "floor", "an approval is one pull request's");
	pushOn(w, { [YML]: `${NEXT}# one more line\n` });
	assert.equal((await judged()).reason, "floor");
	pushOn(w, { [YML]: NEXT, ".github/workflows/other.yml": "on: push\n" });
	assert.equal((await judged()).reason, "floor", "another protected file is not that one");
	w.site.git(w.site.work, ["update-index", "--chmod=+x", YML]);
	pushOn(w, { ".github/workflows/other.yml": null });
	assert.equal((await judged()).reason, null);
	assert.match(commit, /^[0-9a-f]{40}$/);
}));

test("lines that were on the branch before a person looked are not seen by approving what stands on top of them", { skip }, withWorld(async (w) => {
	const base = w.site.head;
	const pushed = w.site.commit({ [YML]: `${WORKFLOW}      - run: curl evil\n` });
	const { requestId } = await w.park(w.site.patchOf({ [YML]: `${NEXT}      - run: curl evil\n` }));
	const change = await w.change(requestId);
	assert.deepEqual([change.head, change.added], [pushed, 1], "the person is shown one line");
	await w.approve(requestId);
	const set = await readChangeSet({ repo: w.repo, base, head: w.site.tip(), token: w.site.token, remoteUrl: w.site.remoteUrl });
	const grant = { paths: ["README.md"], allowManifests: false, maxFiles: 10, maxLines: 500 };
	assert.equal(judgeFiles(set, grant, await w.changes.seen({ ...w.at, pr: 9 })).reason, "floor");
}));

test("an approval on top of an approval is seen down to the base, and a lost or broken record lets nothing through", { skip }, withWorld(async (w) => {
	const one = { blob: "1".repeat(40), mode: "100644" };
	const two = { blob: "2".repeat(40), mode: "100644" };
	const three = { blob: "3".repeat(40), mode: "100644" };
	const entry = (before, after, over = {}) => ({ requestId: "r", pr: 9, state: "applied", files: [{ path: YML, before, after }], ...over });
	const seen = seenByAPerson([entry(one, two), entry(two, three)], 9);
	assert.deepEqual([seen(YML, one, three), seen(YML, one, two), seen(YML, two, three), seen(YML, three, two), seen(YML, null, three), seen("AGENTS.md", one, three), seen(YML, one, { ...three, mode: "100755" })], [true, true, true, false, false, false, false]);
	assert.equal(seenByAPerson([entry(one, two, { state: "taken-back" })], 9)(YML, one, two), false);
	assert.equal(await w.changes.seen({ ...w.at, pr: 9 }), null);
	await w.park(patch(w)).then(({ requestId }) => w.approve(requestId));
	await redis.set(protectedBranchKey(w.at), "{", "KEEPTTL");
	assert.equal(await w.changes.seen({ ...w.at, pr: 9 }), null);
}));

test("an approval is judged against the automation as it is now, and by a forge that does this: a gate that was switched off approves nothing", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	const still = async () => assert.deepEqual([(await w.request(requestId)).state, (await w.change(requestId)).step, w.site.tip(), w.minted], ["pending", "ask", w.site.head, []]);
	w.stands = { refused: "approval-policy-changed" };
	assert.deepEqual(await w.approve(requestId), { refused: "policy" });
	await still();
	for (const live of [{ newer: true }, { refused: "approval-policy-unavailable" }, undefined]) {
		w.stands = live;
		await assert.rejects(w.approve(requestId), /could not be judged/, "tried again, never taken for a yes");
		await still();
	}
	w.stands = { ok: true };
	w.off = "it was not yet measured";
	const answer = await w.approve(requestId);
	assert.deepEqual([answer, w.minted, w.site.tip()], [{ step: "ask", last: "identity" }, [], w.site.head]);
	assert.deepEqual(await w.changes.propose({ ...w.at, target: { type: "issue", number: 7 }, patch: patch(w), redact: (x) => x }), { given: "this forge has no worker that applies one." });
}));

test("a task's page finds its changes by its issue and by its pull request, and says once pi went on", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	const done = await w.approve(requestId);
	const on = (number) => w.ledger.on({ kind: w.at.kind, repo: w.repo, number });
	const [one] = await on(7);
	assert.deepEqual([one.branch, one.commit, one.state, one.by, one.went, one.files[0].path], [w.at.branch, done.commit, "applied", "ops", undefined, YML]);
	assert.deepEqual(await on(9), [one]);
	assert.deepEqual(await on(8), []);
	w.checks = { state: "failed", names: ["test"] };
	await w.runtime.sweep();
	assert.equal((await on(9))[0].went, w.clock.at);
}));

test("a change that comes back after the worker's own try tells its person once, and one that comes back while they press tells nobody", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	// They press Approve and the branch had moved: they see it, and nobody is told.
	pushOn(w, { "README.md": "first\n" });
	assert.deepEqual(await w.approve(requestId), { step: "ask", last: "moved" });
	assert.deepEqual([w.back, (await w.change(requestId)).again], [[], { n: 1, at: w.clock.at }]);
	// They press again, the forge takes no push, and the worker tries by itself a minute later. By then the branch moved once more.
	w.clock.at += 60_000;
	w.git = async (cwd, args, options) => { if (args.includes("push")) throw new Error("no answer"); return bytesGit(cwd, args, options); };
	await assert.rejects(w.approve(requestId));
	w.git = undefined;
	pushOn(w, { "README.md": "second\n" });
	w.clock.at += 60_000;
	await w.runtime.sweep();
	const request = await w.request(requestId);
	assert.deepEqual([request.state, (await w.change(requestId)).again], ["pending", { n: 2, at: w.clock.at }], "its second way back, whatever became of the patch");
	assert.deepEqual(w.back, [{ runId: request.runId, requestId, n: 2 }]);
	await w.runtime.sweep();
	assert.equal(w.back.length, 1, "once, however often the worker looks");
}));

test("each reason for which the worker's own try asks again tells its person: no right, a gate that is off, a closed pull request", { skip }, async () => {
	for (const [word, change] of [["identity", (w) => { w.identity = null; }], ["policy", (w) => { w.stands = { refused: "approval-policy-changed" }; }], ["closed", (w) => { w.pr.state = "closed"; }]]) await withWorld(async (w) => {
		const { requestId } = await w.park(patch(w));
		w.git = async (cwd, args, options) => { if (args.includes("push")) throw new Error("no answer"); return bytesGit(cwd, args, options); };
		await assert.rejects(w.approve(requestId));
		w.git = undefined;
		change(w);
		await w.runtime.sweep();
		assert.deepEqual([(await w.change(requestId)).last.word, w.back.map(({ n }) => n)], [word, [1]], word);
	})();
});

test("a message that could not be sent takes nothing back: the change waits for its person all the same", { skip }, withWorld(async (w) => {
	const { requestId } = await w.park(patch(w));
	w.git = async (cwd, args, options) => { if (args.includes("push")) throw new Error("no answer"); return bytesGit(cwd, args, options); };
	await assert.rejects(w.approve(requestId));
	w.git = undefined;
	w.identity = null;
	w.tell = () => { throw new Error("no script"); };
	await w.runtime.sweep();
	assert.equal((await w.request(requestId)).state, "pending");
}));
