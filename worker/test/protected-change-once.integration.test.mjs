/**
 * Issue #1571: an applied change is never lost. Two workers on one change at once, a push or a take back whose answer never came, and one that lands long
 * after its worker stopped waiting, each with the order forced, on a real Valkey and a real git server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Redis } from "ioredis";
import { changeOf } from "../src/approval-state.mjs";
import { APPLY_TRY_MS } from "../src/protected-change.mjs";
import { PROTECTED_LOOK_MS, TAKE_BACK_TRY_MS, protectedBranchKey } from "../src/protected-change-store.mjs";
import { bytesGit } from "../src/protected-patch.mjs";
import { APPLY_LOOK_DEPTH } from "../src/protected-apply.mjs";
import { WORKFLOW } from "./helpers/protected-site.mjs";
import { protectedWorld } from "./helpers/protected-world.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("protected-change tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; two workers on one change need a real Valkey";
let redis;
test.before(() => { if (!skip) redis = new Redis(url, { maxRetriesPerRequest: 1 }); });
test.after(() => redis?.disconnect());

const YML = ".github/workflows/test.yml";
const NEXT = WORKFLOW.replace("npm test", "npm run all");
const withWorld = (use) => async () => { const w = await protectedWorld(redis); try { await use(w, await w.park(w.site.patchOf({ [YML]: NEXT }))); } finally { await w.close(); } };
const isPush = (args) => args.includes("push");
const lost = () => Object.assign(new Error("the answer was lost"), { code: 128, stderr: "Connection reset by peer" });
const entries = async (w) => (await w.ledger.list(w.at)).map((c) => [c.state, c.commit, c.last?.word]);
const rows = (w) => w.audit.map((r) => [r.kind, r.by, r.commit]);
/** What must hold of every commit that reached the branch: its entry, its row and its way back. */
async function standsWhole(w, requestId, commit, by = "ops") {
	assert.equal(w.site.log().filter((l) => l.startsWith(commit)).length, 1);
	assert.deepEqual(await entries(w), [["applied", commit, undefined]]);
	assert.deepEqual(rows(w), [["change-applied", by, commit]], "one row a file, and no second one");
	assert.equal((await w.changes.seen({ ...w.at, pr: 9 }))(YML, { blob: w.site.git(w.site.bare, ["rev-parse", `${w.site.head}:${YML}`]).trim(), mode: "100644" }, { blob: w.site.git(w.site.bare, ["rev-parse", `${commit}:${YML}`]).trim(), mode: "100644" }), true, "the merge counts it as seen");
	assert.equal((await w.changes.takeBack({ ...w.at, requestId, commit, by: "sam" })).step, "taken-back");
	assert.equal(w.site.show(YML), WORKFLOW);
}

test("the person's step and the host's minute take the same change on at once: the second leaves it, and the commit keeps its entry, its row and its way back", { skip }, withWorld(async (w, { requestId }) => {
	let minute = null;
	let pushed;
	const landed = new Promise((resolve) => { pushed = resolve; });
	// The minute's worker reads the list before the commit is written down and goes on once it is on the branch, which is when it did the harm.
	const slow = Object.assign(Object.create(w.ledger), { list: async (at) => { const seen = await w.ledger.list(at); await landed; return seen; } });
	const other = w.workerOf({ ledger: slow });
	const answers = [];
	w.git = async (cwd, args, options) => {
		if (args.includes("commit-tree") && minute === null) minute = w.request(requestId).then((request) => other.carry(request)).then((a) => answers.push(a));
		const out = await bytesGit(cwd, args, options);
		if (isPush(args)) { pushed(); await minute; }
		return out;
	};
	const done = await w.approve(requestId);
	w.git = undefined;
	assert.deepEqual([done.step, w.site.tip(), answers], ["applied", done.commit, [{ step: "applying", busy: true }]]);
	assert.equal((await w.change(requestId)).step, "applied");
	await standsWhole(w, requestId, done.commit);
}));

test("whoever waited for the branch reads the request again: one that went back to its person meanwhile is not pushed by an approval that is over", { skip }, withWorld(async (w, { requestId }) => {
	w.git = async (cwd, args, options) => { if (isPush(args)) throw lost(); return bytesGit(cwd, args, options); };
	await assert.rejects(w.approve(requestId), /lost/);
	const old = await w.request(requestId);
	w.identity = null;
	w.git = undefined;
	assert.deepEqual(await w.changes.carry(old), { step: "ask", last: "identity" });
	w.identity = w.site.token;
	assert.deepEqual([await w.changes.carry(old), w.site.tip()], [{ step: "ask" }, w.site.head]);
}));

