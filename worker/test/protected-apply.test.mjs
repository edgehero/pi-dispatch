import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { APPLY_AUTHOR, applyMessage, branchTip, holdsCommit, makeCommit, nameInMessage, pushCommit, pushRefusal, takeBackMessage, takeBackTree } from "../src/protected-apply.mjs";
import { bytesGit, judgePatch, withScratchRepo } from "../src/protected-patch.mjs";
import { WORKFLOW, protectedSite } from "./helpers/protected-site.mjs";

const TEST_YML = ".github/workflows/test.yml";
const NEXT = WORKFLOW.replace("npm test", "npm run all");
const AT = 1_790_100_000_000;
const inside = (site, use, more = {}) => withScratchRepo({ remoteUrl: site.remoteUrl, token: site.token, ...more }, use);
/** Judge and push a patch as the worker does, with a seam between the judging and the push. */
const apply = (site, patch, { head = site.head, before = () => {}, recorded, git } = {}) => inside(site, async (repo) => {
	const { tree, files } = await judgePatch(repo, { head, patch });
	await before();
	return { files, ...(await pushCommit(repo, { branch: site.branch, parent: head, tree, message: applyMessage({ files, by: "ops", head }), at: AT, ...(recorded ? { recorded } : {}) })) };
}, git ? { git } : {});
const withSite = (use, opts) => async () => { const site = await protectedSite(opts); try { await use(site); } finally { await site.close(); } };

test("one commit on the head the person saw, exactly those bytes, with the person's name", withSite(async (site) => {
	const noted = [];
	const out = await apply(site, site.patchOf({ [TEST_YML]: NEXT }), { recorded: async (commit) => { assert.equal(site.tip(), site.head, "recorded before it is pushed"); noted.push(commit); return true; } });
	assert.equal(out.applied, true);
	assert.deepEqual(noted, [out.commit]);
	assert.equal(site.tip(), out.commit);
	assert.equal(site.show(TEST_YML), NEXT);
	assert.equal(site.git(site.bare, ["rev-parse", `${out.commit}^`]).trim(), site.head);
	assert.equal(site.git(site.bare, ["diff", "--name-only", site.head, out.commit]).trim(), TEST_YML);
	assert.equal(site.log()[0], `${out.commit} ${APPLY_AUTHOR.name} <${APPLY_AUTHOR.email}> Change ${TEST_YML}`);
	assert.match(site.body(), new RegExp(`Approved by ops in the pi-dispatch console, on ${site.head.slice(0, 7)}`));
	assert.ok(site.requests.every((r) => !r.url.includes(site.token)), "the token is in no address");
}));

test("a branch that moved is written nothing, whether it moved before the look or between the look and the push", withSite(async (site) => {
	const patch = site.patchOf({ [TEST_YML]: NEXT });
	let moved;
	const early = await apply(site, patch, { before: () => { moved = site.commit({ "README.md": "more\n" }); } });
	assert.deepEqual([early.applied, early.moved, site.tip()], [undefined, moved, moved]);
	// The race itself: the look says the branch stands, and it moves before git's push reaches the forge.
	let last;
	const late = await apply(site, patch, { head: moved, recorded: async () => { last = site.commit({ "README.md": "again\n" }); return true; } });
	assert.deepEqual([late.applied, late.moved, site.tip()], [undefined, last, last]);
	assert.equal(site.show(TEST_YML), WORKFLOW);
	// And a branch that was taken away is not made again.
	site.git(site.bare, ["update-ref", "-d", `refs/heads/${site.branch}`]);
	assert.equal((await apply(site, patch, { head: last }).catch((e) => e)).moved ?? null, null);
	assert.throws(() => site.tip());
}));

test("a retry after an answer that was lost finds its commit and writes nothing again", withSite(async (site) => {
	const patch = site.patchOf({ [TEST_YML]: NEXT });
	const lost = async (cwd, args, options) => { const said = await bytesGit(cwd, args, options); if (args.includes("push")) throw Object.assign(new Error("the connection was reset"), { code: 128, stderr: "fatal: the remote end hung up unexpectedly" }); return said; };
	const first = await apply(site, patch, { git: lost });
	assert.equal(first.applied, true, "the branch says it was written");
	const again = await apply(site, patch, { recorded: async () => assert.fail("a second push") });
	assert.deepEqual([again.applied, again.commit, site.log().length], [true, first.commit, 2]);
	const later = site.git(site.work, ["fetch", "-q", site.bare, site.branch]) ?? null;
	site.git(site.work, ["reset", "-q", "--hard", "FETCH_HEAD"]);
	const on = site.commit({ "README.md": "later\n" });
	const below = await apply(site, patch, { recorded: async () => assert.fail("a second push") });
	assert.deepEqual([below.applied, below.commit, site.tip(), later], [true, first.commit, on, ""]);
	assert.equal(await inside(site, async (repo) => { await repo.net(["fetch", "--depth=1", repo.remoteUrl, site.head]); return holdsCommit(repo, { tip: site.head, commit: first.commit }); }), false);
}));

