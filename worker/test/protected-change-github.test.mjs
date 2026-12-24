/**
 * Issue #1571 on GitHub, as its documentation says it answers: the real App auth, the real reads and a real git server, with
 * `api.github.com` stood in for. What only github.com can say was measured by a lab on 2026-12-24 (`REQ-PROTECTED-CHANGE`, "Measured").
 *
 * - docs.github.com/en/rest/apps/apps, "Create an installation access token for an app": `repositories` and `permissions` narrow the
 *   token, and one the App was not granted is refused (422);
 * - the same page, "Get a repository installation for the authenticated app": by the App's JWT, its `permissions`, or 404;
 * - docs.github.com/en/rest/pulls/pulls, "List pull requests" by `head`, and "Get a pull request";
 * - docs.github.com/en/rest/checks/runs, "List check runs for a Git reference", and rest/commits/statuses, "Get the combined status".
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { Octokit } from "@octokit/rest";
import { validateApprovalConfig } from "../src/approval-policy.mjs";
import { makeGitHubAuth } from "../src/get-token.mjs";
import * as mergeGateReads from "../src/merge-gate-reads.mjs";
import { makeProtectedChanges } from "../src/protected-change.mjs";
import { PROTECTED_CHANGE_GITHUB_MEASURED, gitHubChangeLacks, gitHubChangeToken, protectedChangeOff } from "../src/protected-change-forges.mjs";
import { WORKFLOW, protectedSite } from "./helpers/protected-site.mjs";

const YML = ".github/workflows/test.yml";
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

test("it is on for GitHub, which a lab measured, and off everywhere else, and an automation is told so", () => {
	assert.equal(PROTECTED_CHANGE_GITHUB_MEASURED, true);
	assert.equal(protectedChangeOff("github"), null);
	for (const kind of ["gitlab", "forgejo", "azure", "local", undefined]) assert.match(protectedChangeOff(kind), /hands over its patch in its own words, as before/);
	const run = (kind) => ({ kind, resume: true, awaitInput: true, gates: ["protected-change"] });
	for (const kind of ["gitlab", "forgejo", "azure"]) assert.throws(() => validateApprovalConfig(run(kind)), /protected-change/);
	assert.doesNotThrow(() => validateApprovalConfig(run("github")));
	assert.doesNotThrow(() => validateApprovalConfig({ ...run("github"), gates: ["deploy"] }));
});

/** `api.github.com` for one repository: the merge App with `granted`, the jobs' own pull request, and the checks of a commit. */
function gitHub(t, site, { granted, checks = [], installed = true }) {
	const asked = [];
	const real = globalThis.fetch;
	const say = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
	const pull = () => ({ number: 9, state: "open", merged: false, draft: false, title: "t", body: "", labels: [], user: { id: 41, login: "pi[bot]" }, head: { sha: site.tip(), ref: site.branch, repo: { full_name: "o/web" } }, base: { ref: "main", sha: site.head, repo: { full_name: "o/web" } } });
	globalThis.fetch = async (input, init) => {
		const url = new URL(String(input?.url ?? input));
		assert.equal(url.host, "api.github.com");
		const body = init?.body ? JSON.parse(init.body) : null;
		asked.push(`${init?.method ?? "GET"} ${url.pathname}${body ? ` ${JSON.stringify(body)}` : ""}`);
		if (url.pathname === "/app") return say(200, { slug: "merge" });
		if (url.pathname === "/users/merge%5Bbot%5D") return say(200, { id: 77 });
		if (url.pathname === "/repos/o/web/installation") return installed === null ? say(502, { message: "down" }) : installed ? say(200, { id: 3, permissions: granted, suspended_at: null, ...(installed === true ? {} : installed) }) : say(404, { message: "Not Found" });
		if (url.pathname === "/app/installations/3/access_tokens") {
			if (Object.entries(body?.permissions ?? {}).some(([name, level]) => granted[name] !== level && granted[name] !== "write")) return say(422, { message: "The permissions requested are not granted to this installation." });
			return say(201, { token: site.token, expires_at: "2099-01-01T00:00:00Z", permissions: body?.permissions ?? granted, repository_selection: "selected" });
		}
		if (url.pathname === "/repos/o/web/pulls") return say(200, url.searchParams.get("head") === `o:${site.branch}` ? [pull()] : []);
		if (url.pathname === "/repos/o/web/pulls/9") return say(200, pull());
		if (/\/check-runs$/.test(url.pathname)) return say(200, { total_count: checks.length, check_runs: checks });
		if (/\/check-suites$/.test(url.pathname)) return say(200, { total_count: 0, check_suites: [] });
		if (/\/status$/.test(url.pathname)) return say(200, { state: "pending", total_count: 0, statuses: [] });
		return say(404, { message: `no such route here: ${url.pathname}` });
	};
	t.after(() => { globalThis.fetch = real; });
	return asked;
}