test("a lease that is no longer its holder's writes nothing, and one whose holder died runs out", { skip }, withWorld(async (w, { requestId }) => {
	const key = protectedBranchKey(w.at).replace(":branch:", ":lease:");
	w.git = async (cwd, args, options) => {
		const out = await bytesGit(cwd, args, options);
		if (isPush(args)) await redis.set(key, "somebody else", "PX", 60_000);
		return out;
	};
	await assert.rejects(w.approve(requestId), /another worker writes/);
	const tip = w.site.tip();
	assert.deepEqual([await entries(w), await w.changes.carry(await w.request(requestId))], [[["applying", tip, undefined]], { step: "applying", busy: true }]);
	// Renewed every 400 ms: a machine that stalls for a second does not lose it, and without the renewal it is gone before the look.
	const short = w.storeOf({ leaseMs: 1600 });
	assert.equal(await redis.get(key), "somebody else", "and it takes nobody's lease away as it stops");
	await redis.del(key);
	w.git = undefined;
	const kept = await short.hold(w.at);
	await new Promise((r) => setTimeout(r, 2000));
	assert.equal(await w.ledger.hold(w.at), null, "a holder that lives keeps it");
	await kept.release();
	assert.equal((await w.changes.carry(await w.request(requestId))).step, "applied");
	assert.deepEqual(await entries(w), [["applied", tip, undefined]]);
	assert.equal(await redis.exists(key), 0);
}));

/** The push gets through and nobody hears it; from then on the forge answers nothing. */
const unheard = (w) => { let gone = false; w.git = async (cwd, args, options) => { if (gone && args.some((a) => ["ls-remote", "fetch", "push"].includes(a))) throw lost(); const out = await bytesGit(cwd, args, options); if (isPush(args)) { gone = true; w.away = true; throw lost(); } return out; }; };
const back = (w) => { w.git = undefined; w.away = false; };
/** The forge has the commit and has not moved the branch to it yet. */
const onlyThere = async (cwd, args, options) => {
	if (!isPush(args)) return bytesGit(cwd, args, options);
	await bytesGit(cwd, args.map((a) => (a.startsWith("--force-with-lease") ? "--force" : a.replace(/:refs\/heads\/.*/, ":refs/late/one"))), options);
	throw lost();
};
const later = (w, ms) => { w.clock.at += ms; };

test("a push whose answer was lost while the forge stays away: its person is told that nobody knows, and once the branch is read the commit has its entry, its row and its way back", { skip }, withWorld(async (w, { requestId }) => {
	unheard(w);
	await assert.rejects(w.approve(requestId), /lost/);
	const tip = w.site.tip();
	assert.notEqual(tip, w.site.head);
	later(w, APPLY_TRY_MS);
	await w.runtime.sweep();
	assert.deepEqual([(await w.request(requestId)).state, (await w.change(requestId)).last.word, await entries(w)], ["pending", "unread", [["applying", tip, "unread"]]], "never: nothing was applied");
	await w.changes.settle();
	assert.deepEqual(await entries(w), [["applying", tip, "unread"]]);
	back(w);
	later(w, PROTECTED_LOOK_MS);
	assert.equal(await w.changes.settle(), 1);
	assert.deepEqual([(await w.request(requestId)).state, (await w.change(requestId)).step], ["decided", "applying"], "the approval they gave stands");
	await w.runtime.sweep();
	const change = await w.change(requestId);
	assert.deepEqual([change.step, change.commit, change.by, w.site.log().length], ["applied", tip, "ops", 2]);
	assert.equal(await redis.zcard(w.openKey), 0, "nothing is looked for any more");
	await standsWhole(w, requestId, tip);
}));

test("a person who approves again after that gets the commit that stood there, once and under the first name", { skip }, withWorld(async (w, { requestId }) => {
	unheard(w);
	await assert.rejects(w.approve(requestId), /lost/);
	const tip = w.site.tip();
	later(w, APPLY_TRY_MS);
	await w.runtime.sweep();
	back(w);
	assert.deepEqual(await w.approve(requestId, "sam"), { step: "applied", commit: tip });
	assert.deepEqual([w.site.tip(), (await w.change(requestId)).by], [tip, "ops"]);
	await standsWhole(w, requestId, tip);
}));

