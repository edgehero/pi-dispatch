import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIN_STATUS_CONTEXT, commentOnTask, mergedSince, openInto, openTakeOut, pushTakeOut, setMainStatus, setTaskOpen, takeOutBranch, taskGone } from "../src/main-check-forges.mjs";
import { checkCountsOf as githubCounts, checksStateOf as githubState } from "../src/merge-gate-reads.mjs";
import { checkCountsOf as forgejoCounts, checksStateOf as forgejoState } from "../src/merge-gate-forgejo-reads.mjs";
import { protectedSite } from "./helpers/protected-site.mjs";

// Issue #1581: what a test of main asks of a forge.
const SHA = "a".repeat(40);
const pull = (number, over = {}) => ({ number, title: ` Change\n${number} `, user: { login: "sam" }, base: { ref: "main" }, head: { sha: SHA, ref: `b${number}`, repo: { full_name: "Acme/Web" } }, merged_at: "2026-12-20T10:00:00Z", merge_commit_sha: SHA, ...over });
const T = Date.parse("2026-12-20T10:00:00Z");

test("the merged and the open changes, on both forges, of this branch alone", async () => {
	const list = [pull(1, { merged_at: "2026-12-20T09:00:00Z" }), pull(2), pull(3, { merged_at: null }), pull(4, { base: { ref: "next" } }), pull(5, { merged_at: "2026-12-20T11:00:00Z", merge_commit_sha: null }), null];
	const asked = [];
	const requests = { github: async (route, params) => (asked.push([route, params.state, params.sort]), { data: list }), forgejo: async (method, path) => (asked.push([method, path]), list) };
	for (const kind of ["github", "forgejo"]) {
		const at = { kind, request: requests[kind], repo: "acme/web", branch: "main" };
		const merged = await mergedSince({ ...at, since: T });
		assert.deepEqual(merged.map((m) => [m.number, m.title, m.by, m.sha]), [[5, "Change 5", "sam", null], [2, "Change 2", "sam", SHA]], kind);
		assert.deepEqual((await openInto(at)).map((p) => [p.number, p.head, p.branch]), [[1, SHA, "b1"], [2, SHA, "b2"], [3, SHA, "b3"], [5, SHA, "b5"]], kind);
		for (const status of [403, 404]) assert.equal(await mergedSince({ ...at, since: 0, request: async () => { throw Object.assign(new Error("no"), { status }); } }), null);
		await assert.rejects(openInto({ ...at, request: async () => { throw Object.assign(new Error("down"), { status: 502 }); } }), /down/);
	}
	assert.deepEqual(asked, [["GET /repos/{owner}/{repo}/pulls", "closed", "updated"], ["GET /repos/{owner}/{repo}/pulls", "open", "created"], ["GET", "/repos/acme/web/pulls?state=closed&sort=recentupdate&limit=50"], ["GET", "/repos/acme/web/pulls?state=open&sort=newest&limit=50"]]);
});

test("the writes: a status, a comment, a task closed and opened, a pull request", async () => {
	for (const kind of ["github", "forgejo"]) {
		const sent = [];
		const request = kind === "github" ? async (route, { owner, repo, ...body }) => (sent.push([route.split(" ")[0], `${owner}/${repo}`, body]), { data: { number: 9 } }) : async (method, path, body) => (sent.push([method, path, body]), { number: 9 });
		const at = { kind, request, repo: "acme/web" };
		await setMainStatus({ ...at, sha: SHA, state: "failure", description: "x".repeat(200) });
		await commentOnTask({ ...at, number: 7, body: "hi" });
		await setTaskOpen({ ...at, number: 7, open: false });
		await setTaskOpen({ ...at, number: 7, open: true });
		assert.equal(await openTakeOut({ ...at, title: "t", body: "b", head: "pi/x", base: "main" }), 9);
		assert.deepEqual(sent.map(([method]) => method), ["POST", "POST", "PATCH", "PATCH", "GET", "POST"], kind);
		assert.deepEqual([sent[0][2].context, sent[0][2].state, sent[0][2].description.length], [MAIN_STATUS_CONTEXT, "failure", 140]);
		assert.deepEqual([sent[2][2].state, sent[3][2].state], ["closed", "open"]);
	}
	// An earlier try opened it, and stopped before that was kept: it is that one, and none is opened beside it.
	for (const [kind, request] of [["github", async (route) => { assert.match(route, /^GET /); return { data: [pull(8), pull(666, { head: { sha: SHA, ref: "pi/x", repo: { full_name: "mallory/web" } } }), pull(9, { head: { sha: SHA, ref: "pi/x", repo: { full_name: "A/B" } } })] }; }], ["forgejo", async (method) => { assert.equal(method, "GET"); return [pull(666, { head: { sha: SHA, ref: "pi/x", repo: { full_name: "mallory/web" } } }), pull(9, { head: { sha: SHA, ref: "pi/x", repo: { full_name: "A/B" } } })]; }]]) {
		assert.equal(await openTakeOut({ kind, request, repo: "a/b", title: "t", body: "b", head: "pi/x", base: "main" }), 9, kind);
	}
	assert.deepEqual([404, 410, 403, 500].map((status) => taskGone({ status })), [true, true, false, false]);
	await assert.rejects(openTakeOut({ kind: "forgejo", request: async () => ({}), repo: "a/b", title: "t", body: "b", head: "pi/x", base: "main" }), /named no pull request/);
});

