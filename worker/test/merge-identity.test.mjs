import assert from "node:assert/strict";
import { test } from "node:test";
import { forwardEnvList, loadMergeIdentity, WORKER_ONLY_SECRET_VARS } from "../src/config.mjs";
import { parseTriggers } from "../src/triggers.mjs";

// Issue #834: the merge identity, a second GitHub App only the worker holds.
const KEY = "-----BEGIN RSA PRIVATE KEY-----\nMIIB\n-----END RSA PRIVATE KEY-----";
const exists = (path) => path === "/keys/merge.pem";
const load = (env) => loadMergeIdentity(env, exists);

test("unset is no identity; set needs its installation and exactly one key, and must be another App than the jobs'", () => {
	assert.equal(load({}), null);
	assert.equal(load({ MERGE_APP_ID: "  " }), null);
	assert.deepEqual(load({ MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY_PATH: "/keys/merge.pem", GITHUB_APP_ID: "66" }), { source: "app", appId: "77", installationId: "88", privateKeyPath: "/keys/merge.pem", privateKey: null });
	assert.equal(load({ MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY: KEY }).privateKey.includes("BEGIN RSA PRIVATE KEY"), true);
	for (const [env, words] of [
		[{ MERGE_APP_ID: "x7" }, "numeric id"],
		[{ MERGE_APP_ID: "77" }, "MERGE_APP_INSTALLATION_ID"],
		[{ MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88" }, "MERGE_APP_PRIVATE_KEY_PATH (or MERGE_APP_PRIVATE_KEY)"],
		[{ MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY: KEY, MERGE_APP_PRIVATE_KEY_PATH: "/keys/merge.pem" }, "both set"],
		[{ MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY_PATH: "/keys/gone.pem" }, "does not exist"],
		[{ MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY_PATH: "/keys/merge.pem", GITHUB_APP_ID: "77" }, "must be a second App"],
	]) assert.throws(() => load(env), (e) => e.piDispatchConfig === true && e.message.includes(words), words);
});

test("the merge identity's key never reaches a job: not forwarded, not a trigger's secret, not a resident's", async () => {
	assert.ok(WORKER_ONLY_SECRET_VARS.has("MERGE_APP_PRIVATE_KEY"));
	assert.throws(() => forwardEnvList("MERGE_APP_PRIVATE_KEY"), /approves and merges pull requests/);
	const file = JSON.stringify({ version: 17, triggers: [{ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "fix", task: "x", secrets: { MERGE_APP_PRIVATE_KEY: "op://v/i/f" } } }] });
	assert.throws(() => parseTriggers(file, "t"), /MERGE_APP_PRIVATE_KEY/);
	const { ownForgeVariables } = await import("../src/resident-credentials.mjs");
	for (const name of ["MERGE_APP_PRIVATE_KEY", "MERGE_APP_ID", "MERGE_APP_INSTALLATION_ID", "MERGE_APP_PRIVATE_KEY_PATH"]) assert.ok(ownForgeVariables({}).has(name), name);
});

test("doctor: the identity as the worker loads it, its key kept private, and every merge-mode grant this deployment cannot honor fails", async () => {
	const { mergeGrantChecks, mergeGrantsOf } = await import("../src/merge-doctor.mjs");
	const grants = [{ label: "cron \"docs\"", mode: "merge", repo: "acme/web" }, { label: "label trigger #1", mode: "shadow", repo: null }];
	const ids = { MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY_PATH: "/keys/merge.pem" };
	const lines = (env, modeOf) => mergeGrantChecks({ env, grants, fileExists: exists, modeOf });
	const none = lines({ GITHUB_AUTH_SOURCE: "app" });
	assert.ok(none.some((c) => c.ok === false && !c.warn && c.label.includes("no merge identity is set up")));
	assert.ok(none.some((c) => c.ok && c.label.includes("1 merge grant in shadow mode")));
	const good = lines({ GITHUB_AUTH_SOURCE: "app", ...ids }, () => 0o100600);
	assert.ok(good.every((c) => c.ok), JSON.stringify(good));
	assert.ok(good.some((c) => c.label.includes("merge identity set (MERGE_APP_ID 77)")));
	const loose = lines({ GITHUB_AUTH_SOURCE: "app", ...ids }, () => 0o100644);
	assert.ok(loose.some((c) => c.warn === true && c.label.includes("readable by other local users")));
	const pat = lines({ GITHUB_AUTH_SOURCE: "pat", ...ids });
	assert.ok(pat.some((c) => c.ok === false && c.label.includes("do not run as a GitHub App")));
	const same = lines({ GITHUB_AUTH_SOURCE: "app", ...ids, GITHUB_APP_ID: "77" });
	assert.ok(same.some((c) => c.ok === false && c.label.includes("must be a second App")));
	assert.deepEqual(mergeGrantChecks({ env: {}, grants: [], fileExists: exists }), [], "no grant and no identity: no line at all");
	const parsed = parseTriggers(JSON.stringify({ version: 17, triggers: [{ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "fix", task: "x", mergeGrant: { mode: "merge", paths: ["docs/**"], maxFiles: 1, maxLines: 1 } } }] }), "t");
	assert.deepEqual(mergeGrantsOf(parsed, (t) => `cron "${t.on.id}"`), [{ label: "cron \"docs\"", mode: "merge", repo: "acme/web" }]);
});

