import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { forwardEnvList, loadForgejoMergeIdentity, loadGitLabMergeIdentity, loadMergeIdentity, WORKER_ONLY_SECRET_VARS } from "../src/config.mjs";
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

test("the line that says whether a worker has a merge identity names it by its id, set, refused or none, and doctor publishes it so (issue #1359)", async () => {
	const { mergeGrantChecks, mergeGrantsOf } = await import("../src/merge-doctor.mjs");
	const shadow = [{ label: "label trigger #1", kind: "github", mode: "shadow", from: ["label"], repo: null }];
	const ids = { MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY_PATH: "/keys/merge.pem" };
	const about = (env, grants = shadow) => mergeGrantChecks({ env, grants, fileExists: exists, modeOf: () => 0o100600 }).filter((c) => c.about !== undefined).map((c) => [c.about, c.ok]);
	assert.deepEqual(about({ GITHUB_AUTH_SOURCE: "app", ...ids }), [["identity", true]]);
	assert.deepEqual(about({ GITHUB_AUTH_SOURCE: "app" }), [["identity-none", true]], "a GitHub grant in shadow needs none: an ok line, by its own id");
	assert.deepEqual(about({ GITHUB_AUTH_SOURCE: "app", MERGE_APP_ID: "77" }), [["identity", false]], "an identity the worker refuses is the identity's line");
	assert.deepEqual(about({ GITHUB_AUTH_SOURCE: "app" }, [{ label: "label trigger #1", kind: "forgejo", mode: "shadow", from: ["label"], repo: null }]), [], "a Forgejo grant has its own token's lines");
	// doctor.mjs turns the word into the named id it publishes, the one the console reads per machine.
	const src = readFileSync(new URL("../src/doctor.mjs", import.meta.url), "utf8");
	assert.match(src, /about === "identity" \? \{ \.\.\.check, id: "merge\.identity" \} : about === "identity-none" \? \{ \.\.\.check, id: "merge\.identity-none" \} : check/);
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
	assert.deepEqual(mergeGrantsOf(parsed, (t) => `cron "${t.on.id}"`), [{ label: "cron \"docs\"", kind: "github", mode: "merge", only: null, paths: ["docs/**"], classes: null, from: ["cron"], repo: "acme/web" }]);
});