test("its own status is no check of a commit: no reader counts it, required or not", async () => {
	const own = { context: MAIN_STATUS_CONTEXT, state: "failure", status: "failure" };
	const ci = { context: "test", state: "success", status: "success" };
	const github = (statuses) => async (route) => ({ data: route.endsWith("check-runs") ? { total_count: 0, check_runs: [] } : { total_count: statuses.length, statuses }, headers: {} });
	const forgejo = (statuses) => async (_m, path) => ({ statuses: path.endsWith("page=1") ? statuses : null });
	for (const [state, counts, requestOf] of [[githubState, githubCounts, github], [forgejoState, forgejoCounts, forgejo]]) {
		const at = (statuses) => ({ request: requestOf(statuses), repo: "acme/web", sha: SHA });
		assert.deepEqual(await state(at([own, ci])), { state: "passed", names: ["test"] });
		assert.deepEqual(await state({ ...at([own, ci]), required: ["test", MAIN_STATUS_CONTEXT] }), { state: "passed", names: ["test"] });
		assert.equal((await state(at([own]))).state, "none");
		const counted = await counts(at([own, ci]));
		assert.deepEqual([counted.failed, counted.passed, counted.failing], [0, 1, []]);
	}
});

test("a merge is taken out on a branch of its own: its files as they were, the rest as it is now, and never over a later change", async () => {
	const site = await protectedSite({ files: { "src/a.js": "one\n", "src/gone.js": "old\n" }, branch: "main" });
	try {
		const merge = { number: 12, sha: site.commit({ "src/a.js": "two\n", "src/new.js": "n\n", "src/gone.js": null }, "merge"), files: ["src/a.js", "src/new.js", "src/gone.js"] };
		const tip = site.commit({ "docs/later.md": "later\n" }, "later");
		const out = await pushTakeOut({ remoteUrl: site.remoteUrl, token: site.token, tip, merge, at: T });
		assert.equal(out.branch, takeOutBranch(12, merge.sha));
		const ref = `refs/heads/${out.branch}`;
		assert.deepEqual([site.show("src/a.js", ref), site.show("src/gone.js", ref), site.show("docs/later.md", ref)], ["one\n", "old\n", "later\n"]);
		assert.throws(() => site.show("src/new.js", ref));
		assert.equal(site.tip(), tip, "main itself is not touched");
		assert.match(site.body(ref), /^Take out a merged change/);
		assert.deepEqual(await pushTakeOut({ remoteUrl: site.remoteUrl, token: site.token, tip, merge, at: T }), out, "asked twice, one commit");
		assert.deepEqual(await pushTakeOut({ remoteUrl: site.remoteUrl, token: site.token, tip, merge: { ...merge, files: ["src/a.js", "other"] }, at: T }), { refused: "not-one-commit" });
		assert.deepEqual(await pushTakeOut({ remoteUrl: site.remoteUrl, token: site.token, tip, merge: { ...merge, sha: null }, at: T }), { refused: "not-one-commit" });
		const later = site.commit({ "src/a.js": "three\n" }, "more");
		assert.deepEqual(await pushTakeOut({ remoteUrl: site.remoteUrl, token: site.token, tip: later, merge, at: T }), { refused: "changed-since" });
		assert.ok(site.requests.every((r) => !r.url.includes(site.token)));
	} finally { await site.close(); }
});