test("start hands the gate merge access only with an identity and App jobs, a token scoped to one repository, and the one merging file", async () => {
	const { readFileSync } = await import("node:fs");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /if \(config\.mergeIdentity === null \|\| config\.github\?\.source !== "app"\) return null;/, "a person's token opened the pull request: no merge");
	assert.match(start, /mergeAuth\.mintToken\(\{ kind: "github", repo, permissions: \{ contents: "write", pull_requests: "write", administration: "read", metadata: "read" \} \}\)/);
	assert.match(start, /catch \(error\) \{ if \(error\?\.piDispatchConfig === true\) return null; throw error; \}/, "an App not installed there is no access; anything else retries the step");
	assert.match(start, /\n\t+merge: mergeGrantedPullRequest,\n/);
	assert.match(start, /forges: \{\n\t+github: githubGateAdapter\(\{/, "GitHub's adapter carries the one merging file (issue #1231)");
	assert.match(start, /mergeIdentity: loadMergeIdentity\(env, fileExists\)|config\.mergeIdentity/);
	const config = readFileSync(new URL("../src/config.mjs", import.meta.url), "utf8");
	assert.match(config, /mergeIdentity: loadMergeIdentity\(env, fileExists\),/, "loaded at boot, so a broken identity refuses the worker's start");
});

test("doctor reads GitHub with the merge identity: installed, the branch ready, a branch with no review warned, bounded and never thrown (issue #1228)", async () => {
	const { mergeGrantNetworkChecks } = await import("../src/merge-doctor.mjs");
	const gateReads = await import("../src/merge-gate-reads.mjs");
	const env = { GITHUB_AUTH_SOURCE: "app", MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY_PATH: "/keys/merge.pem" };
	const READY = { approvals: 1, dismissStale: true, lastPush: false, codeOwners: false, checks: ["test"] };
	const NONE = { approvals: 0, dismissStale: false, lastPush: false, codeOwners: false, checks: null };
	const branches = { "acme/web": READY, "acme/docs": { ...READY, checks: null }, "acme/api": NONE, "acme/slow": READY };
	const minted = [];
	const makeAuth = async (identity) => {
		assert.equal(identity.appId, "77", "the merge identity, never the jobs' App");
		return { mintToken: async ({ repo, permissions }) => {
			minted.push([repo, permissions]);
			if (repo === "acme/nope") throw Object.assign(new Error("not installed"), { piDispatchConfig: true });
			return `tok:${repo}`;
		} };
	};
	const read = {
		...gateReads,
		defaultBranchOf: async ({ request }) => (request.repo === "acme/slow" ? new Promise(() => {}) : "main"),
		branchRequirementsOf: async ({ request }) => branches[request.repo] ?? null,
		classicProtectionOf: async () => ({ approvals: 0, dismissStale: false, lastPush: false, codeOwners: false, checks: null }),
	};
	const requestFor = (token) => ({ repo: token.slice(4) });
	const run = (grants, repositories, over = {}) => mergeGrantNetworkChecks({ env, grants, repositories, fileExists: exists, makeAuth, requestFor, read, deadlineMs: 50, ...over });
	const lines = await run([{ label: "cron \"docs\"", mode: "merge", repo: "acme/web" }, { label: "cron \"b\"", mode: "merge", repo: "acme/docs" }, { label: "cron \"c\"", mode: "merge", repo: "acme/nope" }, { label: "cron \"s\"", mode: "shadow", repo: "acme/shadow" }], ["acme/api", "acme/web", "acme/slow"]);
	const about = (repo) => lines.find((l) => l.label.includes(repo));
	assert.equal(about("acme/web").ok, true, "a merge-mode grant's ready branch");
	assert.match(about("acme/web").label, /installed on acme\/web, and acme\/web's main is ready/);
	assert.equal(about("acme/docs").ok, false, "a merge-mode grant's branch with no named checks fails");
	assert.match(about("acme/docs").label, /names no required checks.*branch-not-ready/);
	assert.equal(about("acme/nope").ok, false);
	assert.match(about("acme/nope").label, /not installed on acme\/nope.*merge-identity-missing/);
	assert.equal(about("acme/api").warn, true, "a repository the file names whose main requires no review is warned, grant or not");
	assert.match(about("acme/api").label, /requires no approving review: a job's token can merge its own green pull request there today/);
	assert.equal(about("acme/slow").warn, true);
	assert.match(about("acme/slow").label, /did not answer within/);
	assert.equal(lines.some((l) => l.label.includes("acme/shadow")), false, "a shadow grant's repository is not read for merging");
	assert.ok(minted.every(([, p]) => p.contents === "read" && p.administration === "read" && !("pull_requests" in p)), "doctor's token reads, it never writes");
	const many = await run([], ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6", "a/7"].map((r) => r), { limit: 5 });
	assert.match(many.at(-1).label, /2 more repositories not checked/);
	assert.equal(many.length, 6, "five repositories read, and one line for the rest");
	assert.equal(many.some((l) => /a\/6|a\/7/.test(l.label)), false, "the ones past the bound are not read");
	assert.deepEqual(await mergeGrantNetworkChecks({ env: {}, grants: [], repositories: ["acme/web"], fileExists: exists, makeAuth, requestFor, read }), [], "no merge identity: no GitHub read at all");
	// A mint GitHub did not refuse is no verdict on the installation; an App that never answers holds doctor no longer than the deadline.
	const flaky = await run([{ label: "x", mode: "merge", repo: "acme/web" }], [], { makeAuth: async () => ({ mintToken: async () => { throw Object.assign(new Error("502"), { status: 502 }); } }) });
	assert.equal(flaky[0].warn, true);
	assert.match(flaky[0].label, /could not be minted \(GitHub did not answer\)/);
	const stalled = await run([{ label: "x", mode: "merge", repo: "acme/web" }], [], { makeAuth: () => new Promise(() => {}) });
	assert.match(stalled[0].label, /its App did not answer within/);
	const down = await run([{ label: "x", mode: "merge", repo: "acme/web" }], [], { makeAuth: async () => { throw new Error("offline"); } });
	assert.equal(down.length, 1);
	assert.match(down[0].label, /could not be reached/);
});