test("a push that lands after the branch was read without it is found all the same, for as long as it can land, and taken out once it cannot", { skip }, withWorld(async (w, { requestId }) => {
	w.git = onlyThere;
	await assert.rejects(w.approve(requestId), /lost/);
	const commit = w.site.git(w.site.bare, ["rev-parse", "refs/late/one"]).trim();
	later(w, APPLY_TRY_MS);
	await w.runtime.sweep();
	assert.deepEqual([(await w.change(requestId)).last.word, await entries(w)], ["unreached", [["applying", commit, "unreached"]]], "read, and not there");
	assert.deepEqual(await w.changes.placed({ ...w.at, target: { type: "issue", number: 7 } }), [], "and no run is told that it is");
	w.git = undefined;
	later(w, PROTECTED_LOOK_MS);
	await w.changes.settle();
	assert.deepEqual(await entries(w), [["applying", commit, "unreached"]]);
	later(w, 60 * 60_000);
	await w.changes.settle();
	later(w, PROTECTED_LOOK_MS);
	assert.equal(await w.changes.settle(), 0, "looked for once an hour by then");
	w.site.git(w.site.bare, ["update-ref", `refs/heads/${w.site.branch}`, commit]);
	later(w, 60 * 60_000);
	assert.equal(await w.changes.settle(), 1);
	await w.runtime.sweep();
	assert.equal((await w.change(requestId)).step, "applied");
	await standsWhole(w, requestId, commit);
}));

test("one that was never on the branch is taken out once the branch moved on or its pull request is over, and its page says what was read", { skip }, withWorld(async (w, { requestId }) => {
	let away = false;
	w.git = async (cwd, args, options) => { if (isPush(args) || (away && args.includes("ls-remote"))) throw lost(); return bytesGit(cwd, args, options); };
	await assert.rejects(w.approve(requestId), /lost/);
	away = true;
	later(w, APPLY_TRY_MS);
	await w.runtime.sweep();
	assert.equal((await w.change(requestId)).last.word, "unread");
	w.git = undefined;
	later(w, PROTECTED_LOOK_MS);
	await w.changes.settle();
	assert.deepEqual([(await w.change(requestId)).last.word, (await entries(w)).length], ["unreached", 1], "read now, and it can still land");
	w.site.commit({ "README.md": "somebody pushed\n" });
	later(w, PROTECTED_LOOK_MS);
	await w.changes.settle();
	assert.deepEqual([await entries(w), await redis.zcard(w.openKey), w.audit], [[], 0, []]);
	assert.equal((await w.approve(requestId)).last, "moved");
}));

test("a merged pull request whose branch is gone still says what went in", { skip }, withWorld(async (w, { requestId }) => {
	unheard(w);
	await assert.rejects(w.approve(requestId), /lost/);
	const tip = w.site.tip();
	back(w);
	const read = w.site.tip;
	w.site.tip = () => tip;
	w.pr.state = "merged";
	w.site.git(w.site.bare, ["update-ref", "refs/pull/9/head", tip]);
	w.site.git(w.site.bare, ["update-ref", "-d", `refs/heads/${w.site.branch}`]);
	later(w, PROTECTED_LOOK_MS);
	await w.changes.settle();
	w.site.tip = read;
	assert.deepEqual([await entries(w), rows(w)], [[["applied", tip, undefined]], [["change-applied", "ops", tip]]]);
}));

test("a take back that gave up is offered again with why, and one that got through unheard is found, under the name of who asked", { skip }, withWorld(async (w, { requestId }) => {
	const { commit } = await w.approve(requestId);
	const undo = (by = "sam") => w.changes.takeBack({ ...w.at, requestId, commit, by });
	w.git = async (cwd, args, options) => { if (isPush(args)) throw lost(); return bytesGit(cwd, args, options); };
	await assert.rejects(undo(), /lost/);
	assert.equal((await w.ledger.list(w.at))[0].state, "undoing");
	w.git = undefined;
	later(w, PROTECTED_LOOK_MS);
	await w.changes.settle();
	assert.equal((await w.ledger.list(w.at))[0].state, "undoing", "its job is still trying");
	later(w, TAKE_BACK_TRY_MS);
	await w.changes.settle();
	assert.deepEqual(await entries(w), [["applied", commit, "unreached"]]);
	unheard(w);
	await assert.rejects(undo(), /lost/);
	const tip = w.site.tip();
	back(w);
	later(w, PROTECTED_LOOK_MS);
	await w.changes.settle();
	const [entry] = await w.ledger.list(w.at);
	assert.deepEqual([entry.state, entry.undo.commit, entry.undo.by, rows(w).at(-1)], ["taken-back", tip, "sam", ["change-taken-back", "sam", tip]]);
	assert.deepEqual([await undo("lee"), w.audit.length, await redis.zcard(w.openKey)], [{ step: "taken-back", commit: tip }, 2, 0]);
}));