test("start hands the gate merge access only with an identity and App jobs, a token scoped to one repository, and the one merging file", async () => {
	const { readFileSync } = await import("node:fs");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /if \(config\.mergeIdentity === null \|\| config\.github\?\.source !== "app"\) return null;/, "a person's token opened the pull request: no merge");
	assert.match(start, /mergeAuth\.mintToken\(\{ kind: "github", repo, permissions: \{ contents: "write", pull_requests: "write", administration: "read", metadata: "read" \} \}\)/);
	assert.match(start, /return \{ request: new Octokit\(\{ auth: token, \.\.\.octokitLogOptions\(log\) \}\)\.request, self: mergeAuth\.selfId \};/, "an approval without an answer is looked for by this id (issue #1665)");
	assert.match(start, /catch \(error\) \{ if \(error\?\.piDispatchConfig === true\) return null; throw error; \}/, "an App not installed there is no access; anything else retries the step");
	assert.match(start, /\n\t+merge: mergeGrantedPullRequest,\n/);
	assert.match(start, /const gateForges = \{\n\t+github: githubGateAdapter\(\{/, "GitHub's adapter carries the one merging file (issue #1231)");
	assert.match(start, /\n\t+forges: gateForges,\n/, "the gate is handed those adapters");
	// Issue #1309: the work look reads with the same credentials and is handed the reads and the identity alone, never
	// an adapter that holds `merge`.
	assert.match(start, /const read = WORK_READS\[kind\] \?\? limitedWorkReads\(adapter\.read\);/);
	assert.match(start, /const WORK_READS = \{ github: mergeGateReads, forgejo: forgejoWorkReads, gitlab: gitlabWorkReads \};/, "the forges whose looks were measured read whole");
	assert.match(start, /return \[kind, \{ kind, reads: adapter\.reads, selfId: adapter\.selfId, read: \{ \.\.\.read, pushedByOf \} \}\];/);
	// Issue #1571: what puts a person's approved change on a branch holds the merge identity's token for a push, and nothing that merges or approves.
	const changes = start.slice(start.indexOf("const changeForges = "), start.indexOf("const protectedChanges = "));
	assert.ok(changes.includes("reads: gateForges.github.reads, selfId: gateForges.github.selfId") && changes.includes("reads: gateForges.forgejo.reads"));
	assert.doesNotMatch(changes, /\.\.\.gateForges\.\w+,|merge[A-Z]\w*PullRequest|pull_requests/, "never an adapter that holds `merge`");
	assert.match(changes, /if \(config\.mergeIdentity === null \|\| config\.github\?\.source !== "app"\) return null;/);
	const looks = start.slice(start.indexOf("const workForges = "), start.indexOf("const workLookTicker"));
	assert.ok(looks.includes("makeFollowUpsFn({") && looks.includes("makeWorkLook({"), "the follow-ups (issue #1309 part 3) stand on the same adapters");
	assert.match(start, /onRun: \(ended\) => followUps\?\.afterRun\(ended\)/, "what a run pushed is noted as its record is written");
	assert.match(looks, /onLook: async \(looked\) => \{\n\t\tconst record = await taskEnds\.consider\(looked\);\n[\s\S]*?return followUps\.consider\(\{ \.\.\.looked, record \}\);/, "and every look is handed on");
	assert.doesNotMatch(looks, /merge(Access)?[:,]|adapter\.merge|\.\.\.adapter/, "nothing that merges reaches the look or a follow-up");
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
	// Issue #1231: a Forgejo grant's repository is never read with GitHub's merge identity.
	minted.length = 0;
	assert.deepEqual(await run([{ label: "cron \"f\"", kind: "forgejo", mode: "merge", repo: "acme/forge" }], []), []);
	assert.deepEqual(minted, []);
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

test("doctor says whether the merge App can push an approved change to a protected file, before anybody approves one (issue #1571)", async () => {
	const { changeGateChecks, changeGatesOf } = await import("../src/merge-doctor.mjs");
	const env = { GITHUB_AUTH_SOURCE: "app", MERGE_APP_ID: "77", MERGE_APP_INSTALLATION_ID: "88", MERGE_APP_PRIVATE_KEY_PATH: "/keys/merge.pem" };
	const of = (repo, kind = "github", gates = ["protected-change"]) => ({ on: { type: "label" }, run: { kind, repository: repo, gates } });
	const gates = changeGatesOf([of("acme/web"), of("acme/docs", "github", ["deploy"]), of(undefined), of("acme/forge", "forgejo"), { on: {}, run: { kind: "github" } }], (_, i) => `#${i}`);
	assert.deepEqual(gates, [{ label: "#0", repo: "acme/web" }, { label: "#2", repo: null }]);
	const all = { contents: "write", workflows: "write" };
	const says = async (grantOn, over = {}) => (await changeGateChecks({ env, gates: [{ label: "ship", repo: "acme/web" }], fileExists: exists, makeAuth: async () => ({ grantOn, mintToken: () => assert.fail("a look makes no token") }), deadlineMs: 50, ...over })).map((c) => [c.ok, c.warn === true, c.label, c.fix]);
	const [yes] = await says(async (repo) => (assert.equal(repo, "acme/web"), all));
	assert.equal(yes[0], true);
	const [without] = await says(async () => ({ contents: "write" }));
	assert.deepEqual(without.slice(0, 2), [false, true]);
	assert.match(without[2], /has no Workflows permission on acme\/web, and ship names the gate protected-change/);
	assert.match(without[3], /set Workflows: Read and write/);
	for (const nothing of [null, { contents: "read", workflows: "write" }]) assert.match((await says(async () => nothing))[0][2], /cannot write to acme\/web/);
	for (const silent of [async () => { throw Object.assign(new Error("502"), { status: 502 }); }, () => new Promise(() => {})]) assert.match((await says(silent))[0][2], /GitHub did not answer.*is not known/);
	assert.match((await says(async () => all, { env: {} }))[0][2], /no merge identity is set up/);
	assert.match((await says(async () => all, { env: { ...env, GITHUB_AUTH_SOURCE: "gh" } }))[0][2], /do not run as a GitHub App/);
	assert.deepEqual(await says(() => assert.fail("nothing to ask"), { gates: [] }), []);
	const many = await says(async () => all, { gates: ["a/1", "a/2", "a/3"].map((repo) => ({ label: repo, repo })), limit: 2 });
	assert.deepEqual([many.length, /1 more repository/.test(many[2][2])], [3, true]);
	const { readFileSync } = await import("node:fs");
	assert.match(readFileSync(new URL("../src/doctor.mjs", import.meta.url), "utf8"), /changeGates: changeGatesOf\(triggers, automationLabel\)/);
});

// -- Forgejo's merge identity (issue #1231) ------------------------------------------------------------------------------

test("Forgejo's merge identity: FORGEJO_MERGE_TOKEN, never the jobs' token, never a job's", async () => {
	assert.equal(loadForgejoMergeIdentity({}), null);
	assert.equal(loadForgejoMergeIdentity({ FORGEJO_MERGE_TOKEN: "  " }), null);
	assert.deepEqual(loadForgejoMergeIdentity({ FORGEJO_MERGE_TOKEN: " m3rge ", FORGEJO_TOKEN: "j0bs" }), { token: "m3rge" });
	assert.throws(() => loadForgejoMergeIdentity({ FORGEJO_MERGE_TOKEN: "same", FORGEJO_TOKEN: "same" }), /must be a second Forgejo account/);
	assert.ok(WORKER_ONLY_SECRET_VARS.has("FORGEJO_MERGE_TOKEN"));
	assert.throws(() => forwardEnvList("FORGEJO_MERGE_TOKEN"), /approves and merges pull requests/);
	const file = JSON.stringify({ version: 17, triggers: [{ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "forgejo", repository: "acme/web", flow: "fix", task: "x", secrets: { FORGEJO_MERGE_TOKEN: "op://v/i/f" } } }] });
	assert.throws(() => parseTriggers(file, "t"), /FORGEJO_MERGE_TOKEN/);
	const { ownForgeVariables } = await import("../src/resident-credentials.mjs");
	assert.ok(ownForgeVariables({}).has("FORGEJO_MERGE_TOKEN"));
	const { readFileSync } = await import("node:fs");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /\n\t+merge: mergeGrantedForgejoPullRequest,\n/, "Forgejo's adapter carries its one merging file");
	assert.match(start, /\n\t+merge: mergeGrantedGitLabMergeRequest,\n/, "GitLab's adapter carries its one merging file");
	assert.match(start, /\n\t+merge: mergeGrantedAzurePullRequest,\n/, "Azure's adapter carries its one merging file, unreachable until #1253");
	// An account unread, or the jobs' own, is no identity: secondAccount's own tests (merge-gate-gitlab.test.mjs), wired on both.
	assert.match(start, /admin: config\.forgejoMergeIdentity \? secondAccount\(\{ forge: "forgejo", request: forgejoMergeRequest\(\{ apiUrl: config\.forgejo\.apiUrl, token: config\.forgejoMergeIdentity\.token \}\), jobsId: \(\) => forges\.forgejo\?\.auth\?\.selfId, log \}\) : async \(\) => null,/);
	assert.match(start, /mergeAccess: config\.gitlabMergeIdentity \? secondAccount\(\{ forge: "gitlab", request: gitlabMergeRequest\(\{ apiUrl: config\.gitlab\.apiUrl, token: config\.gitlabMergeIdentity\.token \}\), jobsId: \(\) => forges\.gitlab\?\.auth\?\.selfId, log \}\) : async \(\) => null,/);
	assert.match(readFileSync(new URL("../src/config.mjs", import.meta.url), "utf8"), /gitlabMergeIdentity: loadGitLabMergeIdentity\(env\),/, "loaded at boot, so a broken identity refuses the worker's start");
});

// -- GitLab's merge identity (issue #1250) -------------------------------------------------------------------------------

test("GitLab's merge identity: GITLAB_MERGE_TOKEN, never the jobs' token, never a job's", async () => {
	assert.equal(loadGitLabMergeIdentity({}), null);
	assert.equal(loadGitLabMergeIdentity({ GITLAB_MERGE_TOKEN: "  " }), null);
	assert.deepEqual(loadGitLabMergeIdentity({ GITLAB_MERGE_TOKEN: " m3rge ", GITLAB_TOKEN: "j0bs" }), { token: "m3rge" });
	assert.throws(() => loadGitLabMergeIdentity({ GITLAB_MERGE_TOKEN: "same", GITLAB_TOKEN: " same " }), (e) => e.piDispatchConfig === true && /must be a second GitLab account/.test(e.message) && !e.message.includes("same "));
	assert.ok(WORKER_ONLY_SECRET_VARS.has("GITLAB_MERGE_TOKEN"));
	assert.throws(() => forwardEnvList("GITLAB_MERGE_TOKEN"), /approves and merges merge requests/);
	const file = JSON.stringify({ version: 17, triggers: [{ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "gitlab", repository: "acme/sub/web", flow: "fix", task: "x", secrets: { GITLAB_MERGE_TOKEN: "op://v/i/f" } } }] });
	assert.throws(() => parseTriggers(file, "t"), /GITLAB_MERGE_TOKEN/);
	const { ownForgeVariables } = await import("../src/resident-credentials.mjs");
	assert.ok(ownForgeVariables({}).has("GITLAB_MERGE_TOKEN"));
});

test("doctor: a GitLab merge-mode grant needs GITLAB_MERGE_TOKEN, and a grant in shadow needs none", async () => {
	const { mergeGrantChecks } = await import("../src/merge-doctor.mjs");
	const grant = (over) => ({ label: "cron \"docs\"", kind: "gitlab", mode: "merge", from: ["cron"], repo: "acme/sub/web", ...over });
	const says = (env, grants = [grant()]) => mergeGrantChecks({ env, grants, fileExists: exists });
	const none = says({ GITHUB_AUTH_SOURCE: "app" });
	assert.ok(none.some((c) => c.ok === false && !c.warn && c.label.includes("GITLAB_MERGE_TOKEN is unset") && c.label.includes("merge-identity-missing") && c.fix.includes("Maintainer")), JSON.stringify(none));
	assert.ok(!none.some((c) => c.label.includes("no merge identity is set up")), "GitHub's identity is not GitLab's");
	assert.ok(says({ GITLAB_MERGE_TOKEN: "m", GITLAB_TOKEN: "j" }).every((c) => c.ok));
	assert.ok(says({ GITLAB_MERGE_TOKEN: "j", GITLAB_TOKEN: "j" }).some((c) => c.ok === false && c.label.includes("refuses to start")));
	assert.ok(says({}, [grant({ mode: "shadow", from: ["label"] })]).every((c) => c.ok), "a Developer's token reads an author's access there");
});

test("doctor reads GitLab with GITLAB_MERGE_TOKEN: its account, whether it may merge, the branch, bounded and never thrown", async () => {
	const { gitlabMergeNetworkChecks } = await import("../src/merge-doctor.mjs");
	const env = { GITLAB_URL: "http://gitlab.test", GITLAB_TOKEN: "j", GITLAB_MERGE_TOKEN: "m" };
	const grant = (repo, mode = "merge") => ({ label: repo, kind: "gitlab", mode, from: ["cron"], repo });
	const W = "/projects/acme%2Fsub%2Fweb";
	const rule = (merge = 40, push = 0) => [{ name: "main", merge_access_levels: [{ access_level: merge }], push_access_levels: [{ access_level: push }] }];
	const at = (over = {}) => {
		const seen = [];
		const answers = { "/user": { id: 3, username: "mergebot" }, "/user:jobs": { id: 2, username: "pibot" }, [W]: { default_branch: "main", only_allow_merge_if_pipeline_succeeds: true }, [`${W}/protected_branches?per_page=100&page=1`]: rule(), [`${W}/protected_branches?per_page=100&page=2`]: [], [`${W}/repository/branches/main`]: { protected: true }, [`${W}/members/all/2`]: { access_level: 30 }, [`${W}/members/all/3`]: { access_level: 40 }, ...over };
		const fetchFn = async (url, init) => {
			const path = url.replace("http://gitlab.test/api/v4", "");
			const token = init.headers["PRIVATE-TOKEN"];
			seen.push({ path, method: init.method, token });
			const key = path === "/user" && token === "j" ? "/user:jobs" : path;
			if (!Object.hasOwn(answers, key)) return { ok: false, status: 404, text: async () => "{}" };
			const a = answers[key];
			if (a === "hang") return new Promise(() => {});
			return typeof a === "number" ? { ok: false, status: a, text: async () => "{}" } : { ok: true, status: 200, text: async () => JSON.stringify(a) };
		};
		return { fetchFn, seen };
	};
	const run = async (grants, over, more = {}) => { const f = at(over); return { lines: await gitlabMergeNetworkChecks({ env, grants, fetchFn: f.fetchFn, deadlineMs: 50, ...more }), seen: f.seen }; };
	const web = [grant("acme/sub/web")];
	const fails = async (words, over) => { const { lines } = await run(web, over); assert.ok(lines.some((c) => c.ok === false && !c.warn && c.label.includes(words)), `${words}: ${JSON.stringify(lines)}`); };
	const good = await run(web);
	assert.ok(good.lines.every((c) => c.ok), JSON.stringify(good.lines));
	assert.ok(good.lines.some((c) => c.label.includes("may merge into acme/sub/web's main, which is ready")));
	assert.ok(good.seen.every((c) => c.method === "GET" && (c.token === "m" || c.path === "/user")), "reads only, with the identity's token");
	await fails("may not merge into acme/sub/web's main", { [`${W}/members/all/3`]: { access_level: 30 } });
	await fails("lets the jobs' account merge or push", { [`${W}/protected_branches?per_page=100&page=1`]: rule(30) });
	await fails("lets the jobs' account merge or push", { [`${W}/repository/branches/main`]: { protected: false } });
	await fails("that account administers this GitLab", { "/user:jobs": { id: 2, username: "pibot", is_admin: true } });
	await fails("Pipelines must succeed is off", { [W]: { default_branch: "main", only_allow_merge_if_pipeline_succeeds: false } });
	await fails("could not be read (GET /user answered 403)", { "/user": 403 });
	await fails("the jobs' own account", { "/user": { id: 2, username: "pibot" } });
	await fails("acme/sub/web could not be read", { [W]: 404 });
	const unread = await run(web, { "/user:jobs": 403 });
	assert.ok(unread.lines.some((c) => c.warn === true && c.label.includes("could not be read with GITLAB_TOKEN to tell them apart")), "never said to differ unread");
	assert.ok(!unread.lines.some((c) => c.ok && c.label.includes("which is ready")), "and no branch is said ready for an account nobody read");
	assert.ok((await run(web, { [`${W}/protected_branches?per_page=100&page=1`]: "hang" })).lines.some((c) => c.warn === true && c.label.includes("did not answer within")));
	assert.ok((await run(web, { "/user": "hang" })).lines.some((c) => c.warn === true && c.label.includes("no project was checked")));
	assert.deepEqual((await run([grant("acme/sub/web", "shadow")])).lines, [], "shadow grants are not read");
	const many = await run(Array.from({ length: 7 }, (_, i) => grant(`acme/r${i}`)), {}, { limit: 5 });
	assert.deepEqual([many.lines.length, many.lines.at(-1).label.includes("2 more projects not checked")], [1 + 5 + 1, true]);
	const never = { fetchFn: async () => assert.fail("no read without an identity"), grants: web };
	assert.deepEqual(await gitlabMergeNetworkChecks({ ...never, env: { ...env, GITLAB_MERGE_TOKEN: "" } }), []);
	assert.deepEqual(await gitlabMergeNetworkChecks({ ...never, env: { ...env, GITLAB_MERGE_TOKEN: "j" } }), [], "the local line says it");
});

test("doctor: a Forgejo merge-mode grant needs FORGEJO_MERGE_TOKEN, and a Forgejo label grant needs it in shadow too", async () => {
	const { mergeGrantChecks, mergeGrantsOf } = await import("../src/merge-doctor.mjs");
	const grants = [{ label: "cron \"docs\"", kind: "forgejo", mode: "merge", from: ["cron"], repo: "acme/web" }, { label: "label trigger #1", kind: "forgejo", mode: "shadow", from: ["label"], repo: null }];
	const none = mergeGrantChecks({ env: { GITHUB_AUTH_SOURCE: "app" }, grants, fileExists: exists });
	assert.ok(none.some((c) => c.ok === false && !c.warn && c.label.includes("FORGEJO_MERGE_TOKEN is unset")), JSON.stringify(none));
	assert.ok(none.some((c) => c.warn === true && c.label.includes("label grant reads its issue author's permission")));
	assert.ok(!none.some((c) => c.label.includes("no merge identity is set up")), "GitHub's identity is not Forgejo's");
	const set = mergeGrantChecks({ env: { FORGEJO_MERGE_TOKEN: "m", FORGEJO_TOKEN: "j" }, grants, fileExists: exists });
	assert.ok(set.every((c) => c.ok), JSON.stringify(set));
	const same = mergeGrantChecks({ env: { FORGEJO_MERGE_TOKEN: "j", FORGEJO_TOKEN: "j" }, grants, fileExists: exists });
	assert.ok(same.some((c) => c.ok === false && c.label.includes("refuses to start")));
});

test("doctor reads Forgejo with FORGEJO_MERGE_TOKEN: its account, its admin role, the branch, bounded and never thrown", async () => {
	const { forgejoMergeNetworkChecks } = await import("../src/merge-doctor.mjs");
	const env = { FORGEJO_URL: "http://forgejo.test", FORGEJO_TOKEN: "j", FORGEJO_MERGE_TOKEN: "m", FORGEJO_BOT_ID: "2" };
	const grant = (repo, mode = "merge") => ({ label: repo, kind: "forgejo", mode, from: ["cron"], repo });
	const branch = { protected: true, required_approvals: 1, enable_status_check: true, status_check_contexts: ["test"], effective_branch_protection_name: "main" };
	const forgejoAt = (over = {}) => {
		const seen = [];
		const answers = { "/user": { id: 3, login: "merger" }, "/repos/acme/web": { default_branch: "main", permissions: { admin: true } }, "/repos/acme/web/branches/main": branch, "/repos/acme/web/branch_protections/main": { dismiss_stale_approvals: true }, "/repos/acme/docs": { default_branch: "main", permissions: { admin: false } }, ...over };
		const fetchFn = async (url, init) => {
			const path = url.replace("http://forgejo.test/api/v1", "");
			seen.push({ path, method: init.method, auth: init.headers.Authorization });
			const key = path === "/user" && init.headers.Authorization === "token j" ? "/user:jobs" : path;
			if (!Object.hasOwn(answers, key)) return { ok: false, status: key === "/user:jobs" ? 403 : 404, text: async () => "{}" };
			const a = answers[key];
			if (a === "hang") return new Promise(() => {});
			return typeof a === "number" ? { ok: false, status: a, text: async () => "{}" } : { ok: true, status: 200, text: async () => JSON.stringify(a) };
		};
		return { fetchFn, seen };
	};
	const run = (grants, over, more = {}) => { const f = forgejoAt(over); return forgejoMergeNetworkChecks({ env, grants, fetchFn: f.fetchFn, deadlineMs: 50, ...more }).then((lines) => ({ lines, seen: f.seen })); };
	const good = await run([grant("acme/web")]);
	assert.ok(good.lines.every((c) => c.ok), JSON.stringify(good.lines));
	assert.ok(good.lines.some((c) => c.label.includes("an admin of acme/web, and acme/web's main is ready")));
	assert.ok(good.seen.every((c) => c.method === "GET" && c.auth === "token m"), "reads only, with the identity's token");
	assert.ok((await run([grant("acme/docs")])).lines.some((c) => c.ok === false && c.label.includes("not an admin of acme/docs")));
	assert.ok((await run([grant("acme/web")], { "/repos/acme/web/branch_protections/main": { dismiss_stale_approvals: false } })).lines.some((c) => c.ok === false && c.label.includes("keeps approvals after a push")));
	assert.ok((await run([grant("acme/web")], { "/user": 403 })).lines.some((c) => c.ok === false && c.label.includes("could not be read (GET /user answered 403)")));
	assert.ok((await run([grant("acme/web")], { "/user": { id: 2, login: "pibot" } })).lines.some((c) => c.ok === false && c.label.includes("the jobs' own account")));
	// FORGEJO_BOT_ID unset: the jobs' account is FORGEJO_TOKEN's own, read as the worker reads it.
	const unsetBot = (over) => { const f = forgejoAt(over); return forgejoMergeNetworkChecks({ env: { ...env, FORGEJO_BOT_ID: "" }, grants: [grant("acme/web")], fetchFn: f.fetchFn, deadlineMs: 50 }); };
	assert.ok((await unsetBot({ "/user:jobs": { id: 2 } })).every((c) => c.ok), "another account than the jobs'");
	assert.ok((await unsetBot({ "/user:jobs": { id: 3 } })).some((c) => c.ok === false && !c.warn && c.label.includes("the jobs' own account")), "two tokens of one account");
	assert.ok((await unsetBot({})).some((c) => c.warn === true && c.label.includes("could not be read to tell them apart")), "never said to differ unread");
	assert.ok((await run([grant("acme/gone")])).lines.some((c) => c.ok === false && c.label.includes("acme/gone could not be read")));
	assert.ok((await run([grant("acme/web")], { "/repos/acme/web": "hang" })).lines.some((c) => c.warn === true && c.label.includes("did not answer within")));
	assert.deepEqual((await run([grant("acme/web", "shadow")])).lines, [], "shadow grants are not read");
	assert.deepEqual((await run([{ ...grant("acme/web"), kind: "github" }])).lines, [], "GitHub's grants are GitHub's checks'");
	const many = await run(Array.from({ length: 7 }, (_, i) => grant(`acme/r${i}`)), {}, { limit: 5 });
	assert.equal(many.lines.length, 1 + 5 + 1);
	assert.ok(many.lines.at(-1).label.includes("2 more repositories not checked"));
	assert.deepEqual(await forgejoMergeNetworkChecks({ env: { ...env, FORGEJO_MERGE_TOKEN: "" }, grants: [grant("acme/web")], fetchFn: async () => { throw new Error("no read without an identity"); } }), []);
});

test("issue #1315: doctor prints the deployment's floor, says which class merges, and names a class path no path of its grant reaches", async () => {
	const { mergeClassChecks, mergeGrantChecks, mergeGrantsOf } = await import("../src/merge-doctor.mjs");
	const grant = (over) => ({ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", mergeGrant: { mode: "shadow", paths: ["docs/**", "src/a?.mjs"], ...over } } });
	const of = (over) => mergeGrantsOf([grant(over)], () => "trigger 1");
	assert.deepEqual([of({})[0].mode, of({ mode: "merge" })[0].only], ["shadow", null]);
	const low = of({ classes: { low: ["docs/notes/**"], person: ["**"] }, mode: { low: "merge", normal: "shadow" } });
	assert.deepEqual([low[0].mode, low[0].only], ["merge", ["low"]]);
	const said = mergeGrantChecks({ env: {}, grants: low, fileExists: () => true });
	assert.equal(said.filter((c) => !c.ok).length, 1, "a grant that merges one class needs the merge identity as one that merges all");
	assert.deepEqual(mergeClassChecks({ grants: low }), [], "a pattern that starts with a wildcard can meet every path");
	const [floor, dead] = mergeClassChecks({ grants: of({ classes: { low: ["doc/**", "docs/a.md"], person: ["src/"] } }), floor: ["db/**", "a", "b", "c", "d", "e"] });
	assert.match(floor.label, /^merge floor: 6 paths no grant merges \(db\/\*\*, a, b, c, d, and 1 more\)/);
	assert.deepEqual([dead.warn, /class low lists doc\/\*\*, which none/.test(dead.label)], [true, true]);
});

test("a grant that merges parts together is named where no project has two repositories (issue #1319)", async () => {
	const { mergeGrantsOf, mergeTogetherChecks } = await import("../src/merge-doctor.mjs");
	const of = (together) => mergeGrantsOf([{ on: { type: "label" }, run: { kind: "github", mergeGrant: { paths: ["src/**"], from: ["label"], together } } }], () => "row 0");
	const one = [{ id: "a", members: ["github:acme/web", "local:/srv/a"] }];
	const [said, ...rest] = mergeTogetherChecks({ grants: of(true), projects: one });
	assert.deepEqual([said.warn, /^row 0: .*no project has two repositories/.test(said.label), rest], [true, true, []]);
	assert.equal(mergeTogetherChecks({ grants: of(true), projects: [] }).length, 1);
	for (const quiet of [{ grants: of(false), projects: one }, { grants: of(true), projects: null }, { grants: of(true), projects: [...one, { id: "b", members: ["github:acme/web2", "forgejo:acme/api"] }] }]) assert.deepEqual(mergeTogetherChecks(quiet), []);
});