/** The change's own steps with a store in memory: what the store does is the integration test's. */
async function world(t, options) {
	const site = await protectedSite();
	t.after(() => site.close());
	const asked = gitHub(t, site, options);
	const held = { request: null };
	const ledger = new Map();
	const write = (change, extra) => { held.request = { ...held.request, change: JSON.stringify(change), ...extra }; return { ok: true, request: held.request }; };
	const approvals = {
		read: async () => ({ ok: true, request: held.request }),
		approveChange: async ({ judge }) => { const to = judge(held.request, JSON.parse(held.request.change)); return to === null ? { refused: "moved" } : write(to, { state: "decided", decision: { decision: "approved" } }); },
		noteChange: async ({ to }) => { const said = to(JSON.parse(held.request.change), held.request); return said === null ? { refused: "moved" } : write(said.change, said.reopen ? { state: "pending", decision: undefined } : {}); },
	};
	const store = { hold: async () => ({ token: "t", release: async () => {} }), list: async (at) => ledger.get(at.branch) ?? [], edit: async (at, edit) => { ledger.set(at.branch, edit(ledger.get(at.branch) ?? [])); return true; }, tried: async () => 1, triesOver: async () => {} };
	const auth = () => makeGitHubAuth({ source: "app", appId: "1", installationId: "3", privateKey }, { log: () => {} });
	const rows = [];
	const changes = makeProtectedChanges({ off: () => null, now: () => Date.parse("2026-12-01T00:05:00Z"),
		approvals, ledger: store, audit: (row) => rows.push(row), goOn: async () => {},
		forges: { github: { reads: async () => ({ request: new Octokit({ auth: "ghs_job" }).request, token: site.token }), read: mergeGateReads, selfId: () => 41, remoteUrl: () => site.remoteUrl, mint: (repo, { workflows }) => gitHubChangeToken(auth, { repo, workflows }), lacks: (repo, { workflows }) => gitHubChangeLacks(auth, { repo, workflows }) } },
	});
	const out = await changes.propose({ kind: "github", repo: "o/web", target: { type: "issue", number: 7 }, patch: site.patchOf({ [YML]: WORKFLOW.replace("npm test", "npm run all") }), redact: (text) => text });
	held.request = { requestId: "r", runId: "run", state: "pending", change: JSON.stringify(out.change) };
	return { site, asked, changes, rows, change: out.change, held, apply: () => changes.apply({ requestId: "r", digest: out.change.digest, by: "ops" }), mints: () => asked.filter((line) => line.includes("access_tokens {")) };
}

test("an App a person gave Workflows: one token for one repository with three permissions, one commit, and it waits for that commit's checks", async (t) => {
	const w = await world(t, { granted: { contents: "write", pull_requests: "write", administration: "read", metadata: "read", workflows: "write" }, checks: [{ name: "test", status: "in_progress", conclusion: null, started_at: "2026-12-01T00:00:00Z", app: { id: 15368, slug: "github-actions" } }] });
	assert.deepEqual([w.change.pr, w.change.head, w.change.last, w.mints()], [9, w.site.head, undefined, []], "nothing is minted for a person's look");
	const done = await w.apply();
	assert.deepEqual([done.step, w.site.tip()], ["applied", done.commit]);
	assert.deepEqual(w.mints(), ['POST /app/installations/3/access_tokens {"repositories":["web"],"permissions":{"contents":"write","metadata":"read","workflows":"write"}}']);
	assert.deepEqual(w.rows.map((row) => [row.by, row.path, row.commit]), [["ops", YML, done.commit]]);
	assert.deepEqual(await w.changes.carry(w.held.request), { step: "applied" });
	assert.ok(w.asked.some((line) => line === `GET /repos/o/web/commits/${done.commit}/check-runs`), "the checks of that commit, not of the branch");
	const pushes = w.site.requests.filter((r) => r.url.includes("receive-pack"));
	assert.ok(pushes.length > 0 && pushes.some((r) => r.password !== null) && pushes.every((r) => [null, w.site.token].includes(r.password)), "the token is the password of Git over HTTP");
	assert.equal(w.site.requests.some((r) => r.url.includes(w.site.token)), false, "and never in an address");
});

test("an App without Workflows: the person reads that before they approve, an approval writes nothing, and once the permission is there the same lines go on", async (t) => {
	const granted = { contents: "write", pull_requests: "write", administration: "read", metadata: "read" };
	const w = await world(t, { granted });
	assert.deepEqual([w.change.last?.word, w.mints()], ["no-workflows", []]);
	assert.deepEqual(await w.apply(), { step: "ask", last: "no-workflows" });
	assert.deepEqual([w.site.tip(), w.held.request.state, w.rows], [w.site.head, "pending", []]);
	granted.workflows = "write";
	const done = await w.apply();
	assert.deepEqual([done.step, w.site.tip(), JSON.parse(w.held.request.change).last], ["applied", done.commit, undefined]);
});

test("a repository the merge App is not on says so, and a GitHub that does not answer says nothing", async (t) => {
	const granted = { contents: "write", metadata: "read", workflows: "write" };
	assert.equal((await world(t, { granted, installed: false })).change.last?.word, "no-app");
	assert.equal((await world(t, { granted, installed: null })).change.last, undefined);
	// Suspended, or an installation of another account than the one this worker makes its tokens for.
	for (const installed of [{ suspended_at: "2026-12-01T00:00:00Z" }, { id: 4 }]) assert.equal((await world(t, { granted, installed })).change.last?.word, "no-app", JSON.stringify(installed));
	const lacks = (grant, workflows = true) => gitHubChangeLacks(async () => ({ grantOn: async () => grant }), { repo: "o/web", workflows });
	assert.deepEqual([await lacks({ contents: "write" }, false), await lacks({ contents: "read", workflows: "write" }), await lacks(null)], [null, "no-app", "no-app"], "Workflows is missed for a workflow file alone");
});

test("Workflows is asked for a workflow file alone, and a GitHub that is down is tried again rather than read as a missing permission", async () => {
	const asked = [];
	const auth = async () => ({ mintToken: async (ask) => (asked.push(ask.permissions), "t") });
	await gitHubChangeToken(auth, { repo: "o/web", workflows: false });
	assert.deepEqual(asked, [{ contents: "write", metadata: "read" }]);
	await assert.rejects(gitHubChangeToken(async () => { throw new Error("502"); }, { repo: "o/web", workflows: true }), /502/);
	assert.equal(await gitHubChangeToken(async () => { throw Object.assign(new Error("no key"), { piDispatchConfig: true }); }, { repo: "o/web", workflows: true }), null);
});