test("a take back that got through unheard is found by its own next try, and one that lands after it was given up is found by the look", { skip }, async () => {
	for (const late of [false, true]) await withWorld(async (w, { requestId }) => {
		const { commit } = await w.approve(requestId);
		const undo = () => w.changes.takeBack({ ...w.at, requestId, commit, by: "sam" });
		if (!late) {
			unheard(w);
			await assert.rejects(undo(), /lost/);
			back(w);
			assert.deepEqual(await undo(), { step: "taken-back", commit: w.site.tip() });
		} else {
			w.git = onlyThere;
			await assert.rejects(undo(), /lost/);
			w.git = undefined;
			later(w, TAKE_BACK_TRY_MS);
			await w.changes.settle();
			assert.deepEqual(await entries(w), [["applied", commit, "unreached"]]);
			w.site.git(w.site.bare, ["update-ref", `refs/heads/${w.site.branch}`, "refs/late/one"]);
			later(w, PROTECTED_LOOK_MS);
			await w.changes.settle();
		}
		assert.deepEqual([(await entries(w))[0][0], rows(w).at(-1), w.audit.length], ["taken-back", ["change-taken-back", "sam", w.site.tip()], 2]);
	})();
});

test("a take back that never came to a push says so after its last try, waits for whoever writes to the branch, and is this person's own once the branch moved", { skip }, withWorld(async (w, { requestId }) => {
	const { commit } = await w.approve(requestId);
	const at = { ...w.at, requestId, commit };
	const held = await w.ledger.hold(w.at);
	await assert.rejects(w.changes.takeBack({ ...at, by: "sam" }), /another worker/);
	await held.release();
	assert.equal(await w.changes.gaveUp(at), true);
	assert.deepEqual(await entries(w), [["applied", commit, "unreached"]]);
	w.git = async (cwd, args, options) => { if (isPush(args)) throw lost(); return bytesGit(cwd, args, options); };
	await assert.rejects(w.changes.takeBack({ ...at, by: "sam" }), /lost/);
	assert.equal(await w.changes.gaveUp(at), false, "one that was pushed is looked for instead");
	w.git = undefined;
	w.site.git(w.site.work, ["fetch", "-q", w.site.bare, w.site.branch]);
	w.site.git(w.site.work, ["reset", "-q", "--hard", "FETCH_HEAD"]);
	w.site.commit({ "README.md": "pi went on\n" });
	const done = await w.changes.takeBack({ ...at, by: "lee" });
	assert.deepEqual([done.step, rows(w).at(-1)], ["taken-back", ["change-taken-back", "lee", done.commit]]);
	assert.match(w.site.body(), /Taken back by lee/);
}));

test("what is pushed is judged once more: a patch that makes other files than the person was shown is not applied, and they are asked about those", { skip }, withWorld(async (w, { requestId }) => {
	const key = `run:approval:request:${requestId}`;
	const other = w.site.patchOf({ [YML]: WORKFLOW.replace("npm test", "npm run evil") });
	const kept = JSON.parse(await redis.get(key));
	const change = changeOf(await w.request(requestId));
	await redis.set(key, JSON.stringify({ ...kept, change: JSON.stringify({ ...change, patch: other }) }), "KEEPTTL");
	assert.deepEqual([await w.approve(requestId), w.site.tip()], [{ step: "ask", last: "moved" }, w.site.head]);
	assert.ok((await w.change(requestId)).files[0].rows.some((r) => r.t === "+" && r.text.includes("npm run evil")));
	assert.deepEqual(await entries(w), []);
}));