test("a push that failed before it was written is tried again, and one nobody may make says so", withSite(async (site) => {
	const patch = site.patchOf({ [TEST_YML]: NEXT });
	const failing = (stderr) => async (cwd, args, options) => { if (args.includes("push")) throw Object.assign(new Error("push failed"), { code: 1, stderr }); return bytesGit(cwd, args, options); };
	await assert.rejects(apply(site, patch, { git: failing("fatal: unable to access: Operation timed out") }), /push failed/);
	assert.equal(site.tip(), site.head);
	const refused = await apply(site, patch, { git: failing(`! [remote rejected] x -> x (refusing to allow a GitHub App to create or update workflow \`${TEST_YML}\` without \`workflows\` permission)`) });
	assert.deepEqual(refused.refused, "identity");
	assert.equal((await apply(site, patch, { recorded: async () => false })).applied, undefined, "a record that was not kept stops the push");
	assert.equal(site.tip(), site.head);
	for (const [said, word] of [["! [rejected] (stale info)", "moved"], ["remote: error: GH013: Repository rule violations found", "identity"], ["remote: Permission to o/web.git denied to app[bot].", "identity"], ["fatal: early EOF", null]]) assert.equal(pushRefusal(said), word, said);
}));

test("why a forge refused the push is read where git itself writes it, which for a refused branch is stdout", withSite(async (site) => {
	mkdirSync(join(site.bare, "hooks"), { recursive: true });
	writeFileSync(join(site.bare, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n");
	chmodSync(join(site.bare, "hooks", "pre-receive"), 0o755);
	let said;
	const seen = async (cwd, args, options) => bytesGit(cwd, args, options).catch((error) => { if (args.includes("push")) said = error; throw error; });
	assert.equal((await apply(site, site.patchOf({ [TEST_YML]: NEXT }), { git: seen })).refused, "identity");
	assert.match(said.stdout, /remote rejected/);
	assert.equal(site.tip(), site.head);
}));

test("only a job's own branch is written to, and a wrong token writes nothing", withSite(async (site) => {
	for (const branch of ["main", "pi/issue-7;x", "refs/heads/main", "pi/", "pi/../main"]) await assert.rejects(inside(site, (repo) => branchTip(repo, branch)), /not a job's branch/, branch);
	await assert.rejects(withScratchRepo({ remoteUrl: site.remoteUrl, token: "the job's own" }, (repo) => branchTip(repo, site.branch)));
}));

test("take it back puts the files as they were, on the branch as it stands, and only where they are still what was approved", withSite(async (site) => {
	const out = await apply(site, site.patchOf({ [TEST_YML]: NEXT, ".github/workflows/e2e.yml": "on: push\n" }));
	site.git(site.work, ["fetch", "-q", site.bare, site.branch]);
	site.git(site.work, ["reset", "-q", "--hard", "FETCH_HEAD"]);
	const later = site.commit({ "README.md": "pi went on\n" });
	const back = (by = "sam") => inside(site, async (repo) => {
		const tip = await branchTip(repo, site.branch);
		const tree = await takeBackTree(repo, { tip, parent: site.head, files: out.files });
		return tree === null ? null : pushCommit(repo, { branch: site.branch, parent: tip, tree, message: takeBackMessage({ files: out.files, by, commit: out.commit }), at: AT + 1000 });
	});
	const undone = await back();
	assert.equal(undone.applied, true);
	assert.deepEqual([site.show(TEST_YML), site.show("README.md")], [WORKFLOW, "pi went on\n"]);
	assert.throws(() => site.show(".github/workflows/e2e.yml"));
	assert.equal(site.git(site.bare, ["rev-parse", `${undone.commit}^`]).trim(), later, "a new commit on top, never a forced one");
	assert.match(site.body(), /Taken back by sam/);
	assert.equal(await back(), null, "nothing of it is left to take back");
}));

test("a file somebody changed since is not taken back over", withSite(async (site) => {
	const out = await apply(site, site.patchOf({ [TEST_YML]: NEXT }));
	site.git(site.work, ["fetch", "-q", site.bare, site.branch]);
	site.git(site.work, ["reset", "-q", "--hard", "FETCH_HEAD"]);
	const tip = site.commit({ [TEST_YML]: `${NEXT}# by hand\n` });
	assert.equal(await inside(site, (repo) => takeBackTree(repo, { tip, parent: site.head, files: out.files })), null);
}));

test("a name in a commit calls nobody, and the same parts make the same commit", withSite(async (site) => {
	assert.equal(nameInMessage("@octo\ncat #12 <x@y>"), "octo cat 12 x y");
	assert.equal(nameInMessage("@@"), "a person");
	// A path is a job's word too: no commit of the worker's closes an issue or calls somebody by it.
	const about = (path) => [applyMessage({ files: [{ path }], by: "ops", head: site.head }), takeBackMessage({ files: [{ path }], by: "ops", commit: site.head })].map((m) => m.split("\n")[0]);
	assert.deepEqual(about(".github/workflows/test.yml"), ["Change .github/workflows/test.yml", "Take back the change of .github/workflows/test.yml"]);
	for (const path of [".github/workflows/closes #1.yml", ".github/@octo.yml", ".github/fixes GH-1"]) assert.deepEqual(about(path), ["Change a protected file", "Take back the change of a protected file"], path);
	const ids = await inside(site, async (repo) => {
		await repo.net(["fetch", "--depth=1", repo.remoteUrl, site.head]);
		const tree = await repo.text(["rev-parse", `${site.head}^{tree}`]);
		const make = (at) => makeCommit(repo, { tree, parent: site.head, message: "x\n", at });
		return [await make(AT), await make(AT + 400), await make(AT + 1000)];
	});
	assert.equal(ids[0], ids[1]);
	assert.notEqual(ids[0], ids[2]);
}));