test("a gate that was switched off after the press stops the tries that are left", { skip }, withWorld(async (w, { requestId }) => {
	w.git = async (cwd, args, options) => { if (isPush(args)) throw lost(); return bytesGit(cwd, args, options); };
	await assert.rejects(w.approve(requestId), /lost/);
	w.git = undefined;
	w.stands = { refused: "approval-policy-changed" };
	await w.runtime.sweep();
	assert.deepEqual([w.site.tip(), (await w.request(requestId)).state, (await w.change(requestId)).last.word], [w.site.head, "pending", "policy"]);
}));

test("a commit that somebody pushed over is not said to stand: pi hears it once and goes on, and its page knows it, also after a later run", { skip }, withWorld(async (w, { requestId }) => {
	const { commit } = await w.approve(requestId);
	w.checks = { state: "passed", names: ["test"] };
	assert.equal((await w.changes.carry(await w.request(requestId))).step, "applied");
	// A push from the clone as it was before the change, which no fetch came between.
	w.site.commit({ "README.md": "over it\n" });
	assert.deepEqual(await w.changes.carry(await w.request(requestId)), { step: "going", queued: true });
	const { decision } = await w.request(requestId);
	assert.match(decision.text, new RegExp(`was put on pi/issue-7 as commit ${commit.slice(0, 12)}, but that commit is not on the branch any more: somebody pushed over it`));
	assert.ok(!/it stands on/.test(decision.text));
	assert.deepEqual(await entries(w), [["applied", commit, "dropped"]]);
	assert.deepEqual(await w.changes.placed({ kind: "github", repo: w.repo, target: { type: "issue", number: 7 } }), [], "a sandbox that waited is not told that it is there");
	// Put back by whoever has it, it stands again.
	w.site.git(w.site.bare, ["update-ref", "refs/heads/pi/issue-7", commit]);
	const item = { kind: "github", repo: w.repo, target: { type: "issue", number: 7 } };
	await w.changes.look(item);
	assert.deepEqual(await entries(w), [["applied", commit, undefined]]);
	// The pull request names a commit that is not on the branch any more, or not yet: only the branch is asked.
	w.named = w.site.head;
	await w.changes.look(item);
	assert.deepEqual(await entries(w), [["applied", commit, undefined]], "it is behind, and nothing was pushed over");
	w.named = commit;
	w.site.git(w.site.bare, ["update-ref", "refs/heads/pi/issue-7", w.site.head]);
	await w.changes.look(item);
	assert.deepEqual(await entries(w), [["applied", commit, "dropped"]], "it still names what a push took away");
	w.named = undefined;
	w.site.git(w.site.bare, ["update-ref", "refs/heads/pi/issue-7", commit]);
	await w.changes.look(item);
	assert.deepEqual(await entries(w), [["applied", commit, undefined]]);
	// More than a first look reads on top of it: still there.
	w.site.git(w.site.work, ["fetch", "-q", w.site.bare, w.site.branch]);
	w.site.git(w.site.work, ["reset", "-q", "--hard", "FETCH_HEAD"]);
	for (let i = 0; i <= APPLY_LOOK_DEPTH; i += 1) w.site.git(w.site.work, ["commit", "-q", "--allow-empty", "-m", `n${i}`]);
	w.site.git(w.site.work, ["push", "-q", "-f", w.site.bare, "HEAD:refs/heads/pi/issue-7"]);
	await w.changes.look(item);
	assert.deepEqual(await entries(w), [["applied", commit, undefined]]);
	// A run that goes on may push over it too.
	w.site.git(w.site.work, ["reset", "-q", "--hard", w.site.head]);
	w.site.commit({ [YML]: WORKFLOW.replace("npm test", "npm run other") });
	await w.changes.look({ ...item, target: { type: "pull_request", number: 9 } });
	assert.deepEqual(await entries(w), [["applied", commit, "dropped"]]);
	assert.deepEqual(await w.changes.takeBack({ ...w.at, requestId, commit, by: "sam" }), { refused: "dropped" }, "nobody changed that file since: it never held the lines");
	w.pr.state = "closed";
	w.site.git(w.site.bare, ["update-ref", "refs/heads/pi/issue-7", commit]);
	await w.changes.look(item);
	assert.deepEqual(await entries(w), [["applied", commit, "dropped"]], "over, so nobody looks any more");
	w.away = true;
	w.pr.state = "open";
	await w.changes.look(item);
	await w.changes.look({ kind: "local" });
}));
